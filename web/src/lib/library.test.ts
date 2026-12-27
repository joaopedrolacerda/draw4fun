import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LibraryStore, type StoredLibrary, catalogUrl, parseCatalog, parseLibrary, searchCatalog, thumbnail } from './library';

const base = {
  x: 10, y: 20, width: 100, height: 50, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent',
  fillStyle: 'solid', strokeWidth: 2, roughness: 1, isDeleted: false,
};
const lib = (...elements: object[]) => JSON.stringify({ type: 'excalidrawlib', version: 2, libraryItems: [{ id: 'i', name: 'Item', elements }] });
const shapes = (...elements: object[]) => parseLibrary(lib(...elements))[0]!.shapes;

describe('parseLibrary', () => {
  it('lê o formato antigo (lista de listas) e o novo (com nome)', () => {
    const rect = { ...base, type: 'rectangle' };
    expect(parseLibrary(JSON.stringify({ type: 'excalidrawlib', version: 1, library: [[rect], [rect]] }))).toHaveLength(2);
    expect(parseLibrary(lib(rect))[0]?.name).toBe('Item');
  });

  it('recusa o que não é biblioteca, com mensagem para a pessoa', () => {
    expect(() => parseLibrary('{')).toThrow('não é uma biblioteca');
    expect(() => parseLibrary('{"type":"excalidraw","elements":[]}')).toThrow('não é uma biblioteca');
    expect(() => parseLibrary('null')).toThrow('não é uma biblioteca');
    expect(() => parseLibrary(lib({ ...base, type: 'image' }))).toThrow('nenhum desenho');
  });

  it('retângulo mantém cor, espessura e preenchimento', () => {
    expect(shapes({ ...base, type: 'rectangle', backgroundColor: '#ffc9c9' })).toEqual([
      { kind: 'rect', x: 10, y: 20, width: 100, height: 50, style: { color: '#1e1e1e', width: 2, roughness: 1, fill: '#ffc9c9' } },
    ]);
  });

  it('retângulo girado vira linha fechada em volta do mesmo centro', () => {
    const [s] = shapes({ ...base, type: 'rectangle', angle: Math.PI / 2 });
    if (s?.kind !== 'line') throw new Error('devia ser linha');
    const xs = s.points.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(35);
    expect(Math.max(...xs)).toBeCloseTo(85);
    expect(s.points[0]).toEqual(s.points.at(-1));
  });

  it('elipse e losango viram contornos fechados nos limites certos', () => {
    for (const type of ['ellipse', 'diamond']) {
      const [s] = shapes({ ...base, type });
      if (s?.kind !== 'line') throw new Error('devia ser linha');
      expect(s.head).toBe(false);
      expect(s.points[0]).toEqual(s.points.at(-1));
      expect(Math.max(...s.points.map((p) => p[0]))).toBeCloseTo(110);
      expect(Math.min(...s.points.map((p) => p[1]))).toBeCloseTo(20);
    }
  });

  it('seta mantém a ponta; com a ponta no começo, inverte', () => {
    const arrow = { ...base, type: 'arrow', points: [[0, 0], [100, 50]] };
    expect(shapes({ ...arrow, endArrowhead: 'arrow' })[0]).toMatchObject({ head: true, points: [[10, 20], [110, 70]] });
    expect(shapes({ ...arrow, startArrowhead: 'arrow', endArrowhead: null })[0]).toMatchObject({ head: true, points: [[110, 70], [10, 20]] });
  });

  it('linha aberta não ganha preenchimento; hachura vira cor clara', () => {
    const line = { ...base, type: 'line', backgroundColor: '#000000' };
    const open = shapes({ ...line, points: [[0, 0], [50, 0], [50, 50]] })[0];
    expect(open?.style?.fill).toBeNull();
    const closed = shapes({ ...line, fillStyle: 'hachure', points: [[0, 0], [50, 0], [50, 50], [0, 0]] })[0];
    expect(closed?.style?.fill).toBe('#808080');
  });

  it('texto usa a caixa do original para achar o centro', () => {
    expect(shapes({ ...base, type: 'text', text: 'oi', fontSize: 20 })[0]).toMatchObject({ kind: 'text', text: 'oi', cx: 60, cy: 45, fontSize: 20 });
  });

  it('ignora apagados e elementos quebrados sem perder o resto', () => {
    const ok = { ...base, type: 'rectangle' };
    expect(shapes({ ...ok, isDeleted: true }, { ...ok, x: 'a' }, null as never, { ...base, type: 'line', points: 3 }, ok)).toHaveLength(1);
  });
});

it('a miniatura cobre o desenho inteiro com folga', () => {
  const t = thumbnail(shapes({ ...base, type: 'rectangle' }));
  expect(t.viewBox).toBe('4 14 112 62');
  expect(t.parts[0]).toMatchObject({ d: 'M10 20L110 20L110 70L10 70Z', stroke: '#1e1e1e', fill: 'none' });
});

describe('catálogo', () => {
  const entries = parseCatalog([
    { id: '1', name: 'Robôs', description: 'Vários humores', authors: [{ name: 'Ana' }], source: 'ana/robos.excalidrawlib', preview: 'ana/robos.png' },
    { id: '2', name: 'Fora', source: '../../x', preview: 'https://mau.example/x.png' },
    { nada: true },
  ]);

  it('fica só com entradas de caminho seguro', () => {
    expect(entries.map((e) => e.name)).toEqual(['Robôs']);
    expect(catalogUrl(entries[0]!.source)).toBe('https://libraries.excalidraw.com/libraries/ana/robos.excalidrawlib');
  });

  it('busca sem ligar para acento e maiúscula, também na descrição e no autor', () => {
    for (const q of ['robos', 'HUMORES', 'ana', '']) expect(searchCatalog(entries, q)).toHaveLength(1);
    expect(searchCatalog(entries, 'gato')).toHaveLength(0);
  });
});

it('guarda, troca pelo mesmo id e remove bibliotecas neste aparelho', async () => {
  const store = new LibraryStore();
  const a: StoredLibrary = { id: 'a', name: 'A', json: '1' };
  await store.put(a);
  await store.put({ ...a, json: '2' });
  expect(await store.list()).toEqual([{ ...a, json: '2' }]);
  await store.remove('a');
  expect(await store.list()).toEqual([]);
});
