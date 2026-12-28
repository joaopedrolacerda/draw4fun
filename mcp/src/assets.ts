// Núcleo e fonte embutidos no programa, e a medida de texto (no site, quem mede é o canvas).
import * as opentype from 'opentype.js';
import fontData from '../../web/node_modules/@fontsource/kalam/files/kalam-latin-400-normal.woff?base64';
import wasmData from '../../web/src/lib/core/pkg/draw4fun_core_bg.wasm?base64';
import { loadCore } from '../../web/src/lib/core';
import { measureText, type TextSize } from '../../web/src/lib/text';

function bytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export const ready = (): Promise<void> => loadCore(bytes(wasmData));

let font: opentype.Font | null = null;
export function measure(text: string, fontSize: number, wrap?: number): TextSize {
  const f = (font ??= opentype.parse(bytes(fontData).buffer));
  return measureText(text, fontSize, (line) => f.getAdvanceWidth(line, fontSize), wrap);
}
