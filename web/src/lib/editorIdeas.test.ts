// Texto na linha, preenchimento e mapa mental pelo editor, com o WASM de verdade.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newBoard, type Board } from './core';
import { Editor, type PointerInput, type TextRequest } from './editor';

const at = (x: number, y: number): PointerInput => ({ id: 1, x, y, pressure: 0.5, button: 0, pointerType: 'mouse' });
const measure = (text: string, fontSize: number) => ({ width: text.length * fontSize * 0.5, height: fontSize * 1.25 });

let board: Board;
let editor: Editor;
let requests: TextRequest[];

beforeEach(() => {
  board = newBoard();
  requests = [];
  editor = new Editor(board, { onTextRequest: (r) => requests.push(r) });
  editor.tool = 'select';
});
afterEach(() => board.free());

/** Digita no último pedido de texto e grava. */
const type = (text: string): string | null => editor.commitText(requests.at(-1)!, text, measure(text, 20));

describe('texto na linha', () => {
  it('clique duplo na linha pede o texto no meio dela e grava', () => {
    const id = board.addArrow(0, 0, 200, 0, '#000', 2, 1);
    editor.doubleClick(30, 2);
    expect(requests).toEqual([{ id, world: { x: 100, y: 0 }, centered: true }]);
    expect(type('sim')).toBe(id);
    expect(board.label(id)).toBe('sim');
    expect(board.visibleIds()).toEqual([id]);
  });

  it('esvaziar tira só o texto, não a linha, e desfazer devolve', () => {
    const id = board.addArrow(0, 0, 200, 0, '#000', 2, 1);
    board.endStep();
    editor.doubleClick(30, 2);
    type('sim');
    editor.doubleClick(100, 0);
    type('');
    expect(board.visibleIds()).toEqual([id]);
    expect(board.label(id)).toBeUndefined();
    editor.undo();
    expect(board.label(id)).toBe('sim');
  });

  it('clique duplo no vazio continua criando texto solto', () => {
    board.addArrow(0, 0, 200, 0, '#000', 2, 1);
    editor.doubleClick(100, 90);
    expect(requests).toEqual([{ world: { x: 100, y: 90 } }]);
  });

  it('Enter edita o texto ou a linha selecionada', () => {
    const id = board.addArrow(0, 0, 200, 0, '#000', 2, 1);
    expect(editor.editSelected()).toBe(false);
    editor.select(id);
    expect(editor.editSelected()).toBe(true);
    expect(requests[0]?.id).toBe(id);
  });
});

describe('mapa mental', () => {
  it('cria a ideia central no centro e já abre para escrever', () => {
    const id = editor.addMindMap({ x: 400, y: 300 }, measure);
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = board.bounds(id) ?? [];
    expect([(x0 + x1) / 2, (y0 + y1) / 2]).toEqual([400, 300]);
    expect(requests.at(-1)?.id).toBe(id);
    expect(editor.tool).toBe('select');
  });

  it('ramo e irmão pelo teclado: escrever deixa a ideia nova selecionada', () => {
    const root = editor.addMindMap({ x: 0, y: 0 }, measure);
    type('Férias');
    expect(editor.selectedId).toBe(root);
    editor.addIdea('child');
    const praia = type('Praia')!;
    expect(editor.selectedId).toBe(praia);
    editor.addIdea('sibling');
    const serra = type('Serra')!;
    expect(board.mindParent(praia)).toBe(root);
    expect(board.mindParent(serra)).toBe(root);
    expect(board.bounds(serra)![1]!).toBeGreaterThan(board.bounds(praia)![3]!);
  });

  it('na ideia central, irmão vira ramo', () => {
    const root = editor.addMindMap({ x: 0, y: 0 }, measure);
    type('Férias');
    expect(editor.addIdea('sibling')).toBe(true);
    expect(board.mindParent(type('Praia')!)).toBe(root);
  });

  it('ideia nova deixada em branco some sem ocupar um passo do desfazer', () => {
    const root = editor.addMindMap({ x: 0, y: 0 }, measure);
    type('Férias');
    editor.addIdea('child');
    expect(type('  ')).toBeNull();
    expect(board.visibleIds()).toEqual([root]);
    expect(editor.selectedId).toBe(root);
    editor.undo();
    expect(board.visibleIds()).toEqual([]);
  });

  it('esvaziar uma ideia que tem ramos não apaga os ramos', () => {
    const root = editor.addMindMap({ x: 0, y: 0 }, measure);
    type('Férias');
    editor.addIdea('child');
    type('Praia');
    editor.select(root);
    editor.editSelected();
    expect(type('')).toBe(root);
    expect(board.text(root)).toBe('Férias');
    expect(board.visibleIds()).toHaveLength(2);
  });

  it('criar e escrever uma ideia é um passo só do desfazer', () => {
    editor.addMindMap({ x: 0, y: 0 }, measure);
    type('Férias');
    editor.addIdea('child');
    type('Praia');
    editor.undo();
    expect(board.visibleIds()).toHaveLength(1);
  });

  it('sem uma ideia selecionada não faz nada', () => {
    editor.select(board.addText(0, 0, 'comum', 20, 50, 25, '#000'));
    expect(editor.addIdea('child')).toBe(false);
  });

  it('arrastar uma ideia leva os ramos, mesmo com eles selecionados', () => {
    editor.addMindMap({ x: 100, y: 100 }, measure);
    const root = type('Férias')!;
    editor.addIdea('child');
    const kid = type('Praia')!;
    const before = board.bounds(kid)![0]!;
    editor.setSelection([root, kid]);
    editor.pointerDown(at(100, 100));
    editor.pointerMove(at(140, 100));
    editor.pointerUp(at(140, 100));
    expect(board.bounds(kid)![0]! - before).toBeCloseTo(40);
  });
});

describe('preenchimento', () => {
  it('pinta e limpa os selecionados num passo só', () => {
    const a = board.addRectangle(0, 0, 10, 10, '#000', 2, 1);
    const b = board.addRectangle(50, 0, 10, 10, '#000', 2, 1);
    board.endStep();
    editor.setSelection([a, b]);
    expect(editor.selectionStyle?.canFill).toBe(true);
    expect(editor.restyle((b, id) => b.setFill(id, '#ffcc00'))).toBe(true);
    expect([board.fillColor(a), board.fillColor(b)]).toEqual(['#ffcc00', '#ffcc00']);
    editor.undo();
    expect(board.fillColor(a)).toBeUndefined();
    editor.select(board.addArrow(0, 0, 9, 9, '#000', 2, 1));
    expect(editor.selectionStyle?.canFill).toBe(false);
  });
});

describe('desenho de biblioteca', () => {
  it('mantém cor, preenchimento e a ordem das camadas', () => {
    const style = { color: '#ff0000', width: 4, roughness: 0, fill: '#00ff00' };
    const ids = editor.insertDiagram(
      [
        { kind: 'line', points: [[0, 0], [10, 0], [10, 10], [0, 0]], head: false, style },
        { kind: 'rect', x: 0, y: 0, width: 10, height: 10, style: { ...style, fill: null } },
      ],
      { x: 100, y: 100 },
      { width: 800, height: 600 },
      measure,
      0.5,
      true,
    );
    expect(ids.map((id) => board.kind(id))).toEqual(['arrow', 'rectangle']);
    expect(board.visibleIds()).toEqual(ids);
    expect(board.strokeColor(ids[0]!)).toBe('#ff0000');
    expect(board.strokeWidth(ids[0]!)).toBe(4);
    expect(board.fillColor(ids[0]!)).toBe('#00ff00');
    expect(board.fillColor(ids[1]!)).toBeUndefined();
  });
});

describe('seta presa a uma forma', () => {
  const drag = (from: [number, number], to: [number, number], mod = false) => {
    editor.tool = 'arrow';
    editor.pointerDown({ ...at(...from), mod });
    editor.pointerMove({ ...at(...to), mod });
  };

  it('gruda nos quadrados, mostra os alvos ao arrastar e acompanha depois', () => {
    const a = board.addRectangle(0, 0, 100, 100, '#000', 2, 1);
    const b = board.addRectangle(300, 0, 100, 100, '#000', 2, 1);
    drag([50, 50], [350, 50]);
    expect(editor.bindTargets).toEqual([a, b]);
    editor.pointerUp(at(350, 50));
    expect(editor.bindTargets).toEqual([]);
    const id = board.visibleIds().at(-1)!;
    const before = board.bounds(id)!;
    board.translate(b, 100, 0);
    expect(board.bounds(id)![2]! - before[2]!).toBeCloseTo(100);
  });

  it('com Ctrl/Cmd não gruda', () => {
    board.addRectangle(300, 0, 100, 100, '#000', 2, 1);
    drag([0, 50], [350, 50], true);
    expect(editor.bindTargets).toEqual([]);
    expect(board.bounds(board.visibleIds().at(-1)!)![2]).toBe(350);
  });

  it('passar o mouse com a ferramenta de seta mostra onde ela grudaria', () => {
    const a = board.addRectangle(0, 0, 100, 100, '#000', 2, 1);
    editor.tool = 'arrow';
    expect(editor.hover(50, 50)).toBe(true);
    expect(editor.bindTargets).toEqual([a]);
    expect(editor.hover(51, 50)).toBe(false);
    expect(editor.hover(50, 50, true)).toBe(true);
    expect(editor.bindTargets).toEqual([]);
    editor.hover(50, 50);
    editor.tool = 'select';
    expect(editor.bindTargets).toEqual([]);
  });

  it('um clique sem arrastar em cima do quadrado não deixa seta', () => {
    board.addRectangle(0, 0, 100, 100, '#000', 2, 1);
    drag([50, 50], [51, 50]);
    editor.pointerUp(at(51, 50));
    expect(board.visibleIds()).toHaveLength(1);
  });
});

describe('estilo da seleção', () => {
  it('mostra só o que se aplica e muda tudo num passo só', () => {
    const box = board.addRectangle(0, 0, 100, 60, '#000', 2, 1);
    const line = board.addArrow(0, 200, 100, 200, '#000', 2, 1);
    board.endStep();
    editor.selectAll();
    expect(editor.selectionStyle).toEqual({
      color: '#000', canFill: true, fill: null, width: 2, dash: 'solid', roughness: 1, rounded: false, head: true, opacity: 1,
    });
    editor.restyle((b, id) => b.setDash(id, 'dashed'));
    expect([board.dash(box), board.dash(line)]).toEqual(['dashed', 'dashed']);
    expect(board.dashPattern(box)).toHaveLength(2);
    editor.undo();
    expect([board.dash(box), board.dash(line)]).toEqual(['solid', 'solid']);
    editor.select(line);
    expect(editor.selectionStyle).toMatchObject({ canFill: false, rounded: null });
    expect(editor.restyle((b, id) => b.setRounded(id, true))).toBe(false);
  });

  it('arrastar a opacidade vira um passo só do desfazer', () => {
    const box = board.addRectangle(0, 0, 100, 60, '#000', 2, 1);
    board.endStep();
    editor.select(box);
    for (const o of [0.8, 0.6, 0.4]) editor.restyle((b, id) => b.setOpacity(id, o), false);
    editor.restyle((b, id) => b.setOpacity(id, 0.4), true);
    editor.undo();
    expect(board.opacity(box)).toBe(1);
  });

  it('camadas', () => {
    const a = board.addRectangle(0, 0, 100, 60, '#000', 2, 1);
    const b = board.addRectangle(0, 0, 100, 60, '#000', 2, 1);
    editor.select(a);
    expect(editor.moveLayer('front')).toBe(true);
    expect(board.visibleIds()).toEqual([b, a]);
    expect(editor.moveLayer('front')).toBe(false);
  });
});
