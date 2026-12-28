// Medida e fonte dos textos. A medida é feita aqui (a plataforma conhece a fonte)
// e guardada no elemento, para o núcleo poder fazer clique, seleção e limites.

/** Fonte manuscrita (Kalam, licença OFL), empacotada com o site para funcionar sem internet. */
export const FONT_FAMILY = 'Kalam, "Segoe Print", "Bradley Hand", cursive';
export const LINE_HEIGHT = 1.25;
export const DEFAULT_FONT_SIZE = 24;

export const fontString = (size: number): string => `${size}px ${FONT_FAMILY}`;

export const lines = (text: string): string[] => text.split('\n');

export interface TextSize {
  width: number;
  height: number;
}

/** Folga da quebra: ao mudar o tamanho da letra, a medida não escala exatamente igual. */
const WRAP_SLACK = 0.5;

/**
 * Linhas de um texto que quebra para caber em `width`: nos espaços e depois de hífen, como na
 * caixa de digitar. Palavra maior que a largura é cortada.
 */
export function wrapLines(text: string, width: number, measureLine: (line: string) => number): string[] {
  const fits = (s: string) => measureLine(s.trimEnd()) <= width + WRAP_SLACK;
  const out: string[] = [];
  for (const paragraph of lines(text)) {
    let line = '';
    for (const word of paragraph.split(/(?<=\s)(?=\S)|(?<=\p{L}-)(?=\p{L})/u)) {
      if (fits(line + word)) {
        line += word;
        continue;
      }
      if (line) out.push(line.trimEnd());
      line = word;
      while (!fits(line)) {
        const chars = Array.from(line);
        let n = 1;
        while (n < chars.length - 1 && fits(chars.slice(0, n + 1).join(''))) n++;
        if (n >= chars.length) break;
        out.push(chars.slice(0, n).join(''));
        line = chars.slice(n).join('');
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

let ruler: CanvasRenderingContext2D | null = null;
/** Largura de uma linha com a fonte de verdade, num canvas fora da tela (só no navegador). */
export function lineWidth(line: string, fontSize: number): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return line.length * fontSize * 0.5;
  ruler.font = fontString(fontSize);
  return ruler.measureText(line).width;
}

/**
 * Mede um texto de várias linhas. `measureLine` devolve a largura de uma linha já na fonte
 * do tamanho `fontSize` (no navegador, `lineWidth`). Com `wrap`, o texto quebra nessa largura.
 */
export function measureText(text: string, fontSize: number, measureLine: (line: string) => number, wrap?: number): TextSize {
  if (wrap !== undefined) return { width: wrap, height: wrapLines(text, wrap, measureLine).length * fontSize * LINE_HEIGHT };
  const all = lines(text);
  const width = Math.max(0, ...all.map((l) => (l.length > 0 ? measureLine(l) : 0)));
  return { width, height: all.length * fontSize * LINE_HEIGHT };
}
