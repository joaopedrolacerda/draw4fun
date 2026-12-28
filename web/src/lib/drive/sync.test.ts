import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import { BoardStore, DEFAULT_WORKSPACE, FIRST_BOARD } from '../boards/store';
import { boardFromJson, newBoard } from '../core';
import { DriveAuthError, DriveError } from './api';
import { NeedsAuthError } from './auth';
import { SyncEngine, type SyncStatus } from './sync';

afterEach(() => vi.restoreAllMocks());

function drawing(...xs: number[]): string {
  const b = newBoard();
  for (const x of xs) b.addRectangle(x, 0, 10, 10, '#000', 2, 1);
  const json = b.toJson();
  b.free();
  return json;
}
function count(json: string | undefined): number {
  if (!json) return 0;
  const b = boardFromJson(json);
  const n = b.visibleIds().length;
  b.free();
  return n;
}

/** Um aparelho: armazenamento próprio e motor. */
function device(drive: FakeDrive) {
  const store = new BoardStore({ factory: new IDBFactory(), channel: null });
  const statuses: { status: SyncStatus; detail?: string }[] = [];
  const engine = new SyncEngine({ drive, store, flush: async () => {}, onStatus: (status, detail) => statuses.push({ status, detail }) });
  return {
    store,
    engine,
    sync: () => engine.sync(),
    last: () => statuses.at(-1),
    draw: (x: number, id = FIRST_BOARD) => store.save(id, drawing(x)),
    shapes: async (id = FIRST_BOARD) => count((await store.content(id))?.json),
    board: async (id = FIRST_BOARD) => (await store.boards()).find((b) => b.id === id),
  };
}
const writes = (d: FakeDrive) => d.calls.filter((c) => !['findFolder', 'list', 'inspect', 'download'].includes(c));

describe('SyncEngine: conteúdo', () => {
  it('primeira vez: cria as pastas e o arquivo com o quadro local', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.draw(0);
    await a.sync();
    const [file] = drive.boards();
    expect(file).toMatchObject({ name: 'Meu quadro', appId: FIRST_BOARD });
    expect(drive.items.get(file?.parent ?? '')).toMatchObject({ kind: 'workspace', name: 'Pessoal', parent: 'raiz' });
    expect(count(file?.content)).toBe(1);
    expect(a.last()?.status).toBe('synced');
  });

  it('sem mudança, só confere a lista', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.sync();
    drive.calls = [];
    await a.sync();
    expect(drive.calls).toEqual(['findFolder', 'list']);
  });

  it('edições nos dois aparelhos se juntam e param de ir e vir', async () => {
    const drive = new FakeDrive();
    const [a, b] = [device(drive), device(drive)];
    await a.draw(0);
    await a.sync();
    await b.draw(100);
    await b.sync();
    await a.draw(200);
    await a.sync();
    await b.sync();
    expect([await a.shapes(), await b.shapes()]).toEqual([3, 3]);
    drive.calls = [];
    for (let i = 0; i < 2; i++) await Promise.all([a.sync(), b.sync()]);
    expect(writes(drive)).toEqual([]);
  });

  it('envio de outro aparelho entre a lista e o envio daqui não se perde', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.draw(0);
    await a.sync();
    await a.draw(50);
    const list = drive.list.bind(drive);
    drive.list = async () => {
      const items = await list();
      drive.write(drive.boards()[0]?.id ?? '', drawing(300)); // alguém enviou agora
      drive.list = list;
      return items;
    };
    await a.sync();
    expect(count(drive.boards()[0]?.content)).toBe(3);
    expect(await a.shapes()).toBe(3);
  });

  it('envia também quadros que não estão abertos', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    const other = await a.store.createBoard(DEFAULT_WORKSPACE, 'Ideias', drawing(0));
    await a.sync();
    const b = device(drive);
    await b.sync();
    expect(await b.board(other.id)).toMatchObject({ name: 'Ideias' });
    expect(await b.shapes(other.id)).toBe(1);
  });

  it('sem internet ou sem login, a mudança espera e vai depois', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.sync();
    await a.draw(0);
    for (const [error, status] of [
      [new TypeError('Failed to fetch'), 'offline'],
      [new NeedsAuthError(), 'needs-auth'],
      [new DriveAuthError(), 'needs-auth'],
    ] as const) {
      drive.failNext = error;
      await a.sync();
      expect(a.last()?.status).toBe(status);
      expect(await a.store.hasUnsent()).toBe(true);
    }
    await a.sync();
    expect(a.last()?.status).toBe('synced');
    expect(count(drive.boards()[0]?.content)).toBe(1);
  });

  it('quadro ilegível no Drive não é sobrescrito nem trava os outros', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const drive = new FakeDrive();
    const a = device(drive);
    await a.sync();
    const bad = '{"schemaVersion":99,"elements":[]}';
    const id = drive.boards()[0]?.id ?? '';
    drive.write(id, bad);
    await a.draw(0);
    const other = await a.store.createBoard(DEFAULT_WORKSPACE, 'Outro', drawing(0));
    await a.sync();
    expect(drive.items.get(id)?.content).toBe(bad);
    expect(a.last()).toEqual({ status: 'error', detail: expect.stringMatching(/"Meu quadro".*não pôde ser lido/) });
    expect(drive.boards().find((b) => b.appId === other.id)).toBeDefined();
  });

  it('pedidos no meio de uma rodada viram uma rodada a mais', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    const first = a.sync();
    void a.sync();
    void a.sync();
    await first;
    expect(drive.calls.filter((c) => c === 'list')).toHaveLength(2);
  });
});

describe('SyncEngine: quadros e espaços', () => {
  it('nome, espaço e lixeira passam de um aparelho para o outro', async () => {
    const drive = new FakeDrive();
    const [a, b] = [device(drive), device(drive)];
    await a.sync();
    await b.sync();
    const work = await a.store.createWorkspace('Trabalho');
    await a.store.renameBoard(FIRST_BOARD, 'Planos');
    await a.store.moveBoard(FIRST_BOARD, work.id);
    await a.sync();
    await b.sync();
    expect((await b.store.workspaces()).map((w) => w.name)).toContain('Trabalho');
    expect(await b.board()).toMatchObject({ name: 'Planos', workspaceId: work.id });

    await b.store.trashBoard(FIRST_BOARD);
    await b.sync();
    await a.sync();
    expect((await a.board())?.deletedAt).not.toBeNull();
    await a.store.restoreBoard(FIRST_BOARD);
    await a.sync();
    await b.sync();
    expect((await b.board())?.deletedAt).toBeNull();
    expect(drive.boards()).toHaveLength(1);
  });

  it('aparelho novo e vazio não apaga nem renomeia o que há no Drive', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.draw(0);
    await a.store.renameBoard(FIRST_BOARD, 'Planos');
    await a.sync();
    const fresh = device(drive);
    drive.calls = [];
    await fresh.sync();
    expect(writes(drive)).toEqual([]);
    expect(await fresh.board()).toMatchObject({ name: 'Planos' });
    expect(await fresh.shapes()).toBe(1);
  });

  it('na lixeira do Drive com desenho não enviado daqui, o quadro volta', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.sync();
    const [file] = drive.boards();
    if (file) file.trashed = true;
    await a.draw(0);
    await a.sync();
    await a.sync();
    expect((await a.board())?.deletedAt).toBeNull();
    const live = drive.boards().filter((b) => !b.trashed);
    expect(live).toHaveLength(1);
    expect(count(live[0]?.content)).toBe(1);
  });

  it('se o Drive não deixa tirar da lixeira, envia o quadro de novo', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.draw(0);
    await a.sync();
    await a.store.trashBoard(FIRST_BOARD);
    await a.sync();
    await a.store.restoreBoard(FIRST_BOARD);
    drive.change = async () => {
      throw new DriveError('proibido', 403);
    };
    await a.sync();
    await a.sync();
    expect(drive.boards().filter((b) => !b.trashed && count(b.content) === 1)).toHaveLength(1);
    expect(a.last()?.status).toBe('synced');
  });

  it('apagado de vez no Drive: é enviado de novo; se já estava na lixeira, some', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    const other = await a.store.createBoard(DEFAULT_WORKSPACE, 'Outro', drawing(0));
    await a.draw(0);
    await a.sync();
    await a.store.trashBoard(other.id);
    await a.sync();
    for (const f of drive.boards()) drive.items.delete(f.id);
    await a.sync();
    expect(drive.boards().map((f) => f.appId)).toEqual([FIRST_BOARD]);
    expect(await a.board(other.id)).toBeUndefined();
  });

  it('pasta Pessoal apagada no Drive é recriada', async () => {
    const drive = new FakeDrive();
    const a = device(drive);
    await a.sync();
    for (const i of drive.items.values()) i.trashed = true;
    await a.sync();
    expect([...drive.items.values()].filter((i) => i.kind === 'workspace' && !i.trashed)).toHaveLength(1);
    expect((await a.store.workspaces())[0]?.deletedAt).toBeNull();
  });

  it('espaço apagado some no outro aparelho', async () => {
    const drive = new FakeDrive();
    const [a, b] = [device(drive), device(drive)];
    const work = await a.store.createWorkspace('Trabalho');
    await a.sync();
    await b.sync();
    await a.store.deleteWorkspace(work.id);
    await a.sync();
    await b.sync();
    expect((await b.store.workspaces()).find((w) => w.id === work.id)?.deletedAt).not.toBeNull();
  });

  it('quadro de antes dos espaços continua o mesmo arquivo, agora na pasta Pessoal', async () => {
    const drive = new FakeDrive();
    drive.root = 'raiz';
    const older = drive.put({ name: 'Meu quadro', content: drawing(1, 2) });
    const id = drive.put({ name: 'Meu quadro', content: drawing(0) });
    const a = device(drive);
    await a.draw(100); // já havia desenho neste navegador
    await a.sync();
    await a.sync();
    const file = drive.items.get(id);
    expect(file?.appId).toBe(FIRST_BOARD);
    expect(drive.items.get(file?.parent ?? '')?.name).toBe('Pessoal');
    expect(count(file?.content)).toBe(2);
    expect(await a.shapes(older)).toBe(2);
    expect(drive.boards()).toHaveLength(2);
  });
});
