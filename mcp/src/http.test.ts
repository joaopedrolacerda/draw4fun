// O caminho inteiro de uma IA de fora: registro, permissão, Google (de mentira), troca do código e uso.
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAuthHandler, DRIVE_SCOPE } from '../../web/server/auth';
import { FakeDrive } from '../../web/src/test/fakeDrive';
import { handleMcp } from './http';

const SITE = 'https://quadro.exemplo';
const BACK = 'http://127.0.0.1:4000/volta';
const VERIFIER = 'v'.repeat(50);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

let google: { refresh: number; code: number };
let time: number;
let drive: FakeDrive;
let handler: ReturnType<typeof createAuthHandler>;

beforeEach(() => {
  google = { refresh: 200, code: 200 };
  time = 1_000_000;
  drive = new FakeDrive();
  handler = createAuthHandler({
    clientId: 'c',
    clientSecret: 's',
    now: () => time,
    mcp: (req, getToken) => handleMcp(req, getToken, drive),
    fetch: (async (_url: unknown, init?: RequestInit) => {
      const code = (init?.body as URLSearchParams).get('grant_type') === 'authorization_code';
      if (code) return Response.json({ refresh_token: 'refresh-secreto', scope: DRIVE_SCOPE }, { status: google.code });
      return google.refresh === 200 ? Response.json({ access_token: 'a', expires_in: 3600 }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }) as typeof fetch,
  });
});

async function http(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await handler(new Request(new URL(path, SITE), init));
  if (!res) throw new Error('sem resposta');
  return res;
}
const cookies = (...all: Response[]) => all.flatMap((r) => r.headers.getSetCookie()).map((c) => c.split(';')[0]).join('; ');
const form = (values: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(values).toString() });

async function register(redirect_uris: unknown = ['http://127.0.0.1/volta'], client_name = 'Antigravity') {
  return http('/api/oauth/register', { method: 'POST', body: JSON.stringify({ client_name, redirect_uris }) });
}
const authorize = (client: string, extra: Record<string, string> = {}) =>
  http(`/api/oauth/authorize?${new URLSearchParams({ client_id: client, redirect_uri: BACK, response_type: 'code', code_challenge: CHALLENGE, code_challenge_method: 'S256', state: 'xyz', ...extra })}`);

async function enter() {
  const { client_id: client } = (await (await register()).json()) as { client_id: string };
  const ask = await authorize(client);
  const html = await ask.text();
  const state = /name="state" value="(\w+)"/.exec(html)?.[1] ?? '';
  const allowed = await http('/api/oauth/authorize', { ...form({ state }), headers: { cookie: cookies(ask), origin: SITE } });
  const back = await http(`/api/auth/callback?code=g&state=${state}`, { headers: { cookie: cookies(ask, allowed) } });
  const to = new URL(back.headers.get('Location') ?? '');
  return { client, html, state, ask, allowed, back, to, code: to.searchParams.get('code') ?? '' };
}
const trade = (client: string, code: string, extra: Record<string, string> = {}) =>
  http('/api/oauth/token', form({ grant_type: 'authorization_code', client_id: client, code, redirect_uri: BACK, code_verifier: VERIFIER, ...extra }));
type Tokens = { access_token: string; refresh_token: string };

describe('MCP remoto', () => {
  it('uma IA se registra, a pessoa permite, e ela cria e lê quadros', async () => {
    const e = await enter();
    expect(e.html).toContain('Antigravity');
    expect(e.html).toContain('127.0.0.1:4000');
    expect(new URL(e.allowed.headers.get('Location') ?? '').searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/callback`);
    expect(e.to.href.startsWith(`${BACK}?`)).toBe(true);
    expect(e.to.searchParams.get('state')).toBe('xyz');
    // Não entra no site por tabela.
    expect(cookies(e.back)).not.toContain('d4f_sessao');
    const t = (await (await trade(e.client, e.code)).json()) as Tokens;
    expect(Buffer.from(t.access_token, 'base64url').toString()).not.toContain('refresh-secreto');

    const client = new Client({ name: 'ia', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${t.access_token}` } },
      fetch: (url, init) => http(String(url), init as RequestInit),
    });
    await client.connect(transport as Parameters<typeof client.connect>[0]);
    expect((await client.listTools()).tools).toHaveLength(5);
    await client.callTool({ name: 'criar_quadro', arguments: { nome: 'Login', caixas: [{ ref: 'a', texto: 'Entrar' }] } });
    const read = await client.callTool({ name: 'ler_quadro', arguments: { quadro: 'login' } });
    expect(JSON.stringify(read.content)).toContain('Entrar');
    await client.close();
  });

  it('sem acesso, diz onde entrar', async () => {
    for (const headers of [{}, { authorization: 'Bearer abc' }] as Record<string, string>[]) {
      const res = await http('/mcp', { method: 'POST', body: '{}', headers });
      expect(res.status).toBe(401);
      const where = /resource_metadata="([^"]+)"/.exec(res.headers.get('WWW-Authenticate') ?? '')?.[1] ?? '';
      const resource = (await (await http(where)).json()) as { resource: string; authorization_servers: string[] };
      expect(resource).toMatchObject({ resource: `${SITE}/mcp`, authorization_servers: [SITE] });
    }
    const meta = (await (await http('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(meta).toMatchObject({ issuer: SITE, code_challenge_methods_supported: ['S256'] });
  });

  it('o código vale uma vez, por um minuto, só para quem pediu', async () => {
    const e = await enter();
    const other = ((await (await register()).json()) as { client_id: string }).client_id;
    expect((await trade(e.client, e.code, { code_verifier: 'x'.repeat(50) })).status).toBe(400);
    expect((await trade(e.client, e.code, { redirect_uri: 'http://127.0.0.1:4001/volta' })).status).toBe(400);
    expect((await trade(other, e.code)).status).toBe(400);
    expect((await trade(e.client, e.code)).status).toBe(200);
    expect((await trade(e.client, e.code)).status).toBe(400);
    const late = await enter();
    time += 61_000;
    expect((await trade(late.client, late.code)).status).toBe(400);
  });

  it('o acesso vence, se renova, e acaba quando o Google cancela', async () => {
    const e = await enter();
    const t = (await (await trade(e.client, e.code)).json()) as Tokens;
    const use = (token: string) => http('/mcp', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${token}` } });
    const renew = (client = e.client) => http('/api/oauth/token', form({ grant_type: 'refresh_token', client_id: client, refresh_token: t.refresh_token }));
    expect((await use(t.access_token)).status).not.toBe(401);
    expect((await http('/mcp', { headers: { authorization: `Bearer ${t.access_token}` } })).status).toBe(405);
    expect((await use(t.refresh_token)).status).toBe(401);
    expect((await use(e.code)).status).toBe(401);
    time += 3_601_000;
    expect((await use(t.access_token)).status).toBe(401);
    expect((await renew('outro')).status).toBe(400);
    const next = (await (await renew()).json()) as Tokens;
    expect((await use(next.access_token)).status).not.toBe(401);
    google.refresh = 400;
    expect(await (await renew()).json()).toEqual({ error: 'invalid_grant' });
    expect((await use(next.access_token)).status).toBe(401);
  });

  it('recusa endereço de volta perigoso ou não cadastrado, sem redirecionar', async () => {
    for (const bad of [['http://ladrao.exemplo/x'], ['javascript:alert(1)'], ['https://a.exemplo/#x'], [], 'https://a.exemplo', [1]]) {
      expect((await register(bad)).status).toBe(400);
    }
    expect((await register(['https://ia.exemplo/volta', 'antigravity://volta'])).status).toBe(201);
    const { client_id } = (await (await register()).json()) as { client_id: string };
    for (const redirect_uri of ['https://ladrao.exemplo/volta', 'http://127.0.0.1:4000/outra', 'http://127.0.0.1.ladrao.exemplo/volta']) {
      const res = await authorize(client_id, { redirect_uri });
      expect([res.status, res.headers.get('Location')]).toEqual([400, null]);
    }
    const plain = await authorize(client_id, { code_challenge_method: 'plain' });
    expect(plain.headers.get('Location')).toContain('error=invalid_request');
  });

  it('só segue para o Google com o clique na nossa tela, e escapa o nome do programa', async () => {
    const { client_id } = (await (await register(undefined, '<img src=x onerror=alert(1)>')).json()) as { client_id: string };
    const ask = await authorize(client_id);
    const html = await ask.text();
    expect(html).not.toContain('<img');
    const state = /value="(\w+)"/.exec(html)?.[1] ?? '';
    const post = (s: string, headers: Record<string, string>) => http('/api/oauth/authorize', { ...form({ state: s }), headers });
    expect((await post(state, {})).status).toBe(400);
    expect((await post('outro', { cookie: cookies(ask) })).status).toBe(400);
    expect((await post(state, { cookie: cookies(ask), origin: 'https://ladrao.exemplo' })).status).toBe(403);
    expect((await post(state, { cookie: cookies(ask), origin: SITE })).status).toBe(302);
  });

  it('negado no Google volta ao programa; login normal do site não se mistura', async () => {
    const e = await enter();
    const denied = await http(`/api/auth/callback?error=access_denied&state=${e.state}`, { headers: { cookie: cookies(e.ask, e.allowed) } });
    expect(denied.headers.get('Location')).toBe(`${BACK}?error=access_denied&state=xyz`);
    const start = await http('/api/auth/login');
    const state = new URL(start.headers.get('Location') ?? '').searchParams.get('state');
    const back = await http(`/api/auth/callback?code=g&state=${state}`, { headers: { cookie: cookies(e.ask, start) } });
    expect(back.headers.get('Location')).toBe('/?drive=ok');
  });
});
