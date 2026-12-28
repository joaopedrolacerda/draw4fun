// Login com Google pelo servidor (OAuth 2.0, código de autorização), para o acesso ao Drive se
// renovar sozinho. Não há banco: o refresh token fica num cookie HttpOnly, cifrado, no navegador
// de quem usa. O site só recebe o token de acesso, que dura cerca de 1 hora. Desenho nenhum
// passa por aqui: o navegador fala direto com o Drive.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

const SESSION_COOKIE = 'd4f_sessao';
const STATE_COOKIE = 'd4f_estado';
/** O máximo que os navegadores aceitam; renovado a cada uso. */
const SESSION_MAX_AGE = 400 * 24 * 3600;
const STATE_MAX_AGE = 600;

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

/** Cifra e decifra o refresh token. A chave sai do segredo do cliente: trocou o segredo, entra de novo. */
function sealer(secret: string) {
  const key = Buffer.from(hkdfSync('sha256', secret, 'draw4fun', 'cookie-de-sessao', 32));
  return {
    seal(text: string): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(sealed: string): string | null {
      try {
        const raw = Buffer.from(sealed, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Trata `/api/auth/*`; devolve `null` para qualquer outro caminho. */
export function createAuthHandler(config: AuthConfig): (req: Request) => Promise<Response | null> {
  const doFetch: typeof fetch = config.fetch ?? ((...args) => fetch(...args));
  const { seal, open } = sealer(config.clientSecret);
  const configured = config.clientId !== '' && config.clientSecret !== '';

  function cookie(url: URL, name: string, value: string, maxAge: number): string {
    // Em http://localhost o Safari recusa cookie `Secure`.
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return `${name}=${value}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  }

  function reply(status: number, body: unknown, cookies: string[] = []): Response {
    const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(JSON.stringify(body), { status, headers });
  }

  function redirect(to: string, cookies: string[] = []): Response {
    const headers = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(null, { status: 302, headers });
  }

  const google = (url: string, form: Record<string, string>) =>
    doFetch(url, { method: 'POST', body: new URLSearchParams(form), signal: AbortSignal.timeout(10_000) });

  const callbackUrl = (url: URL) => `${url.origin}/api/auth/callback`;

  function login(url: URL): Response {
    if (!configured) return redirect('/?drive=config');
    const state = randomBytes(16).toString('hex');
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: callbackUrl(url),
      response_type: 'code',
      scope: DRIVE_SCOPE,
      // `offline` com `consent` é o que faz o Google mandar o refresh token toda vez.
      access_type: 'offline',
      prompt: 'consent select_account',
      state,
    });
    return redirect(`${AUTH_URL}?${params}`, [cookie(url, STATE_COOKIE, state, STATE_MAX_AGE)]);
  }

  async function callback(req: Request, url: URL): Promise<Response> {
    const clearState = cookie(url, STATE_COOKIE, '', 0);
    const fail = (code: string) => redirect(`/?drive=${code}`, [clearState]);
    const expected = readCookie(req, STATE_COOKIE);
    if (!expected || !sameText(expected, url.searchParams.get('state') ?? '')) return fail('estado');
    const error = url.searchParams.get('error');
    if (error) return fail(error === 'access_denied' ? 'negado' : 'falha');
    try {
      const res = await google(TOKEN_URL, {
        grant_type: 'authorization_code',
        code: url.searchParams.get('code') ?? '',
        redirect_uri: callbackUrl(url),
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      const body = (await res.json()) as { refresh_token?: string; scope?: string; error?: string };
      if (!res.ok || !body.refresh_token) {
        console.error('O Google recusou a troca do código:', body.error ?? res.status);
        return fail('falha');
      }
      if (!(body.scope ?? '').split(' ').includes(DRIVE_SCOPE)) return fail('permissao');
      return redirect('/?drive=ok', [clearState, cookie(url, SESSION_COOKIE, seal(body.refresh_token), SESSION_MAX_AGE)]);
    } catch (e) {
      console.error('Falha ao falar com o Google', e);
      return fail('falha');
    }
  }

  async function token(req: Request, url: URL): Promise<Response> {
    const clear = cookie(url, SESSION_COOKIE, '', 0);
    const sealed = readCookie(req, SESSION_COOKIE);
    if (!sealed) return reply(401, { error: 'entrar' });
    const refresh = open(sealed);
    if (!refresh) return reply(401, { error: 'entrar' }, [clear]);
    try {
      const res = await google(TOKEN_URL, {
        grant_type: 'refresh_token',
        refresh_token: refresh,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
      // Só isto quer dizer que o acesso acabou; o resto é passageiro e não derruba a sessão.
      if (body.error === 'invalid_grant') return reply(401, { error: 'entrar' }, [clear]);
      if (!res.ok || !body.access_token) {
        console.error('O Google não renovou o acesso:', body.error ?? res.status);
        return reply(502, { error: 'google' });
      }
      return reply(200, { accessToken: body.access_token, expiresIn: body.expires_in ?? 3600 }, [
        cookie(url, SESSION_COOKIE, sealed, SESSION_MAX_AGE),
      ]);
    } catch (e) {
      console.error('Falha ao falar com o Google', e);
      return reply(502, { error: 'google' });
    }
  }

  async function logout(req: Request, url: URL): Promise<Response> {
    const sealed = readCookie(req, SESSION_COOKIE);
    const refresh = sealed ? open(sealed) : null;
    if (refresh) {
      try {
        await google(REVOKE_URL, { token: refresh });
      } catch {
        // Sem resposta do Google: o cookie some do mesmo jeito.
      }
    }
    return reply(200, { ok: true }, [cookie(url, SESSION_COOKIE, '', 0)]);
  }

  return async (req) => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/auth/')) return null;
    const route = `${req.method} ${url.pathname.slice('/api/auth/'.length)}`;
    if (route === 'GET login') return login(url);
    if (route === 'GET callback') return callback(req, url);
    if (route === 'POST token' || route === 'POST logout') {
      // Só a própria página pode pedir: outro site mandaria a origem dele.
      if (req.headers.get('origin') !== url.origin) return reply(403, { error: 'origem' });
      if (!configured) return reply(503, { error: 'config' });
      return route === 'POST token' ? token(req, url) : logout(req, url);
    }
    return reply(404, { error: 'rota' });
  };
}
