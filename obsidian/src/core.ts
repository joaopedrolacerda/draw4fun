import wasmUrl from '../../web/src/lib/core/pkg/draw4fun_core_bg.wasm?url';
import { loadCore } from '../../web/src/lib/core';

/** Carrega o núcleo embutido no `main.js`: o Obsidian não serve outros arquivos do plugin. */
export function loadEmbeddedCore(): Promise<void> {
  const binary = atob(wasmUrl.slice(wasmUrl.indexOf(',') + 1));
  return loadCore(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}
