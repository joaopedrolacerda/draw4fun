import { Scope, TextFileView, type TFile, type WorkspaceLeaf } from 'obsidian';
import { mount, unmount } from 'svelte';
import App from '../../web/src/App.svelte';
import themeCss from '../../web/src/theme.css?inline';
import { BoardFile } from './boardFile';
import { loadEmbeddedCore } from './core';

export const VIEW_TYPE = 'draw4fun';

/** Aba com um quadro. O Obsidian lê e grava o arquivo; aqui fica só a ligação com o App. */
export class BoardView extends TextFileView {
  private board: ReturnType<typeof mountApp> | null = null;
  private readonly content = new BoardFile();

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    // Escopo da aba: o quadro vê a tecla antes dos atalhos do Obsidian, e devolve as que não usa.
    this.scope = new Scope(this.app.scope);
    this.scope.register(null, null, (e) => {
      this.board?.handleKey(e);
      return e.defaultPrevented ? false : undefined;
    });
  }

  override getViewType(): string {
    return VIEW_TYPE;
  }

  override getIcon(): string {
    return 'pencil';
  }

  override async onOpen(): Promise<void> {
    await super.onOpen();
    // Levada para outra janela: monta de novo, porque os eventos estavam ligados à anterior.
    this.register(
      this.contentEl.onWindowMigrated(() => {
        if (!this.board) return;
        this.closeBoard();
        this.openBoard();
      }),
    );
  }

  override getViewData(): string {
    return this.content.contents(() => this.board?.snapshot() ?? null);
  }

  override setViewData(data: string, clear: boolean): void {
    if (clear) {
      this.clear();
      this.content.load(data);
      this.openBoard();
      return;
    }
    const change = this.content.receive(data);
    if (change === 'ignore') return;
    if (!this.board) {
      this.openBoard();
      return;
    }
    try {
      this.board.applyExternal(data, change);
    } catch (err) {
      // Com desenho não gravado na tela, ele vale mais que um arquivo ilegível.
      if (change === 'replace') this.showUnreadable(err);
      else console.error('draw4fun: o arquivo mudou por fora e não pôde ser lido', err);
    }
  }

  override clear(): void {
    this.closeBoard();
  }

  override async onUnloadFile(file: TFile): Promise<void> {
    this.board?.commit();
    await super.onUnloadFile(file);
  }

  /** Antes de o Obsidian fechar: grava sem esperar o atraso normal. */
  async saveNow(): Promise<void> {
    this.board?.commit();
    if (this.file) await this.save();
  }

  private openBoard(): void {
    this.contentEl.empty();
    this.board = mountApp(this.contentEl.createDiv({ cls: 'draw4fun-board' }), {
      load: () => this.content.contents(() => null),
      onChange: () => {
        this.content.markChanged();
        this.requestSave();
      },
      onUnreadable: (err) => this.showUnreadable(err),
      accepts: (e) => this.accepts(e),
    });
    if (this.isActive()) this.board.focus();
  }

  private closeBoard(): void {
    const board = this.board;
    if (!board) return;
    // Guarda o que estiver pendente antes de o quadro sair da memória.
    board.commit();
    this.content.contents(() => board.snapshot());
    this.board = null;
    void unmount(board);
    this.contentEl.empty();
  }

  private showUnreadable(err: unknown): void {
    console.error('draw4fun: arquivo ilegível', err);
    this.content.markUnreadable();
    const board = this.board;
    this.board = null;
    if (board) void unmount(board);
    this.contentEl.empty();
    this.contentEl.createEl('p', {
      cls: 'draw4fun-error',
      text: 'Este quadro não pôde ser aberto. O arquivo não foi alterado.',
    });
  }

  private isActive(): boolean {
    return this.app.workspace.getActiveViewOfType(BoardView) === this;
  }

  /** Só com a aba ativa, e com o foco no quadro ou em lugar nenhum (não numa busca, por exemplo). */
  private accepts(e: Event): boolean {
    if (!this.isActive()) return false;
    const target = e.composedPath()[0];
    const doc = this.contentEl.ownerDocument;
    return target === doc.body || target === doc || e.composedPath().includes(this.contentEl);
  }
}

/** Shadow DOM: o CSS do Obsidian (e dos temas) não entra no quadro, nem o do quadro sai. */
function mountApp(container: HTMLElement, host: NonNullable<Parameters<typeof App>[1]['host']>) {
  const shadow = container.attachShadow({ mode: 'open' });
  const style = container.ownerDocument.createElement('style');
  style.textContent = themeCss;
  const target = container.ownerDocument.createElement('div');
  target.style.height = '100%';
  shadow.append(style, target);
  void loadEmbeddedCore();
  return mount(App, { target, props: { host } });
}
