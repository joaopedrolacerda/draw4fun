// Arruma caixas em camadas, seguindo as setas: quem não recebe seta vem primeiro.

export interface Node {
  key: string;
  width: number;
  height: number;
}
export type Direction = 'baixo' | 'direita';

const GAP_ALONG = 90;
const GAP_ACROSS = 60;
const LABEL_ROOM = 60;

/**
 * Canto superior esquerdo de cada caixa, a partir de (0, 0), com cada camada centralizada.
 * `labelWidth`: maior texto de seta, para sobrar espaço para ele.
 */
export function layered(nodes: readonly Node[], edges: readonly (readonly [string, string])[], direction: Direction, labelWidth = 0): Map<string, [number, number]> {
  const out = new Map<string, string[]>(nodes.map((n) => [n.key, []]));
  for (const [a, b] of edges) if (out.has(a) && out.has(b) && a !== b) out.get(a)?.push(b);

  // Busca em profundidade: seta que volta para o caminho atual é ciclo e não conta para a camada.
  const state = new Map<string, 'open' | 'done'>();
  const forward: [string, string][] = [];
  const order: string[] = [];
  const visit = (key: string): void => {
    state.set(key, 'open');
    for (const next of out.get(key) ?? []) {
      if (state.get(next) === 'open') continue;
      forward.push([key, next]);
      if (!state.has(next)) visit(next);
    }
    state.set(key, 'done');
    order.unshift(key);
  };
  const targets = new Set(edges.filter(([a, b]) => a !== b).map(([, b]) => b));
  for (const n of nodes) if (!targets.has(n.key) && !state.has(n.key)) visit(n.key);
  for (const n of nodes) if (!state.has(n.key)) visit(n.key);

  const rank = new Map<string, number>(nodes.map((n) => [n.key, 0]));
  for (const key of order) {
    for (const [a, b] of forward) if (a === key) rank.set(b, Math.max(rank.get(b) ?? 0, (rank.get(a) ?? 0) + 1));
  }

  const layers: Node[][] = [];
  for (const n of nodes) (layers[rank.get(n.key) ?? 0] ??= []).push(n);
  const down = direction === 'baixo';
  const room = labelWidth > 0 ? labelWidth + LABEL_ROOM : 0;
  const gapAcross = down ? Math.max(GAP_ACROSS, room) : GAP_ACROSS;
  const gapAlong = down ? GAP_ALONG : Math.max(GAP_ALONG, room);
  const along = (n: Node) => (down ? n.height : n.width);
  const across = (n: Node) => (down ? n.width : n.height);
  const span = (layer: Node[]) => layer.reduce((sum, n) => sum + across(n), gapAcross * (layer.length - 1));
  const widest = Math.max(0, ...layers.map(span));

  const at = new Map<string, [number, number]>();
  let depth = 0;
  for (const layer of layers) {
    const thick = Math.max(...layer.map(along));
    let side = (widest - span(layer)) / 2;
    for (const n of layer) {
      const main = depth + (thick - along(n)) / 2;
      at.set(n.key, down ? [side, main] : [main, side]);
      side += across(n) + gapAcross;
    }
    depth += thick + gapAlong;
  }
  return at;
}
