// Login com Google pelo servidor (OAuth 2.0, código de autorização), para o acesso ao Drive se
// renovar sozinho. Não há banco: o refresh token fica num cookie HttpOnly, cifrado, no navegador
// de quem usa. O site só recebe o token de acesso, que dura cerca de 1 hora. O navegador fala direto
// com o Drive; por aqui só passam os quadros abertos por um link só para ver (`share.ts`)
// ou por uma IA, no MCP remoto (`oauth.ts`).

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { createOAuth, type McpHandler, REQUEST_COOKIE } from './oauth.ts';
import { createShare } from './share.ts';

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
  /** Atende `/mcp`; sem isto, o MCP remoto não existe. */
  mcp?: McpHandler;
  now?: () => number;
}

/** Acesso renovado; `ended`: o Google cancelou de vez; `failed`: passageiro. */
export type Renewal = { token: string; expiresIn: number } | 'ended' | 'failed';

/**
 * Cifra e decifra o refresh token. A chave sai do segredo do cliente: trocou o segredo, entra de novo.
 * Cada `use` tem a sua chave: um link não serve de cookie, nem o contrário.
 */
function sealer(secret: string, use: string) {
  const key = Buffer.from(hkdfSync('sha256', secret, 'draw4fun', use, 32));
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

/** Trata `/api/auth/*` e as rotas do MCP; devolve `null` para qualquer outro caminho. */
export function createAuthHandler(config: AuthConfig): (req: Request) => Promise<Response | null> {
  const doFetch: typeof fetch = config.fetch ?? ((...args) => fetch(...args));
  const { seal, open } = sealer(config.clientSecret, 'cookie-de-sessao');
  const share = createShare({ ...sealer(config.clientSecret, 'link-do-quadro'), renew, fetch: doFetch });
  const configured = config.clientId !== '' && config.clientSecret !== '';
  const oauth =
    config.mcp && configured
      ? createOAuth({ sealer: (use) => sealer(config.clientSecret, use), renew, mcp: config.mcp, ...(config.now ? { now: config.now } : {}) })
      : null;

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
    return toGoogle(url, randomBytes(16).toString('hex'));
  }

  function toGoogle(url: URL, state: string): Response {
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
    let fail = (code: string) => redirect(`/?drive=${code}`, [clearState]);
    const expected = readCookie(req, STATE_COOKIE);
    if (!expected || !sameText(expected, url.searchParams.get('state') ?? '')) return fail('estado');
    // O login foi pedido por outro programa, pelo MCP: a resposta é dele, e o site não muda.
    const pending = oauth?.pendingFor(readCookie(req, REQUEST_COOKIE), expected);
    if (oauth && pending) {
      fail = (code) => oauth.complete(url, pending, { error: code === 'falha' ? 'server_error' : 'access_denied' });
    }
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
      if (oauth && pending) return oauth.complete(url, pending, { refresh: body.refresh_token });
      return redirect('/?drive=ok', [clearState, cookie(url, SESSION_COOKIE, seal(body.refresh_token), SESSION_MAX_AGE)]);
    } catch (e) {
      console.error('Falha ao falar com o Google', e);
      return fail('falha');
    }
  }

  async function renew(refresh: string): Promise<Renewal> {
    try {
      const res = await google(TOKEN_URL, {
        grant_type: 'refresh_token',
        refresh_token: refresh,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
      // Só isto quer dizer que o acesso acabou; o resto é passageiro e não derruba a sessão.
      if (body.error === 'invalid_grant') return 'ended';
      if (!res.ok || !body.access_token) {
        console.error('O Google não renovou o acesso:', body.error ?? res.status);
        return 'failed';
      }
      return { token: body.access_token, expiresIn: body.expires_in ?? 3600 };
    } catch (e) {
      console.error('Falha ao falar com o Google', e);
      return 'failed';
    }
  }

  async function token(req: Request, url: URL): Promise<Response> {
    const clear = cookie(url, SESSION_COOKIE, '', 0);
    const sealed = readCookie(req, SESSION_COOKIE);
    if (!sealed) return reply(401, { error: 'entrar' });
    const refresh = open(sealed);
    if (!refresh) return reply(401, { error: 'entrar' }, [clear]);
    const access = await renew(refresh);
    if (access === 'ended') return reply(401, { error: 'entrar' }, [clear]);
    if (access === 'failed') return reply(502, { error: 'google' });
    return reply(200, { accessToken: access.token, expiresIn: access.expiresIn }, [
      cookie(url, SESSION_COOKIE, sealed, SESSION_MAX_AGE),
    ]);
  }

  /** Cria o texto do link para um arquivo de quem está conectado. */
  function shareLink(req: Request, url: URL): Response {
    const sealed = readCookie(req, SESSION_COOKIE);
    const refresh = sealed ? open(sealed) : null;
    if (!refresh) return reply(401, { error: 'entrar' });
    const link = share.link(refresh, url.searchParams.get('file') ?? '', url.searchParams.get('key') ?? '');
    return link ? reply(200, { link }) : reply(400, { error: 'pedido' });
  }

  /** Quadro de um link. O link vem num cabeçalho, para não ficar em registros de endereços. */
  async function shared(req: Request): Promise<Response> {
    try {
      const board = await share.read(req.headers.get('x-draw4fun-link') ?? '');
      if (board === 'gone') return reply(404, { error: 'link' });
      if (board === 'failed') return reply(502, { error: 'google' });
      return reply(200, board);
    } catch (e) {
      console.error('Falha ao abrir um quadro compartilhado', e);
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
    const answer = await oauth?.handle(req, url, readCookie(req, REQUEST_COOKIE), (state) => toGoogle(url, state));
    if (answer) return answer;
    if (!url.pathname.startsWith('/api/auth/')) return null;
    const route = `${req.method} ${url.pathname.slice('/api/auth/'.length)}`;
    if (route === 'GET login') return login(url);
    if (route === 'GET callback') return callback(req, url);
    if (['POST token', 'POST logout', 'POST share', 'POST shared'].includes(route)) {
      // Só a própria página pode pedir: outro site mandaria a origem dele.
      if (req.headers.get('origin') !== url.origin) return reply(403, { error: 'origem' });
      if (!configured) return reply(503, { error: 'config' });
      if (route === 'POST token') return token(req, url);
      if (route === 'POST share') return shareLink(req, url);
      return route === 'POST shared' ? shared(req) : logout(req, url);
    }
    return reply(404, { error: 'rota' });
  };
}
