import { describe, expect, it, vi } from 'vitest';
import { NeedsAuthError } from './auth';
import { LinkGoneError, openShared, Sharing, sharedLink } from './share';

function setup(status = 200) {
  const keys = new Map<string, string>();
  const fetchFn = vi.fn(async (url: string | URL | Request) => {
    const q = new URL(String(url), 'https://x').searchParams;
    return new Response(JSON.stringify({ link: `${q.get('file')}.${q.get('key')}` }), { status });
  });
  const drive = {
    shareKey: async (id: string) => keys.get(id) ?? null,
    setShareKey: async (id: string, key: string | null) => void (key ? keys.set(id, key) : keys.delete(id)),
  };
  return { keys, sharing: new Sharing(drive, { fetch: fetchFn as unknown as typeof fetch, site: () => 'https://quadro.exemplo' }) };
}

describe('compartilhar', () => {
  it('liga, mostra o mesmo link depois, desliga e liga com outra chave', async () => {
    const { sharing, keys } = setup();
    expect(await sharing.current('f1')).toBeNull();
    const first = await sharing.start('f1');
    expect(first).toBe(`https://quadro.exemplo/#ver=f1.${keys.get('f1')}`);
    expect(await sharing.current('f1')).toBe(first);
    await sharing.stop('f1');
    expect(await sharing.current('f1')).toBeNull();
    expect(await sharing.start('f1')).not.toBe(first);
  });

  it('se o servidor não faz o link, o quadro não fica compartilhado', async () => {
    const out = setup(401);
    await expect(out.sharing.start('f1')).rejects.toBeInstanceOf(NeedsAuthError);
    await expect(setup(502).sharing.start('f1')).rejects.toThrow('Tente de novo');
    expect(out.keys.size).toBe(0);
  });

  it('reconhece o link e separa desligado de falha passageira', async () => {
    expect(sharedLink('#ver=abc')).toBe('abc');
    expect(sharedLink('')).toBeNull();
    const answer = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;
    await expect(openShared('x', answer(404))).rejects.toBeInstanceOf(LinkGoneError);
    await expect(openShared('x', answer(502))).rejects.not.toBeInstanceOf(LinkGoneError);
  });
});
