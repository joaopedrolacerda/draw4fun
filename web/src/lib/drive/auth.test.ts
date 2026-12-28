import { describe, expect, it, vi } from 'vitest';
import { NeedsAuthError, ServerAuth } from './auth';

function setup(url: string, ...answers: Response[]) {
  const state = { url, now: 0, went: '' };
  const fetchFn = vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new TypeError('sem rede');
    return next;
  });
  const auth = new ServerAuth({
    currentUrl: () => state.url,
    replaceUrl: (u) => (state.url = u),
    navigate: (u) => (state.went = u),
    fetch: fetchFn as unknown as typeof fetch,
    now: () => state.now,
  });
  return { auth, state, fetchFn };
}
const ok = (accessToken: string) => new Response(JSON.stringify({ accessToken, expiresIn: 3600 }));

describe('ServerAuth', () => {
  it('entrar leva ao login do servidor', () => {
    const { auth, state } = setup('https://x/');
    void auth.connect();
    expect(state.went).toBe('/api/auth/login');
  });

  it('a volta do Google é lida uma vez e some da URL', () => {
    const { auth, state } = setup('https://x/?drive=ok');
    expect(auth.completeRedirect()).toEqual({ ok: true });
    expect(state.url).toBe('https://x/');
    expect(auth.completeRedirect()).toBeNull();
    expect(setup('https://x/?drive=negado').auth.completeRedirect()).toEqual({ ok: false, error: 'O acesso ao Google foi negado.' });
  });

  it('reaproveita o token e renova sozinho perto de vencer', async () => {
    const { auth, state, fetchFn } = setup('https://x/', ok('um'), ok('dois'));
    expect(await Promise.all([auth.token(), auth.token()])).toEqual(['um', 'um']);
    state.now = 3_500_000;
    expect(await auth.token()).toBe('um');
    state.now = 3_550_000;
    expect(await auth.token()).toBe('dois');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('com force, troca mesmo um token ainda válido', async () => {
    const { auth } = setup('https://x/', ok('um'), ok('dois'));
    await auth.token();
    expect(await auth.token(true)).toBe('dois');
  });

  it('só 401 pede para entrar; servidor ou rede com problema é passageiro', async () => {
    const { auth } = setup('https://x/', new Response('{}', { status: 401 }), new Response('{}', { status: 502 }));
    await expect(auth.token()).rejects.toBeInstanceOf(NeedsAuthError);
    await expect(auth.token()).rejects.not.toBeInstanceOf(NeedsAuthError);
    await expect(auth.token()).rejects.toBeInstanceOf(TypeError);
  });
});
