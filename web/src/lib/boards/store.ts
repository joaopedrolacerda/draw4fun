// Quadros e espaços deste navegador, no IndexedDB. É a única verdade do aparelho: as abas e o
// Drive nunca trocam conteúdo direto, só por aqui, e toda gravação junta com o que já estava
// guardado (merge do núcleo). Por isso duas abas no mesmo quadro não apagam uma à outra.

import { mergeJson, normalize, sameContent } from './content';

export const DEFAULT_WORKSPACE = 'pessoal';
/** Quadro único de antes de haver vários. O id fixo faz todos os aparelhos concordarem. */
export const FIRST_BOARD = 'principal';
export const FIRST_BOARD_NAME = 'Meu quadro';
/** Tempo na lixeira, igual ao do Google Drive. */
export const TRASH_MS = 30 * 24 * 3600 * 1000;

export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
  deletedAt: number | null;
  /** Pasta no Drive. */
  folderId: string | null;
  /** Nome ou exclusão mudou aqui e ainda não foi para o Drive. */
  metaDirty: boolean;
}

export interface BoardMeta {
  id: string;
  name: string;
  workspaceId: string;
  updatedAt: number;
  /** Na lixeira desde quando. */
  deletedAt: number | null;
  fileId: string | null;
  /** Conteúdo do arquivo no Drive já juntado aqui (hash dado pelo Drive). */
  remoteHash: string | null;
  /** Sobe a cada mudança de conteúdo; diferente de `sentRev`, há o que enviar. */
  rev: number;
  sentRev: number;
  /** Nome, espaço ou lixeira mudou aqui e ainda não foi para o Drive. */
  metaDirty: boolean;
}

export interface StoreChange {
  /** Quadro cujo conteúdo mudou; ausente quando só mudou a lista. */
  contentId?: string;
}

/** Aviso entre abas. O `BroadcastChannel` do navegador já serve. */
export interface Channel {
  postMessage(message: unknown): void;
  onmessage: ((e: MessageEvent) => void) | null;
  close(): void;
}

const DB_NAME = 'draw4fun';
/** Banco de quando o app se chamava Rabisco. */
const LEGACY_DB_NAME = 'rabisco';
/** Desenho único das versões antigas (chave `current`) e cópias de segurança. */
const DRAWINGS = 'drawings';
const BOARDS = 'boards';
const CONTENT = 'content';
const WORKSPACES = 'workspaces';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('falha no IndexedDB'));
  });
}

async function transact<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = db.transaction([...db.objectStoreNames], mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('falha ao gravar'));
  });
  done.catch(() => {}); // quem espera é o `await done` abaixo; aqui só evita erro solto
  try {
    const result = await run(tx);
    await done;
    return result;
  } catch (e) {
    try {
      tx.abort();
    } catch {
      // Já tinha terminado.
    }
    throw e;
  }
}

const hasUnsent = (b: BoardMeta) => b.metaDirty || (b.deletedAt === null && (b.fileId === null || b.rev !== b.sentRev));

export interface StoreOptions {
  factory?: IDBFactory;
  channel?: Channel | null;
  now?: () => number;
  /** Outra aba com uma versão antiga do site está segurando o banco. */
  onBlocked?: () => void;
}

export class BoardStore {
  private db: Promise<IDBDatabase> | null = null;
  private listeners = new Set<(change: StoreChange) => void>();
  private factory: IDBFactory;
  private channel: Channel | null;
  private now: () => number;
  private onBlocked: () => void;

  constructor(options: StoreOptions = {}) {
    this.factory = options.factory ?? indexedDB;
    this.now = options.now ?? Date.now;
    this.onBlocked = options.onBlocked ?? (() => {});
    this.channel =
      options.channel !== undefined
        ? options.channel
        : typeof BroadcastChannel === 'undefined'
          ? null
          : (new BroadcastChannel('draw4fun-quadros') as Channel);
    if (this.channel) this.channel.onmessage = (e) => this.tell(e.data as StoreChange);
  }

  /** Avisa de mudanças feitas em outra aba, pelo Drive ou na lista. */
  subscribe(listener: (change: StoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.listeners.clear();
    this.channel?.close();
    void this.db?.then((db) => db.close()).catch(() => {});
  }

  // --- Leitura -------------------------------------------------------------

  async workspaces(): Promise<Workspace[]> {
    const all = await this.read<Workspace[]>((tx) => request(tx.objectStore(WORKSPACES).getAll()));
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Todos, inclusive os da lixeira, do mexido mais recentemente para o mais antigo. */
  async boards(): Promise<BoardMeta[]> {
    const all = await this.read<BoardMeta[]>((tx) => request(tx.objectStore(BOARDS).getAll()));
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Conteúdo e a revisão a que ele corresponde. `json` vazio é um quadro novo. */
  async content(id: string): Promise<{ json: string; rev: number } | null> {
    return this.read(async (tx) => {
      const meta = await this.board(tx, id);
      if (!meta) return null;
      return { json: ((await request(tx.objectStore(CONTENT).get(id))) as string | undefined) ?? '', rev: meta.rev };
    });
  }

  /** Há mudança que ainda não foi para o Drive. */
  async hasUnsent(): Promise<boolean> {
    return (await this.boards()).some(hasUnsent);
  }

  // --- Conteúdo --------------------------------------------------------------

  /** Grava o que está na tela, junto com o que outra aba ou o Drive tenha posto no meio tempo. */
  async save(id: string, json: string): Promise<void> {
    const changed = await this.write(async (tx) => {
      const meta = await this.board(tx, id);
      if (!meta) throw new Error('quadro não encontrado');
      const contents = tx.objectStore(CONTENT);
      const stored = (await request(contents.get(id))) as string | undefined;
      if (stored === json) return false;
      const merged = stored ? mergeJson(json, stored) : json;
      if (merged === stored) return false;
      contents.put(merged, id);
      tx.objectStore(BOARDS).put({ ...meta, rev: meta.rev + 1, updatedAt: this.now() });
      return true;
    });
    // Esta aba já tem o conteúdo na tela: só as outras precisam reler.
    if (changed) this.announce({ contentId: id }, {});
  }

  /** Junta uma cópia baixada do Drive. Lança erro, sem gravar nada, se ela for ilegível. */
  async applyRemote(id: string, remote: string, hash: string, modified: number): Promise<void> {
    const changed = await this.write(async (tx) => {
      const meta = await this.board(tx, id);
      if (!meta) return false;
      const contents = tx.objectStore(CONTENT);
      const local = (await request(contents.get(id))) as string | undefined;
      const theirs = normalize(remote);
      const merged = local ? mergeJson(local, theirs) : theirs;
      const news = !local || !sameContent(merged, local);
      const rev = news ? meta.rev + 1 : meta.rev;
      if (news) contents.put(merged, id);
      tx.objectStore(BOARDS).put({
        ...meta,
        remoteHash: hash,
        rev,
        sentRev: sameContent(merged, theirs) ? rev : -1,
        updatedAt: news ? Math.max(meta.updatedAt, modified) : meta.updatedAt,
      });
      return news;
    });
    if (changed) this.announce({ contentId: id });
  }

  /** O Drive recebeu a revisão `rev`. Se o quadro mudou durante o envio, continua pendente. */
  async markSent(id: string, rev: number, fileId: string, hash: string): Promise<void> {
    await this.patchBoard(id, { sentRev: rev, fileId, remoteHash: hash });
  }

  /** Guarda à parte um conteúdo que não deu para abrir. */
  async keepCopy(json: string): Promise<void> {
    await this.write(async (tx) => void tx.objectStore(DRAWINGS).put(json, `ilegivel-${this.now()}`));
  }

  // --- Lista -------------------------------------------------------------------

  async createWorkspace(name: string): Promise<Workspace> {
    const ws = this.newWorkspace(crypto.randomUUID(), name);
    await this.putWorkspace(ws);
    return ws;
  }

  async putWorkspace(ws: Workspace): Promise<void> {
    await this.write(async (tx) => void tx.objectStore(WORKSPACES).put(ws));
    this.announce({});
  }

  async createBoard(workspaceId: string, name: string, json = ''): Promise<BoardMeta> {
    const meta = this.newBoard(crypto.randomUUID(), workspaceId, name);
    // Com conteúdo já nasce com algo a enviar.
    if (json !== '') meta.rev = 1;
    await this.write(async (tx) => {
      tx.objectStore(BOARDS).put(meta);
      tx.objectStore(CONTENT).put(json, meta.id);
    });
    this.announce({});
    return meta;
  }

  /** Quadro que existe no Drive e ainda não aqui; o conteúdo vem depois. */
  async addRemoteBoard(meta: BoardMeta): Promise<void> {
    await this.write(async (tx) => void tx.objectStore(BOARDS).put(meta));
    this.announce({});
  }

  async duplicateBoard(id: string): Promise<BoardMeta> {
    const [meta, content] = [(await this.boards()).find((b) => b.id === id), await this.content(id)];
    if (!meta || !content) throw new Error('quadro não encontrado');
    return this.createBoard(meta.workspaceId, `${meta.name} (cópia)`, content.json);
  }

  renameBoard = (id: string, name: string) => this.patchBoard(id, { name, metaDirty: true });
  moveBoard = (id: string, workspaceId: string) => this.patchBoard(id, { workspaceId, metaDirty: true });
  trashBoard = (id: string) => this.patchBoard(id, { deletedAt: this.now(), metaDirty: true });
  renameWorkspace = (id: string, name: string) => this.patchWorkspace(id, { name, metaDirty: true });

  /** Tira da lixeira. Se o espaço dele não existe mais, volta para o "Pessoal". */
  async restoreBoard(id: string): Promise<void> {
    const alive = new Set((await this.workspaces()).filter((w) => w.deletedAt === null).map((w) => w.id));
    await this.patchBoard(id, (b) => ({
      deletedAt: null,
      metaDirty: true,
      workspaceId: alive.has(b.workspaceId) ? b.workspaceId : DEFAULT_WORKSPACE,
    }));
  }

  /** Só apaga espaço vazio, e nunca o "Pessoal". Devolve `false` se não pôde. */
  async deleteWorkspace(id: string): Promise<boolean> {
    if (id === DEFAULT_WORKSPACE) return false;
    if ((await this.boards()).some((b) => b.workspaceId === id && b.deletedAt === null)) return false;
    await this.patchWorkspace(id, { deletedAt: this.now(), metaDirty: true });
    return true;
  }

  async patchBoard(id: string, patch: Partial<BoardMeta> | ((b: BoardMeta) => Partial<BoardMeta>)): Promise<void> {
    await this.write(async (tx) => {
      const meta = await this.board(tx, id);
      if (meta) tx.objectStore(BOARDS).put({ ...meta, ...(typeof patch === 'function' ? patch(meta) : patch) });
    });
    this.announce({});
  }

  async patchWorkspace(id: string, patch: Partial<Workspace> | ((w: Workspace) => Partial<Workspace>)): Promise<void> {
    await this.write(async (tx) => {
      const store = tx.objectStore(WORKSPACES);
      const ws = (await request(store.get(id))) as Workspace | undefined;
      if (ws) store.put({ ...ws, ...(typeof patch === 'function' ? patch(ws) : patch) });
    });
    this.announce({});
  }

  /** Apaga de vez deste navegador. */
  async removeBoard(id: string): Promise<void> {
    await this.write(async (tx) => {
      tx.objectStore(BOARDS).delete(id);
      tx.objectStore(CONTENT).delete(id);
    });
    this.announce({});
  }

  async removeWorkspace(id: string): Promise<void> {
    await this.write(async (tx) => void tx.objectStore(WORKSPACES).delete(id));
    this.announce({});
  }

  /** Apaga de vez o que passou de 30 dias na lixeira. Espera o Drive saber da exclusão. */
  async purgeTrash(): Promise<void> {
    for (const b of await this.boards()) {
      const waiting = b.metaDirty && b.fileId !== null;
      if (b.deletedAt !== null && !waiting && this.now() - b.deletedAt > TRASH_MS) await this.removeBoard(b.id);
    }
  }

  /** Esquece o Drive (ao sair da conta). Os quadros ficam; a próxima conta recebe tudo. */
  async unlink(): Promise<void> {
    await this.write(async (tx) => {
      for (const b of (await request(tx.objectStore(BOARDS).getAll())) as BoardMeta[]) {
        tx.objectStore(BOARDS).put({ ...b, fileId: null, remoteHash: null, sentRev: -1 });
      }
      for (const w of (await request(tx.objectStore(WORKSPACES).getAll())) as Workspace[]) {
        tx.objectStore(WORKSPACES).put({ ...w, folderId: null });
      }
    });
    this.announce({});
  }

  // --- Por dentro ----------------------------------------------------------------

  private board(tx: IDBTransaction, id: string): Promise<BoardMeta | undefined> {
    return request(tx.objectStore(BOARDS).get(id)) as Promise<BoardMeta | undefined>;
  }

  private newWorkspace(id: string, name: string): Workspace {
    return { id, name, createdAt: this.now(), deletedAt: null, folderId: null, metaDirty: false };
  }

  private newBoard(id: string, workspaceId: string, name: string): BoardMeta {
    return { id, name, workspaceId, updatedAt: this.now(), deletedAt: null, fileId: null, remoteHash: null, rev: 0, sentRev: 0, metaDirty: false };
  }

  private async read<T>(run: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    return transact(await this.open(), 'readonly', run);
  }

  private async write<T>(run: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    return transact(await this.open(), 'readwrite', run);
  }

  /** Conta às outras abas e a esta (que pode precisar de menos). */
  private announce(change: StoreChange, here: StoreChange = change): void {
    this.channel?.postMessage(change);
    this.tell(here);
  }

  private tell(change: StoreChange): void {
    for (const l of this.listeners) l(change);
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= this.openAndMigrate();
    return this.db;
  }

  private async openAndMigrate(): Promise<IDBDatabase> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const names = req.result.objectStoreNames;
        if (!names.contains(DRAWINGS)) req.result.createObjectStore(DRAWINGS);
        if (!names.contains(BOARDS)) req.result.createObjectStore(BOARDS, { keyPath: 'id' });
        if (!names.contains(CONTENT)) req.result.createObjectStore(CONTENT);
        if (!names.contains(WORKSPACES)) req.result.createObjectStore(WORKSPACES, { keyPath: 'id' });
      };
      req.onblocked = () => this.onBlocked();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('não abriu o IndexedDB'));
    });
    // Uma versão futura do site em outra aba pode precisar atualizar o banco: não segura.
    db.onversionchange = () => db.close();

    await this.importRabisco(db);
    await transact(db, 'readwrite', async (tx) => {
      const workspaces = tx.objectStore(WORKSPACES);
      if ((await request(workspaces.count())) > 0) return;
      workspaces.put(this.newWorkspace(DEFAULT_WORKSPACE, 'Pessoal'));
      // O desenho único vira o primeiro quadro. O original fica em `drawings`, como cópia.
      const current = (await request(tx.objectStore(DRAWINGS).get('current'))) as unknown;
      const json = typeof current === 'string' ? current : '';
      const meta = this.newBoard(FIRST_BOARD, DEFAULT_WORKSPACE, FIRST_BOARD_NAME);
      tx.objectStore(BOARDS).put({ ...meta, rev: json ? 1 : 0 });
      tx.objectStore(CONTENT).put(json, FIRST_BOARD);
    });
    return db;
  }

  /** Banco do tempo do Rabisco: copia tudo e apaga o antigo. Falhar aqui não impede de abrir. */
  private async importRabisco(db: IDBDatabase): Promise<void> {
    try {
      const empty = await transact(db, 'readonly', async (tx) => {
        const drawings = await request(tx.objectStore(DRAWINGS).count());
        return drawings + (await request(tx.objectStore(WORKSPACES).count())) === 0;
      });
      if (!empty) return;
      const names = (await this.factory.databases?.())?.map((d) => d.name) ?? [];
      if (!names.includes(LEGACY_DB_NAME)) return;
      const legacy = await request(this.factory.open(LEGACY_DB_NAME));
      const [keys, values] = await transact(legacy, 'readonly', async (tx) => {
        const store = tx.objectStore(DRAWINGS);
        return [await request(store.getAllKeys()), (await request(store.getAll())) as unknown[]] as const;
      });
      legacy.close();
      await transact(db, 'readwrite', async (tx) => {
        keys.forEach((k, i) => tx.objectStore(DRAWINGS).put(values[i], k));
      });
      await new Promise<void>((resolve) => {
        const req = this.factory.deleteDatabase(LEGACY_DB_NAME);
        // Bloqueado (outra aba com ele aberto) não é erro: o conteúdo já foi copiado.
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    } catch (e) {
      console.warn('Não deu para trazer o desenho do banco antigo', e);
    }
  }
}
