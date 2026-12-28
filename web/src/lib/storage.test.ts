import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Autosaver,
  type DrawingStore,
  EmergencyBackup,
  LEGACY_LOCAL_KEYS,
  type SaveStatus,
  migrateLegacyKeys,
} from './storage';

describe('migração do tempo do Rabisco', () => {
  it('chaves antigas passam para as novas sem sobrescrever as que já existem', () => {
    const data = new Map<string, string>([
      ['rabisco:nao-salvo', 'backup'],
      ['rabisco:drive-estado', 'estado-velho'],
      ['draw4fun:drive-estado', 'estado-novo'],
      ['rabisco:diagrama-rascunho', 'lixo'],
    ]);
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    migrateLegacyKeys(storage, LEGACY_LOCAL_KEYS);
    expect(Object.fromEntries(data)).toEqual({ 'draw4fun:nao-salvo': 'backup', 'draw4fun:drive-estado': 'estado-novo' });
  });
});

describe('Autosaver', () => {
  afterEach(() => vi.useRealTimers());

  function memoryStore(): DrawingStore & { saves: string[] } {
    const saves: string[] = [];
    return { saves, save: async (json) => void saves.push(json) };
  }

  it('junta várias mudanças seguidas num salvamento só', async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    let n = 0;
    const statuses: SaveStatus[] = [];
    const saver = new Autosaver(store, () => `v${++n}`, (s) => statuses.push(s), 500);
    saver.schedule();
    saver.schedule();
    saver.schedule();
    expect(store.saves).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(store.saves).toEqual(['v1']);
    expect(statuses.at(0)).toBe('pending');
    expect(statuses.at(-1)).toBe('saved');
  });

  it('sabe quando há mudança pendente', async () => {
    vi.useFakeTimers();
    const saver = new Autosaver(memoryStore(), () => 'x', () => {}, 500);
    expect(saver.hasPending).toBe(false);
    saver.schedule();
    expect(saver.hasPending).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(saver.hasPending).toBe(false);
  });

  it('flush salva na hora e cancela o agendado', async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    const saver = new Autosaver(store, () => 'agora', () => {}, 500);
    saver.schedule();
    await saver.flush();
    expect(store.saves).toEqual(['agora']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.saves).toEqual(['agora']);
  });

  it('erro ao salvar vira status de erro, sem derrubar', async () => {
    const statuses: SaveStatus[] = [];
    const failing: DrawingStore = { save: async () => Promise.reject(new Error('cheio')) };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const saver = new Autosaver(failing, () => 'x', (s) => statuses.push(s));
    await saver.flush();
    expect(statuses.at(-1)).toBe('error');
    spy.mockRestore();
  });
});

describe('EmergencyBackup', () => {
  function memory(): Storage {
    const data = new Map<string, string>();
    return {
      get length() {
        return data.size;
      },
      key: (i) => [...data.keys()][i] ?? null,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
      clear: () => data.clear(),
    };
  }

  it('guarda uma cópia por quadro e limpa só a pedida', () => {
    const backup = new EmergencyBackup(memory());
    expect(backup.write('a', '1')).toBe(true);
    backup.write('b', '2');
    backup.clear('a');
    expect(backup.readAll()).toEqual([{ boardId: 'b', json: '2' }]);
  });

  it('cópia de quando só havia um quadro vale para o primeiro', () => {
    const storage = memory();
    storage.setItem('draw4fun:nao-salvo', 'x');
    storage.setItem('outra-coisa', 'y');
    const backup = new EmergencyBackup(storage);
    expect(backup.readAll()).toEqual([{ boardId: 'principal', json: 'x' }]);
    backup.clear('principal');
    expect(backup.readAll()).toEqual([]);
  });

  it('armazenamento cheio ou ausente não derruba', () => {
    const full = { ...memory(), setItem: () => { throw new DOMException('cheio', 'QuotaExceededError'); } };
    expect(new EmergencyBackup(full).write('a', 'x')).toBe(false);
    expect(new EmergencyBackup(null).write('a', 'x')).toBe(false);
    expect(new EmergencyBackup(null).readAll()).toEqual([]);
  });
});
