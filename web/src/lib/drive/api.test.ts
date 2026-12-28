import { describe, expect, it, vi } from 'vitest';
import { DriveApi, DriveAuthError, DriveError } from './api';

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(responses: Response[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('resposta não prevista');
    return next;
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const header = (c: Call | undefined, name: string) => (c?.init.headers as Record<string, string> | undefined)?.[name];

describe('DriveApi', () => {
  it('manda o token e acha a pasta pelo nome', async () => {
    const { fn, calls } = fakeFetch([json({ files: [{ id: 'pasta1', name: 'draw4fun' }] })]);
    const api = new DriveApi(async () => 'tok', fn);
    expect(await api.findFolder()).toBe('pasta1');
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]?.url ?? '');
    expect(url.searchParams.get('q')).toContain("name='draw4fun'");
    expect(url.searchParams.get('q')).toContain('trashed=false');
    expect(header(calls[0], 'Authorization')).toBe('Bearer tok');
  });

  it('só com a pasta do tempo do Rabisco, renomeia e usa ela', async () => {
    const { fn, calls } = fakeFetch([json({ files: [{ id: 'velha', name: 'Rabisco' }] }), json({ id: 'velha' })]);
    expect(await new DriveApi(async () => 't', fn).findFolder()).toBe('velha');
    expect(new URL(calls[0]?.url ?? '').searchParams.get('q')).toContain("name='Rabisco'");
    expect(calls[1]?.url).toContain('/drive/v3/files/velha?');
    expect(calls[1]?.init.method).toBe('PATCH');
    expect(calls[1]?.init.body).toBe('{"name":"draw4fun"}');
  });

  it('com as duas pastas, fica com a de nome novo sem renomear nada', async () => {
    const { fn, calls } = fakeFetch([json({ files: [{ id: 'velha', name: 'Rabisco' }, { id: 'nova', name: 'draw4fun' }] })]);
    expect(await new DriveApi(async () => 't', fn).findFolder()).toBe('nova');
    expect(calls).toHaveLength(1);
  });

  it('sem pasta devolve null', async () => {
    const { fn } = fakeFetch([json({ files: [] })]);
    expect(await new DriveApi(async () => 't', fn).findFolder()).toBeNull();
  });

  it('cria o quadro na pasta do espaço, com nome, marca e conteúdo num envio só', async () => {
    const { fn, calls } = fakeFetch([json({ id: 'arq1', md5Checksum: 'h' })]);
    expect(await new DriveApi(async () => 't', fn).createBoard('pasta1', 'Ideias', 'q1', '{"x":1}')).toEqual({ id: 'arq1', hash: 'h' });
    const body = String(calls[0]?.init.body);
    expect(body).toContain('"name":"Ideias.draw4fun"');
    expect(body).toContain('"parents":["pasta1"]');
    expect(body).toContain('"appProperties":{"draw4fun":"board","draw4funId":"q1"}');
    expect(body).toContain('{"x":1}');
  });

  it('atualiza só o conteúdo', async () => {
    const { fn, calls } = fakeFetch([json({ id: 'arq1', md5Checksum: 'h2' })]);
    expect(await new DriveApi(async () => 't', fn).updateContent('arq1', '{}')).toEqual({ id: 'arq1', hash: 'h2' });
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(calls[0]?.url).toContain('/upload/drive/v3/files/arq1?uploadType=media');
  });

  it('baixa o conteúdo como texto', async () => {
    const { fn, calls } = fakeFetch([new Response('{"a":1}')]);
    expect(await new DriveApi(async () => 't', fn).download('arq1')).toBe('{"a":1}');
    expect(calls[0]?.url).toContain('/files/arq1?alt=media');
  });

  it('lista tudo, página por página, inclusive lixeira e quadros do tempo do Rabisco', async () => {
    const { fn, calls } = fakeFetch([
      json({
        nextPageToken: 'mais',
        files: [{ id: 'p', name: 'Trabalho', parents: ['raiz'], appProperties: { draw4fun: 'workspace', draw4funId: 'w1' } }],
      }),
      json({
        files: [
          { id: 'a', name: 'Meu quadro.rabisco', md5Checksum: 'h', trashed: true, modifiedTime: '1970-01-01T00:00:01Z', appProperties: { rabisco: 'board' } },
        ],
      }),
    ]);
    const items = await new DriveApi(async () => 't', fn).list();
    expect(items).toMatchObject([
      { id: 'p', kind: 'workspace', appId: 'w1', name: 'Trabalho', parent: 'raiz', trashed: false },
      { id: 'a', kind: 'board', appId: null, name: 'Meu quadro', hash: 'h', trashed: true, modified: 1000 },
    ]);
    expect(new URL(calls[0]?.url ?? '').searchParams.get('q')).not.toContain('trashed');
    expect(new URL(calls[1]?.url ?? '').searchParams.get('pageToken')).toBe('mais');
  });

  it('muda nome, pasta e lixeira, e tira a marca antiga', async () => {
    const { fn, calls } = fakeFetch([json({ id: 'a' })]);
    await new DriveApi(async () => 't', fn).change('a', {
      kind: 'board', appId: 'q1', name: 'Novo', trashed: false, parent: 'p2', currentParent: 'p1',
    });
    const url = new URL(calls[0]?.url ?? '');
    expect(url.searchParams.get('addParents')).toBe('p2');
    expect(url.searchParams.get('removeParents')).toBe('p1');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      name: 'Novo.draw4fun',
      trashed: false,
      appProperties: { draw4fun: 'board', draw4funId: 'q1', rabisco: null },
    });
  });

  it('apagado de vez conta como inexistente; na lixeira, não', async () => {
    const { fn } = fakeFetch([json({}, 404), json({ id: 'a', trashed: true, md5Checksum: 'h' })]);
    const api = new DriveApi(async () => 't', fn);
    expect(await api.inspect('a')).toBeNull();
    expect(await api.inspect('a')).toEqual({ trashed: true, hash: 'h' });
  });

  it('401 tenta de novo com token renovado; insistindo, pede para entrar', async () => {
    const { fn, calls } = fakeFetch([json({}, 401), json({ files: [] }), json({}, 401), json({}, 401)]);
    const api = new DriveApi(async (renew) => (renew ? 'novo' : 'velho'), fn);
    expect(await api.findFolder()).toBeNull();
    expect(header(calls[1], 'Authorization')).toBe('Bearer novo');
    await expect(api.findFolder()).rejects.toBeInstanceOf(DriveAuthError);
  });

  it('outros erros levam a mensagem do Drive', async () => {
    const { fn } = fakeFetch([json({ error: { message: 'cota cheia' } }, 403)]);
    const e = await new DriveApi(async () => 't', fn).findFolder().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DriveError);
    expect(e).toMatchObject({ message: 'cota cheia', status: 403 });
  });
});
