// Gravação automática do quadro aberto e cópia de emergência. Os quadros em si ficam no
// `BoardStore` (`boards/store.ts`).
import { FIRST_BOARD } from './boards/store';

/** Onde o `Autosaver` grava. */
export interface DrawingStore {
  save(json: string): Promise<void>;
}

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

/**
 * Junta várias mudanças seguidas num salvamento só, `delayMs` depois da última.
 * Um traço livre gera dezenas de mudanças por segundo: não dá para salvar a cada uma.
 */
export class Autosaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> = Promise.resolve();
  private inFlight = 0;

  constructor(
    private store: DrawingStore,
    private snapshot: () => string,
    private onStatus: (s: SaveStatus) => void = () => {},
    private delayMs = 500,
  ) {}

  /** Há mudança ainda não gravada (esperando o atraso ou gravando agora). */
  get hasPending(): boolean {
    return this.timer !== null || this.inFlight > 0;
  }

  schedule(): void {
    this.onStatus('pending');
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Salva já o que estiver pendente (por exemplo, ao fechar a aba). */
  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.inFlight += 1;
    this.running = this.running.then(async () => {
      this.onStatus('saving');
      try {
        await this.store.save(this.snapshot());
        this.onStatus(this.timer === null ? 'saved' : 'pending');
      } catch (e) {
        console.error('Falha ao salvar o desenho', e);
        this.onStatus('error');
      } finally {
        this.inFlight -= 1;
      }
    });
    return this.running;
  }
}

const EMERGENCY_KEY = 'draw4fun:nao-salvo';

/**
 * Cópia de emergência de um quadro, síncrona, para quando a aba fecha ou recarrega com mudança
 * pendente. O IndexedDB é assíncrono e o navegador pode cortar a gravação no meio do fechamento;
 * o `localStorage` grava na hora. Na próxima abertura, a cópia é juntada ao quadro.
 */
export class EmergencyBackup {
  constructor(private storage: Storage | null = safeLocalStorage()) {}

  /** Devolve `false` se não coube (o `localStorage` tem poucos MB; imagens grandes podem estourar). */
  write(boardId: string, json: string): boolean {
    try {
      this.storage?.setItem(`${EMERGENCY_KEY}:${boardId}`, json);
      return this.storage !== null;
    } catch {
      return false;
    }
  }

  /** Todas as cópias deixadas. A chave sem quadro é de quando só havia um. */
  readAll(): { boardId: string; json: string }[] {
    const found: { boardId: string; json: string }[] = [];
    try {
      for (let i = 0; i < (this.storage?.length ?? 0); i++) {
        const key = this.storage?.key(i) ?? '';
        if (key !== EMERGENCY_KEY && !key.startsWith(`${EMERGENCY_KEY}:`)) continue;
        const json = this.storage?.getItem(key);
        if (json) found.push({ boardId: key.slice(EMERGENCY_KEY.length + 1) || FIRST_BOARD, json });
      }
    } catch {
      // Sem acesso ao armazenamento: não há cópias.
    }
    return found;
  }

  clear(boardId: string): void {
    try {
      this.storage?.removeItem(`${EMERGENCY_KEY}:${boardId}`);
      if (boardId === FIRST_BOARD) this.storage?.removeItem(EMERGENCY_KEY);
    } catch {
      // Sem acesso ao armazenamento: não há o que limpar.
    }
  }
}

type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Chaves de quando o app se chamava Rabisco e as novas. */
export const LEGACY_LOCAL_KEYS: readonly [string, string][] = [
  ['rabisco:nao-salvo', 'draw4fun:nao-salvo'],
  ['rabisco:drive-estado', 'draw4fun:drive-estado'],
  ['rabisco:drive-conectado', 'draw4fun:drive-conectado'],
];
export const LEGACY_SESSION_KEYS: readonly [string, string][] = [
  ['rabisco:google-token', 'draw4fun:google-token'],
  ['rabisco:google-state', 'draw4fun:google-state'],
];

/**
 * Passa os valores das chaves antigas para as novas (sem sobrescrever uma nova que já
 * exista) e apaga as antigas. Chame antes de qualquer leitura, ao abrir a página.
 */
export function migrateLegacyKeys(storage: KeyValue | null, pairs: readonly [string, string][]): void {
  if (!storage) return;
  for (const [from, to] of pairs) {
    try {
      const value = storage.getItem(from);
      if (value === null) continue;
      if (storage.getItem(to) === null) storage.setItem(to, value);
      storage.removeItem(from);
    } catch {
      // Sem espaço ou sem acesso: fica a chave antiga, nada se perde.
    }
  }
  try {
    storage.removeItem('rabisco:diagrama-rascunho');
  } catch {
    // Nada a limpar.
  }
}

/** Migra as chaves do `localStorage` e do `sessionStorage` desta aba. */
export function migrateLegacyStorage(): void {
  migrateLegacyKeys(safeLocalStorage(), LEGACY_LOCAL_KEYS);
  let session: Storage | null = null;
  try {
    session = globalThis.sessionStorage ?? null;
  } catch {
    session = null;
  }
  migrateLegacyKeys(session, LEGACY_SESSION_KEYS);
}

function safeLocalStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
