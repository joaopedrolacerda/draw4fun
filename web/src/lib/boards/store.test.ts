import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { boardFromJson, newBoard } from '../core';
import { type Channel, BoardStore, DEFAULT_WORKSPACE, FIRST_BOARD, type StoreChange, TRASH_MS } from './store';
import { mergeJson, sameContent } from './content';
import { when } from './when';

/** Quadro com um retângulo em cada `x`. */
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
const open = (factory = new IDBFactory(), now?: () => number) => new BoardStore({ factory, channel: null, now });

async function oldDb(factory: IDBFactory, name: string, entries: Record<string, string>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('drawings');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction('drawings', 'readwrite');
    for (const [k, v] of Object.entries(entries)) tx.objectStore('drawings').put(v, k);
    tx.oncomplete = () => resolve();
  });
  db.close();
}

describe('BoardStore: abrir e migrar', () => {
  it('começa com o espaço Pessoal e um quadro vazio, sem nada a enviar de conteúdo', async () => {
    const s = open();
    expect((await s.workspaces()).map((w) => w.name)).toEqual(['Pessoal']);
    expect(await s.boards()).toMatchObject([{ id: FIRST_BOARD, name: 'Meu quadro', rev: 0, sentRev: 0 }]);
  });

  it.each(['draw4fun', 'rabisco'])('o desenho único do banco "%s" vira o primeiro quadro', async (name) => {
    const factory = new IDBFactory();
    const json = drawing(0, 50);
    await oldDb(factory, name, { current: json, 'ilegivel-1': 'x' });
    const s = open(factory);
    expect((await s.content(FIRST_BOARD))?.json).toBe(json);
    expect((await s.boards())[0]).toMatchObject({ rev: 1, sentRev: 0, workspaceId: DEFAULT_WORKSPACE });
  });
});

describe('BoardStore: conteúdo', () => {
  it('duas abas no mesmo quadro: as mudanças das duas ficam', async () => {
    const factory = new IDBFactory();
    const [a, b] = [open(factory), open(factory)];
    await a.save(FIRST_BOARD, drawing(0));
    await b.save(FIRST_BOARD, drawing(100)); // esta aba nunca viu o retângulo da outra
    expect(count((await a.content(FIRST_BOARD))?.json)).toBe(2);
  });

  it('avisa a outra aba do conteúdo, e a própria só da lista', async () => {
    const factory = new IDBFactory();
    const ends: Channel[] = [];
    const channel = (): Channel => {
      const me: Channel = {
        onmessage: null,
        close() {},
        postMessage: (data) => ends.filter((c) => c !== me).forEach((c) => c.onmessage?.({ data } as MessageEvent)),
      };
      ends.push(me);
      return me;
    };
    const a = new BoardStore({ factory, channel: channel() });
    const b = new BoardStore({ factory, channel: channel() });
    const seen: Record<string, StoreChange[]> = { a: [], b: [] };
    a.subscribe((c) => seen.a?.push(c));
    b.subscribe((c) => seen.b?.push(c));
    await a.save(FIRST_BOARD, drawing(0));
    expect(seen).toEqual({ a: [{}], b: [{ contentId: FIRST_BOARD }] });
  });

  it('gravar o mesmo conteúdo não cria nada a enviar', async () => {
    const s = open();
    const json = drawing(0);
    await s.save(FIRST_BOARD, json);
    await s.save(FIRST_BOARD, json);
    expect((await s.boards())[0]?.rev).toBe(1);
  });

  it('mudança feita durante o envio continua pendente', async () => {
    const s = open();
    await s.save(FIRST_BOARD, drawing(0));
    const sent = (await s.content(FIRST_BOARD))?.rev ?? 0;
    await s.save(FIRST_BOARD, drawing(50));
    await s.markSent(FIRST_BOARD, sent, 'arq', 'h1');
    expect(await s.hasUnsent()).toBe(true);
  });

  it('conteúdo ilegível do Drive não toca no que está guardado', async () => {
    const s = open();
    const json = drawing(0);
    await s.save(FIRST_BOARD, json);
    await expect(s.applyRemote(FIRST_BOARD, '{"schemaVersion":99,"elements":[]}', 'h', 1)).rejects.toThrow();
    expect((await s.content(FIRST_BOARD))?.json).toBe(json);
    expect((await s.boards())[0]?.remoteHash).toBeNull();
  });

  it('a ordem dos elementos não conta como diferença', () => {
    const [a, b] = [drawing(0), drawing(50)];
    expect(sameContent(mergeJson(a, b), mergeJson(b, a))).toBe(true);
    expect(sameContent(a, b)).toBe(false);
  });
});

describe('BoardStore: quadros e espaços', () => {
  it('cria, renomeia, move e duplica', async () => {
    const s = open();
    const work = await s.createWorkspace('Trabalho');
    const b = await s.createBoard(DEFAULT_WORKSPACE, 'Ideias', drawing(0));
    await s.renameBoard(b.id, 'Planos');
    await s.moveBoard(b.id, work.id);
    const copy = await s.duplicateBoard(b.id);
    expect(copy).toMatchObject({ name: 'Planos (cópia)', workspaceId: work.id });
    await s.save(copy.id, drawing(80));
    expect(count((await s.content(b.id))?.json)).toBe(1);
    expect(count((await s.content(copy.id))?.json)).toBe(2);
  });

  it('lixeira: volta com o conteúdo, e some de vez só depois de 30 dias', async () => {
    let now = 1000;
    const s = open(new IDBFactory(), () => now);
    const b = await s.createBoard(DEFAULT_WORKSPACE, 'Ideias', drawing(0));
    await s.trashBoard(b.id);
    now += TRASH_MS - 1;
    await s.purgeTrash();
    await s.restoreBoard(b.id);
    expect(count((await s.content(b.id))?.json)).toBe(1);
    await s.trashBoard(b.id);
    now += TRASH_MS + 1;
    await s.purgeTrash();
    expect(await s.content(b.id)).toBeNull();
  });

  it('só apaga espaço vazio, e quadro restaurado de espaço apagado vai para o Pessoal', async () => {
    const s = open();
    const work = await s.createWorkspace('Trabalho');
    const b = await s.createBoard(work.id, 'x');
    expect(await s.deleteWorkspace(work.id)).toBe(false);
    expect(await s.deleteWorkspace(DEFAULT_WORKSPACE)).toBe(false);
    await s.trashBoard(b.id);
    expect(await s.deleteWorkspace(work.id)).toBe(true);
    await s.restoreBoard(b.id);
    expect((await s.boards()).find((x) => x.id === b.id)?.workspaceId).toBe(DEFAULT_WORKSPACE);
  });
});

it('when: poucas letras', () => {
  vi.stubEnv('TZ', 'America/Sao_Paulo');
  const now = new Date(2026, 11, 28, 15, 0).getTime();
  expect(when(now - 20_000, now)).toBe('agora');
  expect(when(now - 5 * 60_000, now)).toBe('há 5 min');
  expect(when(now - 3 * 3_600_000, now)).toBe('há 3 h');
  expect(when(now - 20 * 3_600_000, now)).toBe('ontem');
  expect(when(now - 3 * 86_400_000, now)).toBe('há 3 dias');
  vi.unstubAllEnvs();
});
