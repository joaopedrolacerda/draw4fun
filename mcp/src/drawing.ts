// Leitura e mudança de um quadro aberto, nos termos que o Claude usa: caixas com texto, textos
// soltos e setas entre caixas. Regra de desenho nenhuma mora aqui: tudo passa pelo núcleo.
import type { Board } from '../../web/src/lib/core';
import { measure } from './assets';
import { type Direction, layered } from './layout';

export interface NewBox {
  ref: string;
  texto?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
  largura?: number | undefined;
  altura?: number | undefined;
  cor?: string | undefined;
  preenchimento?: string | undefined;
}
export interface NewText {
  texto: string;
  x: number;
  y: number;
  tamanho?: number | undefined;
  cor?: string | undefined;
}
export interface NewArrow {
  de: string;
  para: string;
  texto?: string | undefined;
  cor?: string | undefined;
}
export interface Drawing {
  caixas?: NewBox[] | undefined;
  textos?: NewText[] | undefined;
  setas?: NewArrow[] | undefined;
  direcao?: Direction | undefined;
}
export interface Change {
  id: string;
  texto?: string | undefined;
  cor?: string | undefined;
  preenchimento?: string | null | undefined;
  x?: number | undefined;
  y?: number | undefined;
  largura?: number | undefined;
  altura?: number | undefined;
}

const INK = '#1f2933';
const STROKE = 2;
const ROUGH = 1;
const BOX_FONT = 20;
const TEXT_FONT = 24;
const PAD_X = 28;
const PAD_Y = 20;
/** Folga entre o que já existe e um desenho novo sem posição. */
const MARGIN = 120;

type Rect = [number, number, number, number];
const rect = (b: Board, id: string) => b.bounds(id) && (Array.from(b.bounds(id) ?? []) as Rect);
const center = ([x0, y0, x1, y1]: Rect): [number, number] => [(x0 + x1) / 2, (y0 + y1) / 2];
const inside = ([x, y]: [number, number], [x0, y0, x1, y1]: Rect) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const area = ([x0, y0, x1, y1]: Rect) => (x1 - x0) * (y1 - y0);

/** Quebra o texto em linhas de até `max` letras, sem cortar palavra. */
function wrap(text: string, max = 24): string {
  return text
    .split('\n')
    .map((line) => {
      const rows = [''];
      for (const word of line.split(' ')) {
        const last = rows.at(-1) ?? '';
        if (last && last.length + word.length + 1 > max) rows.push(word);
        else rows[rows.length - 1] = last ? `${last} ${word}` : word;
      }
      return rows.join('\n');
    })
    .join('\n');
}

/** A menor caixa em volta do centro do texto: é a ela que o texto pertence. */
function boxOf(b: Board, textId: string): string | null {
  const t = rect(b, textId);
  if (!t) return null;
  let best: { id: string; size: number } | null = null;
  for (const id of b.visibleIds()) {
    const r = b.kind(id) === 'rectangle' ? rect(b, id) : undefined;
    if (r && inside(center(t), r) && (!best || area(r) < best.size)) best = { id, size: area(r) };
  }
  return best?.id ?? null;
}
const textsOf = (b: Board, boxId: string) => b.visibleIds().filter((id) => b.kind(id) === 'text' && !b.isMind(id) && boxOf(b, id) === boxId);

function addCentered(b: Board, box: Rect, text: string, color: string, font = BOX_FONT): void {
  const size = measure(text, font);
  const [cx, cy] = center(box);
  b.addText(cx - size.width / 2, cy - size.height / 2, text, font, size.width, size.height, color);
}

/**
 * Para onde a seta mira em cada caixa: o centro, ou um pouco para o lado quando há outra no
 * sentido contrário (cada sentido vai para um lado, e as duas não se cobrem).
 */
function aim(from: Rect, to: Rect, twoWay: boolean): [[number, number], [number, number]] {
  const [p, q] = [center(from), center(to)];
  if (!twoWay) return [p, q];
  const stacked = from[3] < to[1] || to[3] < from[1];
  const axis = stacked ? 0 : 1;
  const side = Math.sign(q[1 - axis]! - p[1 - axis]!) || 1;
  const shift = side * 0.32 * Math.min(from[axis + 2]! - from[axis]!, to[axis + 2]! - to[axis]!);
  p[axis]! += shift;
  q[axis]! += shift;
  return [p, q];
}

/** O que há no quadro, em dados simples. O texto de dentro aparece na própria caixa. */
export function describe(b: Board) {
  const round = Math.round;
  return b.visibleIds().flatMap((id) => {
    const r = rect(b, id);
    const kind = b.kind(id);
    if (!r || !kind) return [];
    const base = { id, tipo: kind, x: round(r[0]), y: round(r[1]), largura: round(r[2] - r[0]), altura: round(r[3] - r[1]), cor: b.strokeColor(id) };
    if (kind === 'rectangle') {
      const texto = textsOf(b, id).map((t) => b.text(t)).join('\n');
      return [{ ...base, tipo: 'caixa', ...(texto && { texto }), ...(b.fillColor(id) && { preenchimento: b.fillColor(id) }) }];
    }
    if (kind === 'text') {
      if (b.isMind(id)) return [{ ...base, tipo: 'ideia', texto: b.text(id), mae: b.mindParent(id) }];
      return boxOf(b, id) ? [] : [{ ...base, tipo: 'texto', texto: b.text(id) }];
    }
    if (kind === 'arrow') return [{ ...base, tipo: 'seta', liga: b.arrowTargets(id), ...(b.label(id) && { texto: b.label(id) }) }];
    return [base];
  });
}

/** Acrescenta o desenho. Devolve o id de cada caixa pela `ref`. */
export function draw(b: Board, d: Drawing): Record<string, string> {
  const boxes = (d.caixas ?? []).map((c) => {
    const text = wrap(c.texto ?? '');
    const size = measure(text, BOX_FONT);
    return { ...c, text, key: c.ref, width: Math.max(c.largura ?? 0, 120, size.width + 2 * PAD_X), height: Math.max(c.altura ?? 0, 60, size.height + 2 * PAD_Y) };
  });
  const existing = new Set(b.visibleIds());
  const refs = new Set<string>();
  for (const c of boxes) {
    if (refs.has(c.ref) || existing.has(c.ref)) throw new Error(`A ref "${c.ref}" está repetida ou já é o id de um elemento.`);
    refs.add(c.ref);
  }
  // Confere as setas antes de desenhar, para não deixar o desenho pela metade.
  for (const a of d.setas ?? []) {
    for (const end of [a.de, a.para]) {
      if (!refs.has(end) && !existing.has(end)) throw new Error(`A seta aponta para "${end}", que não é uma ref nem um id deste quadro.`);
    }
    if (a.de === a.para) throw new Error(`A seta de "${a.de}" para ela mesma não é possível.`);
  }

  // As sem posição entram arrumadas, abaixo de tudo o que já existe.
  const loose = boxes.filter((c) => c.x === undefined || c.y === undefined);
  const labels = (d.setas ?? []).map((a) => (a.texto ? measure(a.texto, BOX_FONT).width : 0));
  const spots = layered(loose, (d.setas ?? []).map((a) => [a.de, a.para] as const), d.direcao ?? 'baixo', Math.max(0, ...labels));
  const taken = [
    ...b.visibleIds().flatMap((id) => rect(b, id) ?? []),
  ];
  const minX: number[] = taken.filter((_, i) => i % 4 === 0);
  const maxY: number[] = taken.filter((_, i) => i % 4 === 3);
  for (const c of boxes) {
    if (c.x === undefined || c.y === undefined) continue;
    minX.push(c.x);
    maxY.push(c.y + c.height);
  }
  for (const t of d.textos ?? []) {
    minX.push(t.x);
    maxY.push(t.y + measure(t.texto, t.tamanho ?? TEXT_FONT).height);
  }
  const left = minX.length > 0 ? minX.reduce((a, v) => Math.min(a, v)) : 80;
  const top = maxY.length > 0 ? maxY.reduce((a, v) => Math.max(a, v)) + MARGIN : 120;

  const ids: Record<string, string> = {};
  for (const c of boxes) {
    const spot = spots.get(c.ref);
    const x = spot ? left + spot[0] : (c.x ?? 0);
    const y = spot ? top + spot[1] : (c.y ?? 0);
    const color = c.cor ?? INK;
    const id = b.addRectangle(x, y, c.width, c.height, color, STROKE, ROUGH);
    if (c.preenchimento) b.setFill(id, c.preenchimento);
    if (c.text) addCentered(b, [x, y, x + c.width, y + c.height], c.text, color);
    ids[c.ref] = id;
  }
  for (const t of d.textos ?? []) {
    const font = t.tamanho ?? TEXT_FONT;
    const size = measure(t.texto, font);
    b.addText(t.x, t.y, t.texto, font, size.width, size.height, t.cor ?? INK);
  }
  // Pares ligados nos dois sentidos, contando as setas que já estavam no quadro.
  const links = new Set((d.setas ?? []).map((a) => `${ids[a.de] ?? a.de}>${ids[a.para] ?? a.para}`));
  for (const id of existing) if (b.kind(id) === 'arrow') links.add(b.arrowTargets(id).join('>'));
  const twoWay = (from: string, to: string) => links.has(`${to}>${from}`);
  for (const a of d.setas ?? []) {
    const from = rect(b, ids[a.de] ?? a.de);
    const to = rect(b, ids[a.para] ?? a.para);
    if (!from || !to) continue;
    const [p, q] = aim(from, to, twoWay(ids[a.de] ?? a.de, ids[a.para] ?? a.para));
    const id = b.addArrow(...p, ...q, a.cor ?? INK, STROKE, ROUGH);
    b.dragArrow(id, ...p, ...q, 1);
    if (a.texto) {
      const size = measure(a.texto, BOX_FONT);
      b.setLabel(id, a.texto, BOX_FONT, size.width, size.height);
    }
  }
  b.endStep();
  return ids;
}

function setBoxText(b: Board, id: string, value: string): void {
  const [first, ...rest] = textsOf(b, id);
  for (const extra of rest) b.remove(extra);
  const box = rect(b, id);
  if (!box) return;
  const text = wrap(value);
  if (first && !text.trim()) b.remove(first);
  if (!text.trim()) return;
  const font = first ? (b.fontSize(first) ?? BOX_FONT) : BOX_FONT;
  const size = measure(text, font);
  const grown: Rect = [box[0], box[1], Math.max(box[2], box[0] + size.width + 2 * PAD_X), Math.max(box[3], box[1] + size.height + 2 * PAD_Y)];
  if (grown[2] !== box[2] || grown[3] !== box[3]) b.setFrame(id, grown[0], grown[1], grown[2] - grown[0], grown[3] - grown[1]);
  if (!first) {
    addCentered(b, grown, text, b.strokeColor(id) ?? INK, font);
    return;
  }
  b.setText(first, text, size.width, size.height);
  recenter(b, id, [first]);
}

function recenter(b: Board, boxId: string, texts: string[]): void {
  const box = rect(b, boxId);
  for (const t of texts) {
    const r = rect(b, t);
    if (box && r) b.translate(t, center(box)[0] - center(r)[0], center(box)[1] - center(r)[1]);
  }
}

/** Muda e apaga elementos. O texto de uma caixa acompanha a caixa em tudo. */
export function edit(b: Board, changes: readonly Change[], remove: readonly string[]): void {
  const known = new Set(b.visibleIds());
  for (const id of [...changes.map((c) => c.id), ...remove]) {
    if (!known.has(id)) throw new Error(`Não há elemento "${id}" neste quadro. Leia o quadro de novo.`);
  }
  for (const c of changes) {
    const kind = b.kind(c.id);
    const isBox = kind === 'rectangle';
    const texts = isBox ? textsOf(b, c.id) : [];
    const before = rect(b, c.id);
    if (!before) continue;
    if ((c.largura !== undefined || c.altura !== undefined) && kind !== 'text' && kind !== 'arrow') {
      b.setFrame(c.id, before[0], before[1], c.largura ?? before[2] - before[0], c.altura ?? before[3] - before[1]);
      recenter(b, c.id, texts);
    }
    if (c.x !== undefined || c.y !== undefined) {
      b.translateMany([c.id, ...texts], (c.x ?? before[0]) - before[0], (c.y ?? before[1]) - before[1]);
    }
    if (c.texto !== undefined) {
      if (isBox) setBoxText(b, c.id, c.texto);
      else if (kind === 'text' || kind === 'arrow') {
        const font = (kind === 'text' ? b.fontSize(c.id) : b.labelFontSize(c.id)) ?? BOX_FONT;
        const size = measure(c.texto, font, b.wrapWidth(c.id));
        if (kind === 'arrow') b.setLabel(c.id, c.texto, font, size.width, size.height);
        else if (c.texto.trim()) b.setText(c.id, c.texto, size.width, size.height);
        else b.remove(c.id);
      } else throw new Error(`O elemento "${c.id}" não tem texto.`);
    }
    if (c.cor) for (const id of [c.id, ...(isBox ? textsOf(b, c.id) : [])]) b.setStrokeColor(id, c.cor);
    if (c.preenchimento !== undefined && b.canFill(c.id)) b.setFill(c.id, c.preenchimento ?? undefined);
  }
  for (const id of remove) {
    if (b.kind(id) === 'rectangle') for (const t of textsOf(b, id)) b.remove(t);
    b.remove(id);
  }
  b.endStep();
}
