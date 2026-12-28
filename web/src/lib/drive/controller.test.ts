import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import { BoardStore, FIRST_BOARD } from '../boards/store';
import { newBoard } from '../core';
import { NeedsAuthError } from './auth';
import { DriveController, type DriveUiState } from './controller';

function setup(connected = false) {
  const drive = new FakeDrive();
  const store = new BoardStore({ factory: new IDBFactory(), channel: null });
  const auth = { connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}) };
  const states: DriveUiState[] = [];
  let flag = connected;
  const c = new DriveController(
    {
      auth, drive, store,
      flush: async () => {},
      connectedFlag: { get: () => flag, set: (v) => (flag = v) },
      onState: (s) => states.push(s),
    },
    { debounceMs: 20, pollMs: 60 },
  );
  const lists = () => drive.calls.filter((x) => x === 'findFolder').length;
  return { c, drive, store, auth, states, lists, flag: () => flag };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('DriveController', () => {
  it('sem conta, não fala com o Drive', async () => {
    const t = setup();
    await t.c.start();
    t.c.localChange();
    await wait(40);
    expect(t.states).toEqual(['off']);
    expect(t.drive.calls).toEqual([]);
  });

  it('conectado antes: ao abrir já sincroniza, sem clique', async () => {
    const t = setup(true);
    await t.c.start();
    expect(t.states.at(-1)).toBe('synced');
    expect(t.c.folderUrl).toBe('https://drive.google.com/drive/folders/raiz');
    t.c.dispose();
  });

  it('voltando do login, lembra a conexão', async () => {
    const t = setup();
    await t.c.start(true);
    expect(t.flag()).toBe(true);
    expect(t.states.at(-1)).toBe('synced');
    t.c.dispose();
  });

  it('mudanças seguidas viram uma rodada só, e confere de tempos em tempos', async () => {
    const t = setup(true);
    await t.c.start();
    t.c.localChange();
    t.c.localChange();
    t.c.localChange();
    await wait(45);
    expect(t.lists()).toBe(2);
    await wait(60);
    expect(t.lists()).toBeGreaterThanOrEqual(3);
    t.c.dispose();
  });

  it('saindo de vista, adianta o envio', async () => {
    const t = setup(true);
    await t.c.start();
    t.c.localChange();
    t.c.hurry();
    expect(t.states.at(-1)).toBe('syncing');
    t.c.dispose();
  });

  it('acesso cancelado para as tentativas; voltar à aba tenta de novo', async () => {
    const t = setup(true);
    t.drive.failNext = new NeedsAuthError();
    await t.c.start();
    expect(t.states.at(-1)).toBe('needs-auth');
    const before = t.lists();
    await wait(80);
    expect(t.lists()).toBe(before);
    await t.c.syncNow();
    expect(t.states.at(-1)).toBe('synced');
    t.c.dispose();
  });

  it('sair esquece os arquivos e mantém os quadros', async () => {
    const t = setup(true);
    const b = newBoard();
    b.addRectangle(0, 0, 10, 10, '#000', 2, 1);
    await t.store.save(FIRST_BOARD, b.toJson());
    b.free();
    await t.c.start();
    await t.c.disconnect();
    expect(t.flag()).toBe(false);
    expect((await t.store.boards())[0]).toMatchObject({ fileId: null });
    expect((await t.store.content(FIRST_BOARD))?.json).toContain('rectangle');
    expect(t.states.at(-1)).toBe('off');
  });

  it('sem internet para sair, continua conectado', async () => {
    const t = setup(true);
    await t.c.start();
    t.auth.disconnect.mockRejectedValueOnce(new TypeError('rede'));
    await t.c.disconnect();
    expect(t.flag()).toBe(true);
    t.c.dispose();
  });
});
