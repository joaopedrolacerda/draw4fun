// Bibliotecas do Excalidraw (`.excalidrawlib`): leitura, catálogo público e guarda no aparelho.
// Cada desenho vira formas do quadro (as mesmas dos diagramas), então entra editável.
//
// O quadro não tem tudo o que o Excalidraw tem: tracejado vira contínuo, hachura vira cor
// clara, texto girado fica reto e imagens ficam de fora.

import { tint } from './background';
import { type DiagramShape, type Pt, type ShapeStyle, shapesBounds } from './diagramShapes';
import { LINE_HEIGHT } from './text';

export interface LibraryItem {
  name: string;
  shapes: DiagramShape[];
}

type Raw = Record<string, unknown>;

const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Lados do polígono que faz as vezes de uma elipse. */
const ELLIPSE_SIDES = 36;
/** Curvas viram muitos trechos curtos: com o tremido inteiro, cada emenda apareceria. */
const CURVE_ROUGHNESS = 0.3;
/** Pontas mais perto que isso fecham a forma, como no Excalidraw. */
const LOOP_DISTANCE = 8;

/** Lê o arquivo. Lança erro em português se não for uma biblioteca ou não tiver o que desenhar. */
export function parseLibrary(json: string): LibraryItem[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    data = null;
  }
  const list = isRaw(data) && data.type === 'excalidrawlib' ? (data.libraryItems ?? data.library) : null;
  if (!Array.isArray(list)) throw new Error('Este arquivo não é uma biblioteca do Excalidraw.');
  const items = list.flatMap((item: unknown): LibraryItem[] => {
    const elements = isRaw(item) ? item.elements : item;
    if (!Array.isArray(elements)) return [];
    const shapes = elements.flatMap((e: unknown) => (isRaw(e) && !e.isDeleted ? convert(e) : []));
    return shapes.length > 0 ? [{ name: isRaw(item) ? str(item.name) : '', shapes }] : [];
  });
  if (items.length === 0) throw new Error('Esta biblioteca não tem nenhum desenho que dê para usar aqui.');
  return items;
}

function convert(e: Raw): DiagramShape[] {
  const [x, y, width, height] = [num(e.x), num(e.y), num(e.width), num(e.height)];
  if (x === null || y === null || width === null || height === null) return [];
  const angle = num(e.angle) ?? 0;
  const solid = str(e.backgroundColor);
  const fill = solid === '' || solid === 'transparent' ? null : e.fillStyle === 'solid' ? solid : tint(solid, 0.5);
  const style: ShapeStyle = {
    color: str(e.strokeColor) || '#1e1e1e',
    width: num(e.strokeWidth) ?? 1,
    roughness: Math.min(2, Math.max(0, num(e.roughness) ?? 1)),
    fill,
  };
  const curve: ShapeStyle = { ...style, roughness: style.roughness * CURVE_ROUGHNESS };
  const [cx, cy] = [x + width / 2, y + height / 2];
  const closed = (points: Pt[], s: ShapeStyle): DiagramShape[] => {
    const turned = rotate(points, cx, cy, angle);
    return [{ kind: 'line', points: [...turned, turned[0]!], head: false, style: s }];
  };

  switch (e.type) {
    case 'rectangle':
      if (angle === 0) return [{ kind: 'rect', x, y, width, height, style }];
      return closed([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], style);
    case 'diamond':
      return closed([[cx, y], [x + width, cy], [cx, y + height], [x, cy]], style);
    case 'ellipse':
      return closed(
        Array.from({ length: ELLIPSE_SIDES }, (_, i): Pt => {
          const a = (i / ELLIPSE_SIDES) * Math.PI * 2;
          return [cx + (Math.cos(a) * width) / 2, cy + (Math.sin(a) * height) / 2];
        }),
        curve,
      );
    case 'text': {
      const text = str(e.text);
      const fontSize = num(e.fontSize) ?? 20;
      return text.trim() && fontSize > 0 ? [{ kind: 'text', text, cx, cy, fontSize, style }] : [];
    }
    case 'line':
    case 'arrow':
    case 'freedraw':
    case 'draw':
      return line(e, x, y, angle, style, curve);
    default:
      return [];
  }
}

function line(e: Raw, x: number, y: number, angle: number, style: ShapeStyle, curve: ShapeStyle): DiagramShape[] {
  if (!Array.isArray(e.points)) return [];
  const raw = e.points.flatMap((p: unknown): Pt[] => {
    const [px, py] = Array.isArray(p) ? [num(p[0]), num(p[1])] : [null, null];
    return px === null || py === null ? [] : [[x + px, y + py]];
  });
  if (raw.length < 2) return [];
  const free = e.type === 'freedraw' || e.type === 'draw';
  const round = !free && raw.length > 2 && (e.strokeSharpness === 'round' || isRaw(e.roundness));
  // O giro é em torno do centro dos pontos, que nem sempre começam no canto.
  const xs = raw.map((p) => p[0]);
  const ys = raw.map((p) => p[1]);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  let points = rotate(round ? smooth(raw) : raw, cx, cy, angle);

  const [first, last] = [raw[0]!, raw[raw.length - 1]!];
  const loop = raw.length > 2 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= LOOP_DISTANCE;
  // Arquivos antigos não diziam a ponta: seta tinha uma no fim.
  const atStart = e.type === 'arrow' && Boolean(e.startArrowhead);
  const atEnd = e.type === 'arrow' && (e.endArrowhead === undefined ? !atStart : Boolean(e.endArrowhead));
  const s: ShapeStyle = { ...(free ? { ...style, roughness: 0 } : round ? curve : style), fill: loop ? style.fill : null };
  if (atStart && !atEnd) points = points.reverse();
  const out: DiagramShape[] = [{ kind: 'line', points, head: atStart || atEnd, style: s }];
  // Duas pontas: a segunda sai de uma setinha por cima do primeiro trecho.
  if (atStart && atEnd) out.push({ kind: 'line', points: [points[1]!, points[0]!], head: true, style: s });
  return out;
}

function rotate(points: readonly Pt[], cx: number, cy: number, angle: number): Pt[] {
  if (angle === 0) return points.map(([x, y]) => [x, y]);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return points.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

/** Curva suave que passa por todos os pontos (Catmull–Rom), em trechos retos curtos. */
function smooth(p: readonly Pt[], steps = 8): Pt[] {
  const out: Pt[] = [p[0]!];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, d] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!];
    const mix = (k: 0 | 1, t: number) =>
      0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
    for (let n = 1; n <= steps; n++) out.push([mix(0, n / steps), mix(1, n / steps)]);
  }
  return out;
}

// --- Miniatura -------------------------------------------------------------

export type ThumbnailPart =
  | { kind: 'path'; d: string; stroke: string; fill: string; width: number }
  | { kind: 'text'; text: string; x: number; y: number; fontSize: number; color: string };

/** O desenho em SVG simples, sem o traço de esboço, para a lista do painel. */
export function thumbnail(shapes: readonly DiagramShape[]): { viewBox: string; parts: ThumbnailPart[] } {
  const box = shapesBounds(shapes, (t) => roughTextSize(t.text, t.fontSize)) ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const pad = 6;
  const n = (v: number) => String(Math.round(v * 100) / 100);
  const viewBox = [box.minX - pad, box.minY - pad, box.maxX - box.minX + pad * 2, box.maxY - box.minY + pad * 2].map(n).join(' ');
  const parts = shapes.map((s): ThumbnailPart => {
    const color = s.style?.color ?? '#1f2933';
    if (s.kind === 'text') return { kind: 'text', text: s.text, x: s.cx, y: s.cy, fontSize: s.fontSize, color };
    const points: Pt[] =
      s.kind === 'rect' ? [[s.x, s.y], [s.x + s.width, s.y], [s.x + s.width, s.y + s.height], [s.x, s.y + s.height]] : s.points;
    const d = `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}${s.kind === 'rect' ? 'Z' : ''}`;
    return { kind: 'path', d, stroke: color, fill: s.style?.fill ?? 'none', width: s.style?.width ?? 2 };
  });
  return { viewBox, parts };
}

function roughTextSize(text: string, fontSize: number): { width: number; height: number } {
  const rows = text.split('\n');
  return { width: Math.max(...rows.map((r) => r.length)) * fontSize * 0.55, height: rows.length * fontSize * LINE_HEIGHT };
}

// --- Catálogo público --------------------------------------------------------

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  author: string;
  source: string;
  preview: string;
}

const CATALOG = 'https://libraries.excalidraw.com';
/** Só caminhos simples dentro do catálogo: nada de `..` nem de outro endereço. */
const SAFE_PATH = /^(?!.*\.\.)[\w][\w ./()+-]*$/;

export const catalogUrl = (path: string): string => `${CATALOG}/libraries/${path.split('/').map(encodeURIComponent).join('/')}`;

export function parseCatalog(data: unknown): CatalogEntry[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((e: unknown): CatalogEntry[] => {
    if (!isRaw(e) || !str(e.name) || !SAFE_PATH.test(str(e.source))) return [];
    const author = Array.isArray(e.authors) ? e.authors.map((a: unknown) => (isRaw(a) ? str(a.name) : '')).filter(Boolean).join(', ') : '';
    const preview = SAFE_PATH.test(str(e.preview)) ? str(e.preview) : '';
    return [{ id: str(e.id) || str(e.source), name: str(e.name), description: str(e.description), author, source: str(e.source), preview }];
  });
}

const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function searchCatalog(entries: readonly CatalogEntry[], query: string): CatalogEntry[] {
  const q = plain(query.trim());
  return entries.filter((e) => plain(`${e.name} ${e.description} ${e.author}`).includes(q));
}

async function download(url: string): Promise<Response> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error('Não deu para acessar o catálogo. Confira a internet e tente de novo.');
  return res;
}

export const fetchCatalog = async (): Promise<CatalogEntry[]> => parseCatalog(await (await download(`${CATALOG}/libraries.json`)).json());

export const fetchLibrary = async (entry: CatalogEntry): Promise<string> => (await download(catalogUrl(entry.source))).text();

// --- Guarda no aparelho --------------------------------------------------------

/** O arquivo original fica guardado, não as formas: melhorias na leitura valem para as já importadas. */
export interface StoredLibrary {
  id: string;
  name: string;
  json: string;
}

const STORE = 'libraries';

export class LibraryStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('draw4fun-bibliotecas', 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('não abriu o IndexedDB'));
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const tx = (await this.open()).transaction(STORE, mode);
    const req = action(tx.objectStore(STORE));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('falha ao guardar a biblioteca'));
    });
  }

  async list(): Promise<StoredLibrary[]> {
    return (await this.run('readonly', (s) => s.getAll())) as StoredLibrary[];
  }

  async put(library: StoredLibrary): Promise<void> {
    await this.run('readwrite', (s) => s.put(library));
  }

  async remove(id: string): Promise<void> {
    await this.run('readwrite', (s) => s.delete(id));
  }
}
