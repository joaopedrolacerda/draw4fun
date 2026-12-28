// Junta login e motor de sincronização, e decide quando sincronizar: segundos depois de cada
// mudança, a cada meio minuto, e quando a aba volta ao foco ou a internet volta (a interface
// chama `syncNow` nesses casos). O acesso se renova sozinho; só pede para entrar de novo se o
// Google tiver cancelado.

import type { BoardStore } from '../boards/store';
import type { DriveLike } from './api';
import { SyncEngine, type SyncStatus, tabLock } from './sync';

/** Estado mostrado na interface. */
export type DriveUiState = 'off' | 'connecting' | SyncStatus;

export interface AuthLike {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
}

/** Lembra entre sessões que este navegador está conectado. */
export interface Flag {
  get(): boolean;
  set(value: boolean): void;
}

export interface DriveControllerDeps {
  auth: AuthLike;
  drive: DriveLike;
  store: BoardStore;
  flush(): Promise<void>;
  connectedFlag: Flag;
  onState(state: DriveUiState, detail?: string): void;
}

export class DriveController {
  private engine: SyncEngine;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  /** O Google cancelou o acesso: para de tentar sozinho até alguém entrar de novo. */
  private needsAuth = false;

  constructor(
    private deps: DriveControllerDeps,
    private options = { debounceMs: 2000, pollMs: 30_000 },
  ) {
    this.engine = new SyncEngine({
      drive: deps.drive,
      store: deps.store,
      flush: deps.flush,
      lock: tabLock,
      onStatus: (status, detail) => {
        this.needsAuth = status === 'needs-auth';
        if (deps.connectedFlag.get()) deps.onState(status, detail);
      },
    });
  }

  /** Link da pasta no Drive, depois da primeira sincronização. */
  get folderUrl(): string | null {
    const id = this.engine.folderId;
    return id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : null;
  }

  /** Ao abrir a página. `justConnected`: acabou de voltar do login. */
  async start(justConnected = false): Promise<void> {
    if (justConnected) this.deps.connectedFlag.set(true);
    if (!this.deps.connectedFlag.get()) {
      this.deps.onState('off');
      return;
    }
    this.poll ??= setInterval(() => {
      if (!this.needsAuth) void this.syncNow();
    }, this.options.pollMs);
    await this.engine.sync();
  }

  /** Entra com Google: a página vai para lá e, na volta, `start` continua. */
  async connect(): Promise<void> {
    this.deps.onState('connecting');
    await this.deps.auth.connect();
  }

  /** Houve mudança: envia daqui a pouco, juntando as que vierem em seguida. */
  localChange(): void {
    if (!this.deps.connectedFlag.get() || this.needsAuth) return;
    if (this.debounce !== null) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.syncNow();
    }, this.options.debounceMs);
  }

  /** A página está saindo de vista: adianta o envio que esperava. */
  hurry(): void {
    if (this.debounce === null) return;
    clearTimeout(this.debounce);
    this.debounce = null;
    void this.syncNow();
  }

  async syncNow(): Promise<void> {
    if (this.deps.connectedFlag.get()) await this.engine.sync();
  }

  /** Sai da conta: cancela o acesso e esquece os arquivos. Os quadros ficam neste navegador. */
  async disconnect(): Promise<void> {
    this.stopTimers();
    try {
      await this.deps.auth.disconnect();
    } catch {
      this.deps.onState('error', 'Não foi possível sair agora. Verifique a internet e tente de novo.');
      void this.start();
      return;
    }
    this.deps.connectedFlag.set(false);
    await this.engine.idle();
    await this.deps.store.unlink();
    this.deps.onState('off');
  }

  dispose(): void {
    this.stopTimers();
  }

  private stopTimers(): void {
    if (this.debounce !== null) clearTimeout(this.debounce);
    if (this.poll !== null) clearInterval(this.poll);
    this.debounce = null;
    this.poll = null;
  }
}

/** Marca "está conectado" no `localStorage`. */
export function localFlag(key = 'draw4fun:drive-conectado'): Flag {
  return {
    get() {
      try {
        return globalThis.localStorage?.getItem(key) === '1';
      } catch {
        return false;
      }
    },
    set(value) {
      try {
        if (value) globalThis.localStorage?.setItem(key, '1');
        else globalThis.localStorage?.removeItem(key);
      } catch {
        // Sem armazenamento: só não lembra entre sessões.
      }
    },
  };
}
