// Contas sobre o conteúdo de um quadro em JSON, sempre pelo núcleo (merge e leitura ficam no Rust).
import { boardFromJson, newBoard } from '../core';

/** Lê e regrava pelo núcleo: preenche campos novos e lança erro se o conteúdo for ilegível. */
export function normalize(json: string): string {
  const board = json.trim() === '' ? newBoard() : boardFromJson(json);
  try {
    return board.toJson();
  } finally {
    board.free();
  }
}

/** Junta duas cópias do mesmo quadro. Lança erro se uma delas for ilegível. */
export function mergeJson(local: string, remote: string): string {
  const board = local.trim() === '' ? newBoard() : boardFromJson(local);
  try {
    board.mergeRemote(remote);
    return board.toJson();
  } finally {
    board.free();
  }
}

interface Doc {
  elements?: { id: string }[];
  files?: Record<string, unknown>;
  background?: unknown;
}

function fingerprint(json: string): string {
  const doc = JSON.parse(json) as Doc;
  const elements = [...(doc.elements ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // As imagens têm a chave tirada do conteúdo: comparar as chaves basta.
  return JSON.stringify([elements, Object.keys(doc.files ?? {}).sort(), doc.background ?? null]);
}

/**
 * Mesmo conteúdo, sem ligar para a ordem dos elementos (o merge mantém a ordem de cada lado).
 * Comparar o texto puro faria dois aparelhos reenviarem o mesmo quadro um para o outro sem fim.
 */
export function sameContent(a: string, b: string): boolean {
  return a === b || fingerprint(a) === fingerprint(b);
}
