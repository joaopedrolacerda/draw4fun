// Quadros no Drive, vistos pelo MCP: acha por nome ou id e grava juntando com o que mudou no meio.
import { type Board, boardFromJson, newBoard } from '../../web/src/lib/core';
import { DEFAULT_WORKSPACE } from '../../web/src/lib/boards/store';
import type { DriveLike, RemoteItem } from '../../web/src/lib/drive/api';

const same = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }) === 0;

export class Boards {
  constructor(private drive: DriveLike) {}

  async list() {
    const items = (await this.drive.list()).filter((i) => !i.trashed);
    const spaces = items.filter((i) => i.kind === 'workspace');
    const nameOf = (parent: string | null) => spaces.find((s) => s.id === parent)?.name ?? 'Pessoal';
    return {
      espacos: spaces.map((s) => s.name),
      quadros: items
        .filter((i) => i.kind === 'board')
        .sort((a, b) => b.modified - a.modified)
        .map((b) => ({ id: b.id, nome: b.name, espaco: nameOf(b.parent), mudou: new Date(b.modified).toISOString() })),
    };
  }

  /** Pelo id ou pelo nome (sem ligar para acento e maiúscula). */
  private async find(which: string): Promise<RemoteItem> {
    const boards = (await this.drive.list()).filter((i) => i.kind === 'board' && !i.trashed);
    const exact = boards.find((b) => b.id === which);
    if (exact) return exact;
    const named = boards.filter((b) => same(b.name, which));
    if (named.length > 1) throw new Error(`Há ${named.length} quadros chamados "${which}". Use o id: ${named.map((b) => b.id).join(', ')}.`);
    if (!named[0]) throw new Error(`Não achei o quadro "${which}" no Drive. Use listar_quadros.`);
    return named[0];
  }

  async read<T>(which: string, look: (b: Board) => T): Promise<{ id: string; nome: string; result: T }> {
    const item = await this.find(which);
    const board = open(await this.drive.download(item.id));
    try {
      return { id: item.id, nome: item.name, result: look(board) };
    } finally {
      board.free();
    }
  }

  async change<T>(which: string, run: (b: Board) => T): Promise<{ id: string; nome: string; result: T }> {
    const item = await this.find(which);
    const board = open(await this.drive.download(item.id));
    try {
      const result = run(board);
      // Alguém pode ter desenhado enquanto isso: junta antes de gravar por cima.
      const now = await this.drive.inspect(item.id);
      if (!now || now.trashed) throw new Error('O quadro foi apagado enquanto era editado. Nada foi gravado.');
      if (now.hash !== item.hash) board.mergeRemote(await this.drive.download(item.id));
      await this.drive.updateContent(item.id, board.toJson());
      return { id: item.id, nome: item.name, result };
    } finally {
      board.free();
    }
  }

  /** Cria o quadro, e o espaço se ainda não existir. */
  async create<T>(name: string, space: string | undefined, run: (b: Board) => T): Promise<{ id: string; nome: string; result: T }> {
    const board = newBoard();
    try {
      const result = run(board); // antes do Drive: um desenho inválido não deixa quadro vazio
      const spaces = (await this.drive.list()).filter((i) => i.kind === 'workspace' && !i.trashed);
      const wanted = space?.trim() || 'Pessoal';
      const personal = same(wanted, 'Pessoal');
      let folder = (spaces.find((s) => same(s.name, wanted)) ?? (personal ? spaces.find((s) => s.appId === DEFAULT_WORKSPACE) : undefined))?.id;
      if (!folder) {
        const root = (await this.drive.findFolder()) ?? (await this.drive.createFolder());
        folder = await this.drive.createWorkspace(root, wanted, personal ? DEFAULT_WORKSPACE : crypto.randomUUID());
      }
      const file = await this.drive.createBoard(folder, name, crypto.randomUUID(), board.toJson());
      return { id: file.id, nome: name, result };
    } finally {
      board.free();
    }
  }
}

function open(json: string): Board {
  try {
    return json.trim() === '' ? newBoard() : boardFromJson(json);
  } catch (e) {
    throw new Error('Este quadro não pôde ser lido (talvez seja de uma versão mais nova). Nada foi alterado.', { cause: e });
  }
}
