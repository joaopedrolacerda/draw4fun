// Sincronização dos quadros e espaços com o Google Drive.
//
// O motor só conhece o armazenamento do navegador (`BoardStore`) e o Drive; a tela não entra
// aqui. No Drive, cada espaço é uma pasta dentro de "draw4fun" e cada quadro é um arquivo; o id
// do app vai numa marca do arquivo, então renomear ou mover por lá também funciona.
//
// A cada rodada: lista o que há no Drive, acerta espaços, depois quadros (nome, pasta, lixeira)
// e por fim o conteúdo. Conteúdo que mudou lá é baixado e juntado pelo merge do núcleo; o que
// mudou aqui é enviado. Nome, pasta e lixeira: mudança daqui ainda não enviada vence.
// Como cada aparelho guarda tudo e o merge não perde nada, uma corrida entre dois envios se
// resolve na rodada seguinte de quem perdeu.

import { normalize } from '../boards/content';
import { type BoardMeta, type BoardStore, DEFAULT_WORKSPACE, FIRST_BOARD, type Workspace } from '../boards/store';
import { DriveAuthError, DriveError, type DriveLike, type RemoteItem } from './api';
import { NeedsAuthError } from './auth';

export type SyncStatus = 'syncing' | 'synced' | 'offline' | 'needs-auth' | 'error';

export interface SyncDeps {
  drive: DriveLike;
  store: BoardStore;
  /** Grava o que ainda está só na tela, antes de cada rodada. */
  flush(): Promise<void>;
  /** Uma aba por vez: duas criando o mesmo arquivo dariam cópias repetidas. */
  lock?: (run: () => Promise<void>) => Promise<void>;
  onStatus(status: SyncStatus, detail?: string): void;
  now?: () => number;
}

/** Trava entre as abas deste navegador. */
export function tabLock(run: () => Promise<void>): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.locks) return run();
  return navigator.locks.request('draw4fun-drive', run) as Promise<void>;
}

/** Passageiro ou de login: não adianta tentar os outros quadros agora. */
const stopsRound = (e: unknown) => e instanceof NeedsAuthError || e instanceof DriveAuthError || e instanceof TypeError;

/** O item de cada id: os fora da lixeira primeiro, depois o mais antigo (igual em todo aparelho). */
function claim(items: RemoteItem[], keyOf = (i: RemoteItem) => i.appId ?? i.id): Map<string, RemoteItem> {
  const byId = new Map<string, RemoteItem>();
  const order = [...items].sort(
    (a, b) => Number(a.trashed) - Number(b.trashed) || a.created - b.created || (a.id < b.id ? -1 : 1),
  );
  for (const item of order) {
    const id = keyOf(item);
    if (!byId.has(id)) byId.set(id, item);
    // Repetido fora da lixeira aparece como outro item, em vez de ficar escondido.
    else if (!item.trashed) byId.set(item.id, item);
  }
  return byId;
}

export class SyncEngine {
  private running: Promise<void> | null = null;
  private again = false;
  private root: string | null = null;
  private now: () => number;

  constructor(private deps: SyncDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Pasta principal no Drive, depois da primeira rodada. */
  get folderId(): string | null {
    return this.root;
  }

  /** Espera a rodada em andamento, se houver. */
  async idle(): Promise<void> {
    await this.running;
  }

  /**
   * Roda uma sincronização. Se já houver uma rodando, marca para rodar mais uma em seguida
   * (com o que mudou no meio) e devolve a mesma promessa.
   */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const lock = this.deps.lock ?? ((run) => run());
    this.running = (async () => {
      do {
        this.again = false;
        await lock(() => this.round());
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async round(): Promise<void> {
    const { drive, store, onStatus } = this.deps;
    onStatus('syncing');
    try {
      await this.deps.flush();
      await store.purgeTrash();
      this.root = (await drive.findFolder()) ?? (await drive.createFolder());
      const items = await drive.list();
      await this.syncWorkspaces(this.root, items.filter((i) => i.kind === 'workspace'));
      const problems = await this.syncBoards(items.filter((i) => i.kind === 'board'));
      if (problems.length > 0) onStatus('error', problems.join(' '));
      else onStatus((await store.hasUnsent()) ? 'syncing' : 'synced');
    } catch (e) {
      this.report(e);
    }
  }

  // --- Espaços ---------------------------------------------------------------

  private async syncWorkspaces(root: string, items: RemoteItem[]): Promise<void> {
    const { drive, store } = this.deps;
    const remote = claim(items);
    const local = new Map((await store.workspaces()).map((w) => [w.id, w]));

    for (const [id, item] of remote) {
      const ws = local.get(id);
      if (!ws) {
        if (item.trashed) continue;
        await store.putWorkspace({ id, name: item.name, createdAt: item.created, deletedAt: null, folderId: item.id, metaDirty: false });
      } else if (id === DEFAULT_WORKSPACE && item.trashed) {
        // O "Pessoal" sempre existe: cria outra pasta logo abaixo.
        remote.delete(id);
      } else if (ws.metaDirty) {
        await drive.change(item.id, { kind: 'workspace', appId: id, name: ws.name, trashed: ws.deletedAt !== null });
        await store.patchWorkspace(id, (now) => ({ folderId: item.id, metaDirty: !sameWorkspace(now, ws) }));
      } else {
        const deletedAt = item.trashed ? (ws.deletedAt ?? this.now()) : null;
        if (ws.name !== item.name || ws.folderId !== item.id || ws.deletedAt !== deletedAt) {
          await store.patchWorkspace(id, (now) => (now.metaDirty ? { folderId: item.id } : { name: item.name, folderId: item.id, deletedAt }));
        }
      }
    }

    for (const ws of await store.workspaces()) {
      if (remote.has(ws.id)) continue;
      if (ws.deletedAt !== null) {
        await store.removeWorkspace(ws.id);
        continue;
      }
      // Fora da lista, mas ainda lá: a lista do Drive pode atrasar um pouco.
      const seen = ws.folderId ? await drive.inspect(ws.folderId) : null;
      if (seen && !seen.trashed) continue;
      const folderId = await drive.createWorkspace(root, ws.name, ws.id);
      await store.patchWorkspace(ws.id, (now) => ({ folderId, metaDirty: !sameWorkspace(now, ws) }));
    }
  }

  // --- Quadros -----------------------------------------------------------------

  /** Devolve o que deu errado em quadros específicos, sem parar os outros. */
  private async syncBoards(items: RemoteItem[]): Promise<string[]> {
    const { drive, store } = this.deps;
    const first = oldBoard(items);
    const remote = claim(items, (i) => (i === first ? FIRST_BOARD : (i.appId ?? i.id)));
    const local = new Map((await store.boards()).map((b) => [b.id, b]));
    const byFolder = new Map((await store.workspaces()).flatMap((w) => (w.folderId ? [[w.folderId, w.id] as const] : [])));
    const problems: string[] = [];

    const attempt = async (name: string, run: () => Promise<void>) => {
      try {
        await run();
      } catch (e) {
        if (stopsRound(e)) throw e;
        console.error(e);
        problems.push(
          e instanceof UnreadableRemoteError
            ? `O quadro "${name}" no Drive não pôde ser lido. Nada foi sobrescrito.`
            : `"${name}": ${e instanceof Error ? e.message : 'erro ao sincronizar.'}`,
        );
      }
    };

    // Nome, espaço e lixeira.
    for (const [id, item] of remote) {
      const board = local.get(id);
      const workspaceId = (item.parent && byFolder.get(item.parent)) || null;
      if (!board) {
        if (item.trashed) continue;
        await store.addRemoteBoard({
          id,
          name: item.name,
          workspaceId: workspaceId ?? DEFAULT_WORKSPACE,
          updatedAt: item.modified,
          deletedAt: null,
          fileId: item.id,
          remoteHash: null,
          rev: 0,
          sentRev: 0,
          // Arquivo de antes dos espaços: recebe a marca e vai para a pasta.
          metaDirty: item.appId === null,
        });
      } else {
        // Apagado lá com desenho novo daqui ainda não enviado: o quadro volta.
        const rescue = item.trashed && board.deletedAt === null && board.rev !== board.sentRev;
        await store.patchBoard(id, (now) => {
          if (now.metaDirty || rescue) return { fileId: item.id, metaDirty: true };
          return {
            fileId: item.id,
            name: item.name,
            workspaceId: workspaceId ?? now.workspaceId,
            deletedAt: item.trashed ? (now.deletedAt ?? this.now()) : null,
            metaDirty: item.appId === null && !item.trashed,
          };
        });
      }
    }
    for (const board of await store.boards()) {
      const item = remote.get(board.id);
      if (item && board.metaDirty) await attempt(board.name, () => this.pushMeta(board, item));
      if (!item && board.fileId && !(await drive.inspect(board.fileId))) {
        // Apagado de vez no Drive: some daqui se já estava na lixeira; senão, é enviado de novo.
        if (board.deletedAt !== null) await store.removeBoard(board.id);
        else await store.patchBoard(board.id, { fileId: null, remoteHash: null, sentRev: -1 });
      }
    }

    // Conteúdo.
    for (const board of await store.boards()) {
      if (board.deletedAt === null) await attempt(board.name, () => this.syncContent(board, remote.get(board.id)));
    }
    return problems;
  }

  private async folderOf(board: BoardMeta): Promise<string> {
    const all = await this.deps.store.workspaces();
    const ws = all.find((w) => w.id === board.workspaceId && w.deletedAt === null) ?? all.find((w) => w.id === DEFAULT_WORKSPACE);
    if (!ws?.folderId) throw new Error('A pasta do espaço ainda não existe no Drive.');
    return ws.folderId;
  }

  private async pushMeta(board: BoardMeta, item: RemoteItem): Promise<void> {
    const { drive, store } = this.deps;
    const trashed = board.deletedAt !== null;
    try {
      await drive.change(item.id, {
        kind: 'board',
        appId: board.id,
        name: board.name,
        trashed,
        ...(trashed ? {} : { parent: await this.folderOf(board), currentParent: item.parent }),
      });
    } catch (e) {
      // Não deu para tirar da lixeira (a pasta inteira foi apagada, por exemplo): envia de novo.
      if (trashed || !item.trashed || !(e instanceof DriveError) || e instanceof DriveAuthError) throw e;
      await store.patchBoard(board.id, { fileId: null, remoteHash: null, sentRev: -1, metaDirty: false });
      return;
    }
    await store.patchBoard(board.id, (now) => ({
      metaDirty: now.name !== board.name || now.workspaceId !== board.workspaceId || now.deletedAt !== board.deletedAt,
    }));
  }

  private async syncContent(board: BoardMeta, item: RemoteItem | undefined): Promise<void> {
    const { drive, store } = this.deps;
    if (item && item.id === board.fileId && item.hash !== board.remoteHash) {
      await this.pull(board.id, item.id, item.hash, item.modified);
    }

    const meta = (await store.boards()).find((b) => b.id === board.id);
    if (!meta || meta.deletedAt !== null || (meta.fileId && meta.rev === meta.sentRev)) return;
    if (meta.fileId) {
      // Outro aparelho pode ter enviado desde a lista: junta antes de enviar por cima.
      const current = await drive.inspect(meta.fileId);
      if (!current || current.trashed) return; // a próxima rodada resolve
      if (current.hash !== meta.remoteHash) await this.pull(meta.id, meta.fileId, current.hash, this.now());
    }
    const content = await store.content(board.id);
    if (!content) return;
    const json = content.json === '' ? normalize('') : content.json;
    const file = meta.fileId
      ? await drive.updateContent(meta.fileId, json)
      : await drive.createBoard(await this.folderOf(meta), meta.name, meta.id, json);
    await store.markSent(meta.id, content.rev, file.id, file.hash);
  }

  /** Baixa e junta ao que está aqui. */
  private async pull(id: string, fileId: string, hash: string, modified: number): Promise<void> {
    const json = await this.deps.drive.download(fileId);
    try {
      normalize(json);
    } catch (e) {
      // Pode ser de uma versão mais nova do app: não envia nada por cima.
      throw new UnreadableRemoteError(e);
    }
    await this.deps.store.applyRemote(id, json, hash, modified);
  }

  private report(e: unknown): void {
    if (e instanceof NeedsAuthError || e instanceof DriveAuthError) {
      this.deps.onStatus('needs-auth');
    } else if (e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      // `fetch` lança TypeError quando não há rede.
      this.deps.onStatus('offline');
    } else {
      console.error(e);
      this.deps.onStatus('error', e instanceof Error ? e.message : 'Erro ao sincronizar.');
    }
  }
}

const sameWorkspace = (a: Workspace, b: Workspace) => a.name === b.name && a.deletedAt === b.deletedAt;

/**
 * Arquivos de antes de haver vários quadros não têm id. O mexido por último é o "Meu quadro" que
 * todo aparelho já tinha; outros, se houver, viram quadros à parte.
 */
function oldBoard(items: RemoteItem[]): RemoteItem | undefined {
  if (items.some((i) => i.appId === FIRST_BOARD)) return undefined;
  return items.filter((i) => i.appId === null && !i.trashed).sort((a, b) => b.modified - a.modified)[0];
}

class UnreadableRemoteError extends Error {
  constructor(cause: unknown) {
    super('arquivo remoto ilegível', { cause });
    this.name = 'UnreadableRemoteError';
  }
}
