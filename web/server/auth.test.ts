import { describe, expect, it, vi } from 'vitest';
import { createAuthHandler, DRIVE_SCOPE } from './auth';

const SITE = 'https://quadro.exemplo';

function setup(...answers: (Response | Error)[]) {
  const forms: { url: string; form: URLSearchParams }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    forms.push({ url: String(url), form: init?.body as URLSearchParams });
    const next = answers.shift();
    if (!next) throw new Error('resposta não prevista');
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  const handler = createAuthHandler({ clientId: 'cliente', clientSecret: 'segredo', fetch: fetchFn });
  const call = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const res = await handler(new Request(`${SITE}${path}`, { method, headers }));
    if (!res) throw new Error('sem resposta');
    return res;
  };
  return { call, forms, handler };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const cookiePair = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';

/** Faz o login inteiro e devolve o cookie de sessão. */
async function enter(t: ReturnType<typeof setup>) {
  const start = await t.call('GET', '/api/auth/login');
  const state = new URL(start.headers.get('Location') ?? '').searchParams.get('state');
  const back = await t.call('GET', `/api/auth/callback?code=abc&state=${state}`, { cookie: cookiePair(start, 'd4f_estado') });
  return { back, session: cookiePair(back, 'd4f_sessao') };
}
const granted = () => json({ refresh_token: 'refresh-secreto', access_token: 'a', scope: DRIVE_SCOPE });
const post = { origin: SITE };

describe('login no servidor', () => {
  it('leva ao Google pedindo acesso que se renova', async () => {
    const res = await setup().call('GET', '/api/auth/login');
    const url = new URL(res.headers.get('Location') ?? '');
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'cliente',
      redirect_uri: `${SITE}/api/auth/callback`,
      response_type: 'code',
      access_type: 'offline',
      scope: DRIVE_SCOPE,
    });
  });

  it('guarda o refresh token cifrado, fora do alcance da página', async () => {
    const t = setup(granted());
    const { back, session } = await enter(t);
    expect(back.headers.get('Location')).toBe('/?drive=ok');
    expect(t.forms[0]?.form.get('code')).toBe('abc');
    const full = back.headers.getSetCookie().find((c) => c.startsWith('d4f_sessao=')) ?? '';
    expect(full).toMatch(/HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
    expect(session).not.toContain('refresh-secreto');
    expect(Buffer.from(session.split('=')[1] ?? '', 'base64url').toString()).not.toContain('refresh-secreto');
  });

  it('renova o acesso com o cookie', async () => {
    const t = setup(granted(), json({ access_token: 'novo', expires_in: 3599 }));
    const { session } = await enter(t);
    const res = await t.call('POST', '/api/auth/token', { ...post, cookie: session });
    expect(await res.json()).toEqual({ accessToken: 'novo', expiresIn: 3599 });
    expect(t.forms[1]?.form.get('refresh_token')).toBe('refresh-secreto');
  });

  it('acesso cancelado no Google pede para entrar e limpa o cookie', async () => {
    const t = setup(granted(), json({ error: 'invalid_grant' }, 400));
    const { session } = await enter(t);
    const res = await t.call('POST', '/api/auth/token', { ...post, cookie: session });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()[0]).toContain('Max-Age=0');
  });

  it('Google fora do ar é passageiro: a sessão continua', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup(granted(), new TypeError('rede'), json({ error: 'internal' }, 500));
    const { session } = await enter(t);
    for (let i = 0; i < 2; i++) {
      const res = await t.call('POST', '/api/auth/token', { ...post, cookie: session });
      expect(res.status).toBe(502);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    vi.restoreAllMocks();
  });

  it('sem cookie ou com cookie mexido, pede para entrar', async () => {
    const t = setup();
    expect((await t.call('POST', '/api/auth/token', post)).status).toBe(401);
    expect((await t.call('POST', '/api/auth/token', { ...post, cookie: 'd4f_sessao=abcdef' })).status).toBe(401);
  });

  it('recusa pedido de outro site e resposta com estado trocado', async () => {
    const t = setup();
    expect((await t.call('POST', '/api/auth/token', { origin: 'https://outro.exemplo' })).status).toBe(403);
    expect((await t.call('POST', '/api/auth/logout')).status).toBe(403);
    const res = await t.call('GET', '/api/auth/callback?code=x&state=1', { cookie: 'd4f_estado=2' });
    expect(res.headers.get('Location')).toBe('/?drive=estado');
  });

  it('acesso negado e permissão desmarcada voltam com o motivo', async () => {
    const t = setup(json({ refresh_token: 'r', scope: 'openid' }));
    const denied = await t.call('GET', '/api/auth/callback?error=access_denied&state=1', { cookie: 'd4f_estado=1' });
    expect(denied.headers.get('Location')).toBe('/?drive=negado');
    expect((await enter(t)).back.headers.get('Location')).toBe('/?drive=permissao');
  });

  it('sair revoga no Google e apaga o cookie', async () => {
    const t = setup(granted(), json({}));
    const { session } = await enter(t);
    const res = await t.call('POST', '/api/auth/logout', { ...post, cookie: session });
    expect(t.forms[1]?.form.get('token')).toBe('refresh-secreto');
    expect(res.headers.getSetCookie()[0]).toContain('Max-Age=0');
  });

  it('sem segredo configurado, avisa; fora de /api/auth não responde', async () => {
    const handler = createAuthHandler({ clientId: 'c', clientSecret: '' });
    expect((await handler(new Request(`${SITE}/api/auth/login`)))?.headers.get('Location')).toBe('/?drive=config');
    expect(await handler(new Request(`${SITE}/outra`))).toBeNull();
  });
});
