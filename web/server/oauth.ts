// Login do MCP remoto (`/mcp`), para outras IAs usarem os quadros: OAuth 2.1 com PKCE e registro
// automático, como o protocolo MCP pede. Não há banco: cadastro, código e acesso são textos cifrados
// que só este servidor abre. Quem entra passa pela nossa tela de permissão e depois pela do Google.

import { createHash, randomBytes } from 'node:crypto';
import type { Renewal } from './auth.ts';

export interface Sealer {
  seal(text: string): string;
  open(sealed: string): string | null;
}

/** Atende um pedido MCP já autorizado; `getToken` dá o acesso ao Drive de quem pediu. */
export type McpHandler = (req: Request, getToken: (renew?: boolean) => Promise<string>) => Promise<Response>;

export interface OAuthDeps {
  sealer(use: 'mcp-cliente' | 'mcp-pedido' | 'mcp-codigo' | 'mcp-acesso' | 'mcp-renovar'): Sealer;
  renew(refresh: string): Promise<Renewal>;
  mcp: McpHandler;
  now?: () => number;
}

const ACCESS_SECONDS = 3600;
const CODE_MS = 60_000;
const REQUEST_MS = 600_000;
export const REQUEST_COOKIE = 'd4f_mcp';

const hash = (text: string) => createHash('sha256').update(text).digest('base64url');
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse<T>(json: string | null): T | null {
  return json === null ? null : (JSON.parse(json) as T);
}

function toUrl(text: unknown): URL | null {
  if (typeof text !== 'string' || text.length > 2000 || !URL.canParse(text)) return null;
  return new URL(text);
}

/** Endereço de volta aceitável: HTTPS, o próprio computador, ou o esquema de um programa instalado. */
function allowedRedirect(text: unknown): boolean {
  const url = toUrl(text);
  if (!url || url.hash || url.username || url.password) return false;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
  return !['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:'].includes(url.protocol);
}

/** Igual ao cadastrado; no próprio computador a porta pode mudar a cada vez (RFC 8252). */
function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const a = toUrl(registered);
  const b = toUrl(asked);
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.has(a.hostname)) return false;
  a.port = b.port = '';
  return a.href === b.href;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(status: number, body: string, headers: Record<string, string> = {}): Response {
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>draw4fun</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fbfaf7;color:#1f2933;font:16px/1.5 system-ui,sans-serif}
main{box-sizing:border-box;width:min(440px,calc(100% - 32px));padding:24px;background:#fff;border:1px solid #e7e3da;border-radius:12px}
h1{margin:0 0 12px;font-size:20px}p{margin:0 0 14px;overflow-wrap:anywhere}small{color:#6b7280}
button{height:42px;padding:0 18px;border:0;border-radius:8px;background:#c2410c;color:#fff;font:inherit;cursor:pointer}</style><main>${body}</main></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      ...headers,
    },
  });
}

/** Pedido de acesso em andamento, guardado num cookie até a volta do Google. */
interface Pending {
  state: string;
  client: string;
  redirect: string;
  clientState: string | null;
  challenge: string;
  until: number;
}
interface Client {
  name: string;
  redirects: string[];
}
interface Code extends Pick<Pending, 'client' | 'redirect' | 'challenge' | 'until'> {
  refresh: string;
}

export function createOAuth({ sealer, renew, mcp, now = Date.now }: OAuthDeps) {
  const clients = sealer('mcp-cliente');
  const requests = sealer('mcp-pedido');
  const codes = sealer('mcp-codigo');
  const accesses = sealer('mcp-acesso');
  const refreshes = sealer('mcp-renovar');
  /** Códigos já trocados, até vencerem: cada um vale uma vez. */
  const used = new Map<string, number>();
  /** Acesso ao Drive de cada pessoa, para não renovar a cada pedido. */
  const drive = new Map<string, { token: string; until: number }>();

  const cookie = (url: URL, value: string, seconds: number) =>
    `${REQUEST_COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${seconds}${url.protocol === 'https:' ? '; Secure' : ''}`;

  async function driveToken(refresh: string, force = false): Promise<string | 'ended' | 'failed'> {
    const key = hash(refresh);
    const hit = drive.get(key);
    if (!force && hit && now() < hit.until) return hit.token;
    drive.delete(key);
    const access = await renew(refresh);
    if (typeof access === 'string') return access;
    if (drive.size > 1000) drive.clear();
    drive.set(key, { token: access.token, until: now() + (access.expiresIn - 60) * 1000 });
    return access.token;
  }

  function register(body: string): Response {
    let asked: { redirect_uris?: unknown; client_name?: unknown };
    try {
      asked = JSON.parse(body) as typeof asked;
    } catch {
      return json(400, { error: 'invalid_client_metadata' });
    }
    const redirects = asked?.redirect_uris;
    if (!Array.isArray(redirects) || redirects.length === 0 || redirects.length > 10 || !redirects.every(allowedRedirect)) {
      return json(400, { error: 'invalid_redirect_uri' });
    }
    const name = typeof asked.client_name === 'string' ? asked.client_name.slice(0, 80) : 'Um programa';
    return json(201, {
      client_id: clients.seal(JSON.stringify({ name, redirects } satisfies Client)),
      client_name: name,
      redirect_uris: redirects,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    });
  }

  /** Nossa tela de permissão: sem ela, um site qualquer pegaria carona na permissão já dada no Google. */
  function ask(url: URL): Response {
    const q = url.searchParams;
    const client = q.get('client_id') ?? '';
    const known = parse<Client>(clients.open(client));
    const redirect = q.get('redirect_uri') ?? '';
    if (!known || !known.redirects.some((r) => sameRedirect(r, redirect))) {
      return page(400, '<h1>Pedido inválido</h1><p>Este pedido de acesso não confere. Remova o draw4fun do programa e conecte de novo.</p>');
    }
    const challenge = q.get('code_challenge') ?? '';
    if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge)) {
      return finish(redirect, { error: 'invalid_request', state: q.get('state') });
    }
    const pending: Pending = {
      state: randomBytes(16).toString('hex'),
      client: hash(client),
      redirect,
      clientState: q.get('state'),
      challenge,
      until: now() + REQUEST_MS,
    };
    const back = new URL(redirect);
    return page(
      200,
      `<h1>Ligar “${escape(known.name)}” ao draw4fun?</h1>
<p>Esse programa vai poder <b>ver, criar e mudar</b> os seus quadros do draw4fun. O resto do seu Drive continua fechado para ele.</p>
<p><small>O acesso será entregue em <b>${escape(back.host || back.protocol)}</b>. Só continue se foi você que pediu agora.</small></p>
<form method="post" action="/api/oauth/authorize"><input type="hidden" name="state" value="${pending.state}"><button>Continuar com o Google</button></form>`,
      { 'Set-Cookie': cookie(url, requests.seal(JSON.stringify(pending)), REQUEST_MS / 1000) },
    );
  }

  function finish(redirect: string, params: Record<string, string | null>, cookies: string[] = []): Response {
    const to = new URL(redirect);
    for (const [k, v] of Object.entries(params)) if (v !== null) to.searchParams.set(k, v);
    const headers = new Headers({ Location: to.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(null, { status: 302, headers });
  }

  /** O pedido guardado no cookie, se for o deste `state` e ainda valer. */
  function pendingFor(sealed: string | null, state: string | null): Pending | null {
    const pending = sealed ? parse<Pending>(requests.open(sealed)) : null;
    return pending && pending.state === state && now() < pending.until ? pending : null;
  }

  async function token(body: string): Promise<Response> {
    const form = new URLSearchParams(body);
    const client = hash(form.get('client_id') ?? '');
    let refresh: string;
    if (form.get('grant_type') === 'authorization_code') {
      const text = form.get('code') ?? '';
      const code = parse<Code>(codes.open(text));
      for (const [k, until] of used) if (until < now()) used.delete(k);
      const id = hash(text);
      const valid =
        code &&
        now() < code.until &&
        !used.has(id) &&
        code.client === client &&
        code.redirect === form.get('redirect_uri') &&
        code.challenge === hash(form.get('code_verifier') ?? '');
      if (!valid) return json(400, { error: 'invalid_grant' });
      used.set(id, code.until);
      refresh = code.refresh;
    } else if (form.get('grant_type') === 'refresh_token') {
      const saved = parse<[string, string]>(refreshes.open(form.get('refresh_token') ?? ''));
      if (!saved || saved[1] !== client) return json(400, { error: 'invalid_grant' });
      refresh = saved[0];
      const access = await driveToken(refresh, true);
      if (access === 'ended') return json(400, { error: 'invalid_grant' });
      if (access === 'failed') return json(503, { error: 'temporarily_unavailable' });
    } else {
      return json(400, { error: 'unsupported_grant_type' });
    }
    return json(200, {
      access_token: accesses.seal(JSON.stringify([refresh, now() + ACCESS_SECONDS * 1000])),
      token_type: 'Bearer',
      expires_in: ACCESS_SECONDS,
      refresh_token: refreshes.seal(JSON.stringify([refresh, client])),
    });
  }

  async function serve(req: Request, url: URL): Promise<Response> {
    const denied = () =>
      json(401, { error: 'invalid_token' }, {
        'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp"`,
      });
    const bearer = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    const access = bearer ? parse<[string, number]>(accesses.open(bearer)) : null;
    if (!access || now() >= access[1]) return denied();
    // Cada pedido é respondido na hora: não há conversa aberta para acompanhar.
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
    const first = await driveToken(access[0]);
    if (first === 'ended') return denied();
    if (first === 'failed') return json(503, { error: 'temporarily_unavailable' });
    return mcp(req, async (again) => {
      const t = await driveToken(access[0], again);
      if (t === 'ended') throw new Error('O Google encerrou o acesso. Conecte o draw4fun de novo neste programa.');
      if (t === 'failed') throw new Error('O Google não respondeu. Tente de novo em instantes.');
      return t;
    });
  }

  return {
    pendingFor,

    /** Volta do Google: entrega o código (ou o erro) ao programa que pediu. */
    complete(url: URL, pending: Pending, result: { refresh: string } | { error: string }): Response {
      const clear = cookie(url, '', 0);
      if ('error' in result) return finish(pending.redirect, { error: result.error, state: pending.clientState }, [clear]);
      const { client, redirect, challenge } = pending;
      const code = codes.seal(JSON.stringify({ refresh: result.refresh, client, redirect, challenge, until: now() + CODE_MS } satisfies Code));
      return finish(redirect, { code, state: pending.clientState }, [clear]);
    },

    /**
     * Trata as rotas do MCP; `null` para as outras. `google` leva à tela do Google com o `state` dado.
     */
    async handle(req: Request, url: URL, sealed: string | null, google: (state: string) => Response): Promise<Response | null> {
      const { origin, pathname } = url;
      if (pathname === '/mcp') return serve(req, url);
      if (req.method === 'GET' && ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(pathname)) {
        return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'draw4fun' });
      }
      if (req.method === 'GET' && pathname === '/.well-known/oauth-authorization-server') {
        return json(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/api/oauth/authorize`,
          token_endpoint: `${origin}/api/oauth/token`,
          registration_endpoint: `${origin}/api/oauth/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      }
      if (!pathname.startsWith('/api/oauth/')) return null;
      const route = `${req.method} ${pathname.slice('/api/oauth/'.length)}`;
      if (route === 'POST register') return register(await req.text());
      if (route === 'POST token') return token(await req.text());
      if (route === 'GET authorize') return ask(url);
      if (route === 'POST authorize') {
        const state = new URLSearchParams(await req.text()).get('state');
        const origin = req.headers.get('origin');
        // `null`: alguns navegadores escondem a origem por causa do `no-referrer`; o cookie e o `state` bastam.
        if (origin !== null && origin !== 'null' && origin !== url.origin) return json(403, { error: 'origem' });
        const pending = pendingFor(sealed, state);
        if (!pending) return page(400, '<h1>O pedido venceu</h1><p>Volte ao programa e conecte o draw4fun de novo.</p>');
        return google(pending.state);
      }
      return json(404, { error: 'rota' });
    },
  };
}
