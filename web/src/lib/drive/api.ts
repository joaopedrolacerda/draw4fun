// Cliente mínimo da API REST do Google Drive (v3), só com o que a sincronização usa.
// O token vem de fora (`getToken`), e o `fetch` pode ser trocado nos testes.

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export const FOLDER_NAME = 'draw4fun';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** Marca nos nossos arquivos e pastas, para achar sem depender do nome. */
const KIND_KEY = 'draw4fun';
/** Id do quadro ou do espaço, o mesmo em todos os aparelhos. */
const ID_KEY = 'draw4funId';
/** Chave do link só para ver; sem ela, o arquivo não está compartilhado. A mesma de `server/share.ts`. */
const SHARE_KEY = 'draw4funLink';

// Nomes de quando o app se chamava Rabisco. Quadros e pastas com eles continuam sendo
// achados e são renomeados na primeira sincronização (mesmo arquivo, mesmo conteúdo).
export const LEGACY_FOLDER_NAME = 'Rabisco';
const LEGACY_BOARD_KEY = 'rabisco';

export const BOARD_EXTENSION = '.draw4fun';

export type ItemKind = 'board' | 'workspace';

/** Quadro (arquivo) ou espaço (pasta) no Drive. */
export interface RemoteItem {
  id: string;
  kind: ItemKind;
  /** Id no app; `null` em arquivos de antes de haver vários quadros. */
  appId: string | null;
  /** Nome sem a extensão. */
  name: string;
  parent: string | null;
  trashed: boolean;
  /** Hash do conteúdo (vazio em pastas): muda só quando o desenho muda. */
  hash: string;
  modified: number;
  created: number;
}

export interface SentFile {
  id: string;
  hash: string;
}

export interface ItemChange {
  kind: ItemKind;
  appId: string;
  name: string;
  trashed: boolean;
  /** Pasta onde deve ficar, e onde está agora. */
  parent?: string;
  currentParent?: string | null;
}

/** O que a sincronização precisa do Drive. A implementação falsa dos testes segue isto. */
export interface DriveLike {
  /** Pasta principal do app. */
  findFolder(): Promise<string | null>;
  createFolder(): Promise<string>;
  /** Todos os quadros e espaços do app, inclusive os da lixeira. */
  list(): Promise<RemoteItem[]>;
  /** Estado atual de um item; `null` se foi apagado de vez. */
  inspect(id: string): Promise<{ hash: string; trashed: boolean } | null>;
  download(fileId: string): Promise<string>;
  createWorkspace(root: string, name: string, appId: string): Promise<string>;
  createBoard(folderId: string, name: string, appId: string, json: string): Promise<SentFile>;
  updateContent(fileId: string, json: string): Promise<SentFile>;
  /** Muda nome, pasta, marca ou lixeira. */
  change(id: string, change: ItemChange): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

/** Token recusado ou vencido: é preciso entrar de novo. */
export class DriveAuthError extends DriveError {
  constructor(message = 'Acesso ao Drive expirou.') {
    super(message, 401);
    this.name = 'DriveAuthError';
  }
}

type Fetch = typeof fetch;

export class DriveApi implements DriveLike {
  constructor(
    /** `renew`: o Drive recusou o token atual, busque outro. */
    private getToken: (renew?: boolean) => Promise<string>,
    private fetchFn: Fetch = (...args) => fetch(...args),
  ) {}

  /** Acha a pasta pelo nome; se só existir a do tempo do Rabisco, renomeia e usa ela. */
  async findFolder(): Promise<string | null> {
    const q = `mimeType='${FOLDER_MIME}' and (name='${FOLDER_NAME}' or name='${LEGACY_FOLDER_NAME}') and trashed=false`;
    const res = await this.json<{ files: { id: string; name: string }[] }>(
      `${API}/files?${params({ q, fields: 'files(id,name)', spaces: 'drive' })}`,
    );
    const current = res.files.find((f) => f.name === FOLDER_NAME);
    if (current) return current.id;
    const legacy = res.files[0];
    if (!legacy) return null;
    await this.rename(legacy.id, { name: FOLDER_NAME });
    return legacy.id;
  }

  async createFolder(): Promise<string> {
    const res = await this.json<{ id: string }>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
    });
    return res.id;
  }

  async list(): Promise<RemoteItem[]> {
    const has = (key: string, value: string) => `appProperties has { key='${key}' and value='${value}' }`;
    const q = [has(KIND_KEY, 'board'), has(KIND_KEY, 'workspace'), has(LEGACY_BOARD_KEY, 'board')].join(' or ');
    const items: RemoteItem[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.json<{ files: RawFile[]; nextPageToken?: string }>(
        `${API}/files?${params({
          q,
          pageSize: '1000',
          fields: 'nextPageToken,files(id,name,parents,trashed,md5Checksum,modifiedTime,createdTime,appProperties)',
          spaces: 'drive',
          ...(pageToken ? { pageToken } : {}),
        })}`,
      );
      items.push(...page.files.map(toItem));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return items;
  }

  async inspect(id: string): Promise<{ hash: string; trashed: boolean } | null> {
    try {
      const f = await this.json<RawFile>(`${API}/files/${encodeURIComponent(id)}?fields=id,trashed,md5Checksum`);
      return { hash: f.md5Checksum ?? '', trashed: f.trashed ?? false };
    } catch (e) {
      if (e instanceof DriveError && e.status === 404) return null;
      throw e;
    }
  }

  async download(fileId: string): Promise<string> {
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
    return res.text();
  }

  async createWorkspace(root: string, name: string, appId: string): Promise<string> {
    const res = await this.json<{ id: string }>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [root], appProperties: { [KIND_KEY]: 'workspace', [ID_KEY]: appId } }),
    });
    return res.id;
  }

  async createBoard(folderId: string, name: string, appId: string, json: string): Promise<SentFile> {
    const boundary = `draw4fun-${Math.random().toString(36).slice(2)}`;
    const metadata = {
      name: name + BOARD_EXTENSION,
      mimeType: 'application/json',
      parents: [folderId],
      appProperties: { [KIND_KEY]: 'board', [ID_KEY]: appId },
    };
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;
    return sent(
      await this.json<RawFile>(`${UPLOAD}/files?uploadType=multipart&fields=id,md5Checksum`, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      }),
    );
  }

  async updateContent(fileId: string, json: string): Promise<SentFile> {
    return sent(
      await this.json<RawFile>(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,md5Checksum`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: json,
      }),
    );
  }

  async change(id: string, c: ItemChange): Promise<void> {
    const move: Record<string, string> = {};
    if (c.parent && c.parent !== c.currentParent) {
      move.addParents = c.parent;
      if (c.currentParent) move.removeParents = c.currentParent;
    }
    await this.rename(
      id,
      {
        name: c.kind === 'board' ? c.name + BOARD_EXTENSION : c.name,
        trashed: c.trashed,
        // `null` apaga a marca do tempo do Rabisco.
        appProperties: { [KIND_KEY]: c.kind, [ID_KEY]: c.appId, [LEGACY_BOARD_KEY]: null },
      },
      move,
    );
  }

  /** Chave do link só para ver, ou `null` se o quadro não está compartilhado. */
  async shareKey(fileId: string): Promise<string | null> {
    const f = await this.json<RawFile>(`${API}/files/${encodeURIComponent(fileId)}?fields=id,appProperties`);
    return f.appProperties?.[SHARE_KEY] ?? null;
  }

  /** Liga o link com uma chave nova, ou desliga com `null`. Os links com outra chave param de abrir. */
  setShareKey(fileId: string, key: string | null): Promise<void> {
    return this.rename(fileId, { appProperties: { [SHARE_KEY]: key } });
  }

  /** Muda só os metadados (nome, marcas, pasta) de um arquivo ou pasta. */
  private async rename(id: string, metadata: Record<string, unknown>, query: Record<string, string> = {}): Promise<void> {
    await this.json<{ id: string }>(`${API}/files/${encodeURIComponent(id)}?${params({ fields: 'id', ...query })}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.request(url, init);
    return (await res.json()) as T;
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const send = (token: string) =>
      this.fetchFn(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
      });
    let res = await send(await this.getToken());
    // Recusado antes da hora: tenta uma vez com um token novo antes de incomodar quem usa.
    if (res.status === 401) res = await send(await this.getToken(true));
    if (res.ok) return res;
    const message = await errorMessage(res);
    if (res.status === 401) throw new DriveAuthError(message);
    throw new DriveError(message, res.status);
  }
}

interface RawFile {
  id: string;
  name?: string;
  parents?: string[];
  trashed?: boolean;
  md5Checksum?: string;
  modifiedTime?: string;
  createdTime?: string;
  appProperties?: Record<string, string>;
}

const sent = (f: RawFile): SentFile => ({ id: f.id, hash: f.md5Checksum ?? '' });

function toItem(f: RawFile): RemoteItem {
  const kind: ItemKind = f.appProperties?.[KIND_KEY] === 'workspace' ? 'workspace' : 'board';
  return {
    id: f.id,
    kind,
    appId: f.appProperties?.[ID_KEY] ?? null,
    name: kind === 'board' ? (f.name ?? '').replace(/\.(draw4fun|rabisco)$/, '') : (f.name ?? ''),
    parent: f.parents?.[0] ?? null,
    trashed: f.trashed ?? false,
    hash: f.md5Checksum ?? '',
    modified: Date.parse(f.modifiedTime ?? '') || 0,
    created: Date.parse(f.createdTime ?? '') || 0,
  };
}

function params(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message ?? `Drive respondeu ${res.status}`;
  } catch {
    return `Drive respondeu ${res.status}`;
  }
}
