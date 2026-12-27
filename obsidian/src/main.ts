import { Notice, Plugin, TFolder, normalizePath } from 'obsidian';
import './styles.css';
import { newBoardPath, EXTENSION } from './newBoardPath';
import { BoardView, VIEW_TYPE } from './view';

export default class Draw4funPlugin extends Plugin {
  override async onload(): Promise<void> {
    this.registerView(VIEW_TYPE, (leaf) => new BoardView(leaf));
    this.registerExtensions([EXTENSION], VIEW_TYPE);

    this.addRibbonIcon('pencil', 'Novo quadro draw4fun', () => void this.createBoard());
    this.addCommand({ id: 'novo-quadro', name: 'Novo quadro', callback: () => void this.createBoard() });
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) =>
          item
            .setTitle('Novo quadro draw4fun')
            .setIcon('pencil')
            .onClick(() => void this.createBoard(file)),
        );
      }),
    );
    this.registerEvent(
      this.app.workspace.on('quit', (tasks) => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          const { view } = leaf;
          if (view instanceof BoardView) tasks.add(() => view.saveNow());
        }
      }),
    );
  }

  /** Cria um quadro vazio e abre numa aba. Sem pasta, usa a que o Obsidian usaria para uma nota. */
  private async createBoard(folder?: TFolder): Promise<void> {
    const { vault, workspace, fileManager } = this.app;
    try {
      const parent = folder ?? fileManager.getNewFileParent(workspace.getActiveFile()?.path ?? '');
      const path = newBoardPath(parent.path, (p) => vault.getAbstractFileByPath(p) !== null);
      const file = await vault.create(normalizePath(path), '');
      await workspace.getLeaf('tab').openFile(file);
    } catch (err) {
      console.error('draw4fun: não criou o quadro', err);
      new Notice('Não foi possível criar o quadro.');
    }
  }
}
