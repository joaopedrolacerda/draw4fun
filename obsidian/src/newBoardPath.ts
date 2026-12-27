export const EXTENSION = 'draw4fun';
const BASE_NAME = 'Quadro sem título';

/** Caminho livre para um quadro novo em `folder` ("/" ou "" é a raiz do vault). */
export function newBoardPath(folder: string, exists: (path: string) => boolean): string {
  const prefix = folder === '' || folder === '/' ? '' : `${folder}/`;
  for (let n = 0; ; n++) {
    const path = `${prefix}${BASE_NAME}${n === 0 ? '' : ` ${n}`}.${EXTENSION}`;
    if (!exists(path)) return path;
  }
}
