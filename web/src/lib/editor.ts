// Interação com o canvas, sem DOM: recebe ponteiros e rodinha já em coordenadas de tela
// (relativas ao canvas) e traduz em mudanças no desenho (núcleo em Rust) ou na câmera.
// Assim dá para testar tudo no Vitest, com o WASM de verdade.

import type { Board } from './core';
import { type Camera, type Vec, initialCamera, panBy, screenToWorld, worldToScreen, zoomAt } from './camera';
import { FRAME_PADDING, HANDLES, type Handle, type Rect, SIDES, type Side, containsRect, corner, cursorFor, elementRect, groupFrame, groupRect, hasSides, opposite, rectFrom } from './selection';
import { type LoadedImage, placeImage } from './images';
import { DEFAULT_FONT_SIZE, LINE_HEIGHT, type TextSize } from './text';
import { type DiagramShape, layerOrder, shapesBounds, transformShape } from './diagramShapes';

export type Tool = 'select' | 'hand' | 'rectangle' | 'arrow' | 'figure' | 'pencil' | 'text' | 'eraser';

export interface PointerInput {
  id: number;
  x: number;
  y: number;
  /** 0 a 1. Mouse informa 0,5 com botão apertado; caneta informa a pressão real. */
  pressure: number;
  /** 0 = principal, 1 = do meio, 2 = direito. */
  button: number;
  pointerType: 'mouse' | 'pen' | 'touch' | string;
  /** Shift apertado: ao redimensionar, mantém a proporção; ao clicar, soma ou tira da seleção. */
  shift?: boolean;
  /** Ctrl ou Cmd apertado: a seta não gruda nas formas. */
  mod?: boolean;
}

export interface Ink {
  color: string;
  width: number;
  roughness: number;
}

export type Dash = 'solid' | 'dashed' | 'dotted';
export type LayerMove = 'back' | 'backward' | 'forward' | 'front';

/** Aparência da seleção: o valor do primeiro que tem cada propriedade; `null` se nenhum tem. */
export interface SelectionStyle {
  color: string | null;
  canFill: boolean;
  fill: string | null;
  width: number | null;
  dash: Dash | null;
  roughness: number | null;
  rounded: boolean | null;
  head: boolean | null;
  opacity: number;
}

/** Pedido para abrir a caixa de texto: novo texto em `world`, ou edição do texto (ou do texto da linha) `id`. */
export interface TextRequest {
  world: Vec;
  id?: string;
  /** `world` é o centro do texto (o de uma linha), e não o canto. */
  centered?: boolean;
}

/** Com `wrap`, o texto quebra nessa largura. */
export type MeasureText = (text: string, fontSize: number, wrap?: number) => TextSize;

export const INK_COLORS = ['#1f2933', '#c2410c', '#1d4ed8', '#15803d'] as const;

/** Tamanho da letra no meio de uma linha e nas ideias de um mapa mental. */
export const LABEL_FONT_SIZE = 20;
const CENTRAL_FONT_SIZE = 28;
const CENTRAL_TEXT = 'Ideia central';

/** Formas menores que isso (em pixels de tela) foram um clique sem querer e são descartadas. */
const MIN_SHAPE_SIZE = 3;
/** Boneco feito com um clique só (sem arrastar), em unidades do mundo. */
export const FIGURE_SIZE = { width: 44, height: 80 } as const;
/** Folga do clique de seleção, em pixels de tela. */
/** Folga para acertar um traço, em pixels de tela. No dedo, bem maior. */
const HIT_TOLERANCE = { mouse: 8, touch: 16 };
/** Quanto o ponteiro anda antes de um clique virar arrasto, em pixels de tela. */
const DRAG_THRESHOLD = { mouse: 3, touch: 8 };
/** Distância da borda em que uma seta gruda na forma, em pixels de tela. */
const BIND_REACH = 12;
/** Raio da borracha, em pixels de tela. */
const ERASER_RADIUS = 8;
/** Passo entre amostras da borracha, para não pular elementos num gesto rápido. */
const ERASER_STEP = 4;
/** Alcance do clique numa alça, em pixels de tela. Dedo precisa de mais folga que mouse. */
const HANDLE_HIT = { mouse: 10, touch: 18 };

type Gesture =
  | { kind: 'idle' }
  | { kind: 'pan'; pointer: number; last: Vec }
  | { kind: 'box'; shape: 'rectangle' | 'figure'; pointer: number; id: string; start: Vec; startScreen: Vec }
  | { kind: 'arrow'; pointer: number; id: string; start: Vec; startScreen: Vec }
  | { kind: 'pencil'; pointer: number; id: string }
  | {
      kind: 'move';
      pointer: number;
      ids: string[];
      last: Vec;
      startScreen: Vec;
      /** Só começa a mover depois de passar do `DRAG_THRESHOLD`: clique parado não mexe em nada. */
      dragging: boolean;
      threshold: number;
      /** Clicou (sem arrastar) num item de uma seleção maior: ao soltar, fica só ele. */
      narrowTo: string | null;
    }
  | {
      kind: 'marquee';
      pointer: number;
      start: Vec;
      current: Vec;
      startScreen: Vec;
      /** Seleção de antes (com Shift, a caixa soma a ela). */
      base: string[];
    }
  | { kind: 'erase'; pointer: number; last: Vec }
  | {
      kind: 'resize';
      pointer: number;
      /** Limites de cada elemento no começo do gesto. */
      items: { id: string; rect: Rect }[];
      /** Limites do conjunto no começo do gesto. */
      from: Rect;
      /** Canto oposto à alça: fica parado. */
      anchor: Vec;
      /** Diferença entre o canto do conjunto e o ponto onde a alça foi pega. */
      grab: Vec;
      keepAspect: boolean;
    }
  | {
      kind: 'wrap';
      pointer: number;
      id: string;
      side: Side;
      /** Limites do texto no começo do gesto. */
      from: Rect;
      startScreen: Vec;
      dragging: boolean;
    }
  | { kind: 'pinch'; startDistance: number; startZoom: number; anchor: Vec };

export interface EditorEvents {
  /** O desenho mudou: hora de redesenhar e de salvar. */
  onDocumentChange?: () => void;
  /** Só a vista mudou (zoom, arrasto): redesenhar, sem salvar. */
  onViewChange?: () => void;
  onSelectionChange?: (ids: readonly string[]) => void;
  /** A interface deve abrir a caixa de texto. */
  onTextRequest?: (request: TextRequest) => void;
  /**
   * O desenho mudou por causa de outro aparelho (sincronização): redesenhar e salvar,
   * mas não marcar como mudança local a enviar. Sem este, cai em `onDocumentChange`.
   */
  onRemoteChange?: () => void;
}

export class Editor {
  camera: Camera = initialCamera();
  ink: Ink = { color: INK_COLORS[0], width: 2, roughness: 1 };
  fontSize = DEFAULT_FONT_SIZE;
  /** Mede com a fonte de verdade. Sem isto, as laterais dos textos não mudam a largura. */
  measure: MeasureText | null = null;
  /** Espaço apertado: qualquer ferramenta vira mão, como em editores de desenho. */
  spaceHeld = false;

  private currentTool: Tool = 'pencil';
  /** Selecionados, na ordem em que entraram na seleção. */
  private selection: string[] = [];
  private gesture: Gesture = { kind: 'idle' };
  private pointers = new Map<number, Vec>();
  /** Forma em que uma seta começada agora grudaria. */
  private hoverTarget: string | null = null;

  constructor(
    public board: Board,
    private events: EditorEvents = {},
  ) {}

  get tool(): Tool {
    return this.currentTool;
  }

  /** Trocar de ferramenta desfaz a seleção, a não ser que seja para a própria seleção. */
  set tool(tool: Tool) {
    this.currentTool = tool;
    if (tool !== 'select') this.select(null);
  }

  /** Todos os selecionados. */
  get selectedIds(): readonly string[] {
    return this.selection;
  }

  /** O selecionado, quando há exatamente um (para editar texto, por exemplo). */
  get selectedId(): string | null {
    return this.selection.length === 1 ? (this.selection[0] ?? null) : null;
  }

  /** Retângulo da seleção por caixa em andamento (no mundo), para o renderer desenhar. */
  get marquee(): Rect | null {
    const g = this.gesture;
    return g.kind === 'marquee' ? rectFrom(g.start, g.current) : null;
  }

  get isPanning(): boolean {
    return this.gesture.kind === 'pan' || this.gesture.kind === 'pinch';
  }

  select(id: string | null): void {
    this.setSelection(id ? [id] : []);
  }

  /** Troca a seleção inteira (repetidos e inexistentes ficam de fora). */
  setSelection(ids: readonly string[]): void {
    const visible = new Set(this.board.visibleIds());
    const next = [...new Set(ids)].filter((id) => visible.has(id));
    if (next.length === this.selection.length && next.every((id, i) => id === this.selection[i])) return;
    this.selection = next;
    this.events.onSelectionChange?.(next);
  }

  /** Seleciona tudo o que está no quadro (Ctrl/Cmd+A). */
  /** Cor de fundo do quadro, ou `undefined` para o padrão. */
  get background(): string | undefined {
    return this.board.background();
  }

  /** Troca a cor de fundo. Vai para o arquivo e para o Drive, mas não para o desfazer. */
  setBackground(color: string): void {
    if (this.board.setBackground(color)) this.events.onDocumentChange?.();
  }

  selectAll(): void {
    this.currentTool = 'select';
    this.setSelection(this.board.visibleIds());
  }

  /** Tira da seleção o que não existe mais (apagado, desfeito, apagado em outro aparelho). */
  private pruneSelection(): void {
    this.setSelection(this.selection);
  }

  /** Troca o desenho aberto (por exemplo, ao carregar do armazenamento). */
  replaceBoard(board: Board): void {
    this.board.free();
    this.board = board;
    this.gesture = { kind: 'idle' };
    this.select(null);
    this.events.onDocumentChange?.();
  }

  /** Apaga os selecionados. Devolve `false` se não havia seleção. */
  deleteSelected(): boolean {
    const ids = this.selection;
    if (ids.length === 0) return false;
    for (const id of ids) this.board.remove(id);
    this.select(null);
    this.board.endStep();
    this.events.onDocumentChange?.();
    return true;
  }

  /**
   * Pinta os selecionados com `color`, num passo só do desfazer. Devolve `false` se nada
   * mudou (sem seleção, já tinham essa cor ou são imagens).
   */
  setSelectionColor(color: string): boolean {
    let changed = false;
    for (const id of this.selection) changed = this.board.setStrokeColor(id, color) || changed;
    if (!changed) return false;
    this.board.endStep();
    this.events.onDocumentChange?.();
    return true;
  }

  /**
   * Põe uma imagem no quadro, centrada em `centerScreen` e ocupando no máximo `fraction`
   * da tela, e já deixa selecionada (com a
   * ferramenta de seleção) para poder mover e redimensionar em seguida.
   */
  insertImage(image: LoadedImage, centerScreen: Vec, viewport: { width: number; height: number }, fraction = 0.5): string {
    const r = placeImage(image, centerScreen, this.camera, viewport, fraction);
    const id = this.board.addImage(
      r.minX,
      r.minY,
      r.maxX - r.minX,
      r.maxY - r.minY,
      image.fileId,
      image.mimeType,
      image.dataUrl,
    );
    this.currentTool = 'select';
    this.select(id);
    this.board.endStep();
    this.events.onDocumentChange?.();
    return id;
  }

  /** Alça de redimensionar da seleção sob o ponto da tela, se houver. */
  handleAt(sx: number, sy: number, pointerType = 'mouse'): Handle | Side | null {
    if (this.selection.length === 0) return null;
    const frame = groupFrame(this.board, this.selection, this.camera.zoom);
    if (!frame) return null;
    const reach = pointerType === 'touch' ? HANDLE_HIT.touch : HANDLE_HIT.mouse;
    for (const h of HANDLES) {
      const c = corner(frame, h);
      const s = worldToScreen(this.camera, c.x, c.y);
      if (Math.abs(s.x - sx) <= reach && Math.abs(s.y - sy) <= reach) return h;
    }
    if (!this.measure || !hasSides(this.board, this.selection)) return null;
    // A lateral inteira serve de alça. Para dentro, só até a borda do texto: ali o gesto é mover.
    const a = worldToScreen(this.camera, frame.minX, frame.minY);
    const b = worldToScreen(this.camera, frame.maxX, frame.maxY);
    if (sy < a.y || sy > b.y) return null;
    for (const side of SIDES) {
      const out = side === 'w' ? a.x - sx : sx - b.x;
      if (out <= reach && out >= -FRAME_PADDING) return side;
    }
    return null;
  }

  /** Elemento sob o ponto (no mundo), com a folga do tipo de ponteiro. */
  private hitAt(w: Vec, pointerType: string): string | null {
    const reach = pointerType === 'touch' ? HIT_TOLERANCE.touch : HIT_TOLERANCE.mouse;
    return this.board.hitTest(w.x, w.y, reach / this.camera.zoom) ?? null;
  }

  /** O ponto (no mundo) está dentro da moldura da seleção atual. */
  private insideSelection(w: Vec): boolean {
    if (this.selection.length === 0) return false;
    const frame = groupFrame(this.board, this.selection, this.camera.zoom);
    return frame !== null && w.x >= frame.minX && w.x <= frame.maxX && w.y >= frame.minY && w.y <= frame.maxY;
  }

  /**
   * Mouse passando sem botão apertado: com a ferramenta de seta, acha a forma em que ela
   * grudaria. Devolve `true` se o destaque mudou (hora de redesenhar).
   */
  hover(sx: number, sy: number, mod = false): boolean {
    const w = screenToWorld(this.camera, sx, sy);
    const wants = this.currentTool === 'arrow' && this.gesture.kind === 'idle' && !mod;
    const next = (wants && this.board.bindTarget(w.x, w.y, BIND_REACH / this.camera.zoom)) || null;
    const changed = next !== this.hoverTarget;
    this.hoverTarget = next;
    return changed;
  }

  /** Formas a destacar: onde a seta sendo desenhada está presa, ou onde grudaria. */
  get bindTargets(): string[] {
    if (this.gesture.kind === 'arrow') return this.board.arrowTargets(this.gesture.id);
    return this.currentTool === 'arrow' && this.hoverTarget ? [this.hoverTarget] : [];
  }

  /**
   * Cursor para o mouse parado em (sx, sy) na ferramenta de seleção: alça de redimensionar,
   * mover (sobre um elemento ou dentro da seleção) ou `null` para o padrão.
   */
  cursorAt(sx: number, sy: number): string | null {
    if (this.currentTool !== 'select') return null;
    const handle = this.handleAt(sx, sy);
    if (handle) return cursorFor(handle);
    const w = screenToWorld(this.camera, sx, sy);
    return this.hitAt(w, 'mouse') || this.insideSelection(w) ? 'move' : null;
  }

  /** Junta uma cópia do desenho vinda de outro aparelho. Lança erro se não conseguir ler. */
  mergeRemote(json: string): void {
    this.board.mergeRemote(json);
    this.pruneSelection();
    (this.events.onRemoteChange ?? this.events.onDocumentChange)?.();
  }

  get canUndo(): boolean {
    return this.board.canUndo();
  }

  get canRedo(): boolean {
    return this.board.canRedo();
  }

  /** Desfaz o último passo. No meio de um gesto não faz nada, para não brigar com ele. */
  undo(): boolean {
    return this.travel(() => this.board.undo());
  }

  redo(): boolean {
    return this.travel(() => this.board.redo());
  }

  private travel(move: () => boolean): boolean {
    if (this.gesture.kind !== 'idle' || !move()) return false;
    // Algum selecionado pode ter sumido (desfez a criação dele).
    this.pruneSelection();
    this.events.onDocumentChange?.();
    return true;
  }

  /** Fecha o passo do histórico ao fim de um gesto. Avisa a interface se entrou algo. */
  private finishStep(): void {
    if (this.board.endStep()) this.events.onDocumentChange?.();
  }

  /** Conteúdo para a área de transferência com os selecionados, ou `null` sem seleção. */
  copySelection(): string | null {
    return this.selection.length > 0 ? this.board.copy([...this.selection]) : null;
  }

  /** Copia e apaga os selecionados. */
  cutSelection(): string | null {
    const json = this.copySelection();
    if (json) this.deleteSelected();
    return json;
  }

  /**
   * Cola o que foi copiado do draw4fun. Com `atScreen`, centra ali; sem, põe ao lado do
   * original. Lança erro se o conteúdo não for do draw4fun.
   */
  paste(json: string, atScreen: Vec | null): string[] {
    const at = atScreen ? screenToWorld(this.camera, atScreen.x, atScreen.y) : null;
    return this.afterInsert(this.board.paste(json, at?.x, at?.y));
  }

  /** Duplica os selecionados ao lado dos originais. */
  duplicateSelection(): string[] {
    return this.selection.length > 0 ? this.afterInsert(this.board.duplicate([...this.selection])) : [];
  }

  /** Cola um texto comum (não do draw4fun) como elemento de texto, começando em `atScreen`. */
  pasteText(text: string, atScreen: Vec, size: TextSize): string | null {
    const id = this.commitText({ world: screenToWorld(this.camera, atScreen.x, atScreen.y) }, text, size);
    if (id) this.afterInsert([id]);
    return id;
  }

  /**
   * Põe um diagrama no quadro como elementos (caixas, linhas, setas e textos), no centro
   * da tela, cabendo em `fraction` dela. Tudo entra num passo só do desfazer e já
   * selecionado, para mover junto; depois, cada peça se edita sozinha.
   * `measure` mede o texto na fonte do quadro.
   */
  insertDiagram(
    shapes: readonly DiagramShape[],
    centerScreen: Vec,
    viewport: { width: number; height: number },
    measure: MeasureText,
    fraction = 0.8,
    /** Mantém a ordem recebida (biblioteca), em vez de pôr caixas atrás e textos na frente. */
    keepOrder = false,
  ): string[] {
    const bounds = shapesBounds(shapes, (t) => measure(t.text, t.fontSize));
    if (!bounds) return [];
    const width = Math.max(1, bounds.maxX - bounds.minX);
    const height = Math.max(1, bounds.maxY - bounds.minY);
    const scale = Math.min(1, (viewport.width * fraction) / this.camera.zoom / width, (viewport.height * fraction) / this.camera.zoom / height);
    const c = screenToWorld(this.camera, centerScreen.x, centerScreen.y);
    const offset: [number, number] = [c.x - (width * scale) / 2, c.y - (height * scale) / 2];
    const ids: string[] = [];
    for (const raw of keepOrder ? shapes : layerOrder(shapes)) {
      const s = transformShape(raw, [bounds.minX, bounds.minY], scale, offset);
      const { color, width: stroke, roughness } = s.style ?? this.ink;
      if (s.kind === 'rect') {
        ids.push(this.board.addRectangle(s.x, s.y, s.width, s.height, color, stroke, roughness));
      } else if (s.kind === 'line') {
        ids.push(this.board.addPolyline(new Float64Array(s.points.flat()), s.head, color, stroke, roughness));
      } else {
        const size = measure(s.text, s.fontSize);
        ids.push(this.board.addText(s.cx - size.width / 2, s.cy - size.height / 2, s.text, s.fontSize, size.width, size.height, color));
      }
      const id = ids.at(-1);
      if (id && s.style?.fill) this.board.setFill(id, s.style.fill);
    }
    return this.afterInsert(ids);
  }

  /** Depois de inserir: seleção com tudo o que entrou, para mover ou redimensionar em seguida. */
  private afterInsert(ids: string[]): string[] {
    if (ids.length > 0) {
      this.currentTool = 'select';
      this.setSelection(ids);
      this.board.endStep();
      this.events.onDocumentChange?.();
    }
    return ids;
  }

  /** Texto sob o ponto da tela, se houver. */
  textAt(sx: number, sy: number): string | null {
    const w = screenToWorld(this.camera, sx, sy);
    const id = this.board.hitTest(w.x, w.y, HIT_TOLERANCE.mouse / this.camera.zoom);
    return id && this.board.kind(id) === 'text' ? id : null;
  }

  /**
   * Grava o que foi digitado na caixa de texto. Texto vazio não cria nada, e esvaziar
   * um texto que já existia apaga o texto. Devolve o id do texto, se sobrou algum.
   */
  commitText(request: TextRequest, value: string, size: TextSize): string | null {
    const empty = value.trim().length === 0;
    if (request.id && this.board.kind(request.id) === 'arrow') {
      const { id } = request;
      if (value !== (this.board.label(id) ?? '')) {
        this.board.setLabel(id, value, this.board.labelFontSize(id) ?? LABEL_FONT_SIZE, size.width, size.height);
        this.board.endStep();
        this.events.onDocumentChange?.();
      }
      return id;
    }
    if (request.id && this.board.isMind(request.id)) return this.commitIdea(request.id, empty ? null : value, size);
    if (request.id) {
      if (empty) {
        this.board.remove(request.id);
        this.pruneSelection();
        this.board.endStep();
        this.events.onDocumentChange?.();
        return null;
      }
      if (value !== this.board.text(request.id)) {
        this.board.setText(request.id, value, size.width, size.height);
        this.board.endStep();
        this.events.onDocumentChange?.();
      }
      return request.id;
    }
    if (empty) return null;
    const id = this.board.addText(
      request.world.x,
      request.world.y,
      value,
      this.fontSize,
      size.width,
      size.height,
      this.ink.color,
    );
    this.board.endStep();
    this.events.onDocumentChange?.();
    return id;
  }

  /** Grava o texto de uma ideia e a deixa selecionada, para continuar o mapa pelo teclado. */
  private commitIdea(id: string, value: string | null, size: TextSize): string | null {
    let kept: string | null = id;
    if (value !== null) {
      if (value !== this.board.text(id)) this.board.setText(id, value, size.width, size.height);
    } else if (this.board.text(id) === '' || !this.board.mindHasChildren(id)) {
      // Ideia nova deixada em branco, ou esvaziada: some. Com ramos, o texto antigo fica.
      const parent = this.board.mindParent(id);
      this.board.remove(id);
      kept = null;
      this.select(parent ?? null);
    }
    if (kept) this.select(kept);
    this.board.endStep();
    this.events.onDocumentChange?.();
    return kept;
  }

  /** Começa um mapa mental com a ideia central em `centerScreen`, já aberta para escrever. */
  addMindMap(centerScreen: Vec, measure: MeasureText): string {
    const c = screenToWorld(this.camera, centerScreen.x, centerScreen.y);
    const { width, height } = measure(CENTRAL_TEXT, CENTRAL_FONT_SIZE);
    const [x, y] = [c.x - width / 2, c.y - height / 2];
    const { color, width: stroke, roughness } = this.ink;
    const id = this.board.addMindNode(undefined, undefined, CENTRAL_TEXT, CENTRAL_FONT_SIZE, width, height, x, y, color, stroke, roughness);
    return this.openNewIdea(id);
  }

  /**
   * Cria um ramo da ideia selecionada, ou uma irmã logo abaixo dela (a central não tem irmã:
   * ganha um ramo), e abre para escrever. `false` se não há uma ideia selecionada.
   */
  addIdea(kind: 'child' | 'sibling'): boolean {
    const from = this.selectedId;
    if (!from || !this.board.isMind(from)) return false;
    const parent = kind === 'sibling' ? this.board.mindParent(from) : undefined;
    const color = this.board.strokeColor(from) ?? this.ink.color;
    const { width, roughness } = this.ink;
    this.openNewIdea(
      this.board.addMindNode(parent ?? from, parent ? from : undefined, '', LABEL_FONT_SIZE, LABEL_FONT_SIZE * 2, LABEL_FONT_SIZE * LINE_HEIGHT, 0, 0, color, width, roughness),
    );
    return true;
  }

  /** O passo do desfazer só fecha quando o texto for gravado: criar e escrever é um passo só. */
  private openNewIdea(id: string): string {
    this.currentTool = 'select';
    this.select(id);
    this.events.onDocumentChange?.();
    this.requestTextEdit(id);
    return id;
  }

  /** Abre o texto do único selecionado: texto, ideia ou linha. `false` se não há o que editar. */
  editSelected(): boolean {
    const id = this.selectedId;
    const kind = id && this.board.kind(id);
    if (!id || (kind !== 'text' && kind !== 'arrow')) return false;
    this.requestTextEdit(id);
    return true;
  }

  /** O que o painel de estilo mostra; `null` sem seleção. */
  get selectionStyle(): SelectionStyle | null {
    if (this.selection.length === 0) return null;
    const { board } = this;
    const first = <T>(read: (id: string) => T | undefined): T | null => {
      for (const id of this.selection) {
        const value = read(id);
        if (value !== undefined) return value;
      }
      return null;
    };
    return {
      color: first((id) => (board.kind(id) === 'image' ? undefined : board.strokeColor(id))),
      canFill: this.selection.some((id) => board.canFill(id)),
      fill: first((id) => board.fillColor(id)),
      width: first((id) => board.editableWidth(id)),
      dash: first((id) => board.dash(id) as Dash | undefined),
      roughness: first((id) => board.roughness(id)),
      rounded: first((id) => board.rounded(id)),
      head: first((id) => board.head(id)),
      opacity: first((id) => board.opacity(id)) ?? 1,
    };
  }

  /**
   * Muda a aparência de cada selecionado; quem não tem a propriedade fica como está. `done`
   * falso deixa o passo do desfazer aberto (arrastando um controle). `false` se nada mudou.
   */
  restyle(change: (board: Board, id: string) => boolean, done = true): boolean {
    let changed = false;
    for (const id of this.selection) changed = change(this.board, id) || changed;
    if (done) changed = this.board.endStep() || changed;
    if (changed) this.events.onDocumentChange?.();
    return changed;
  }

  /** Leva a seleção para outra camada, num passo só. */
  moveLayer(to: LayerMove): boolean {
    if (this.selection.length === 0 || !this.board.reorder([...this.selection], to)) return false;
    this.board.endStep();
    this.events.onDocumentChange?.();
    return true;
  }

  /** Clique duplo: edita o texto sob o cursor; na seleção, escreve na linha sob ele ou, no vazio, começa um texto. */
  doubleClick(sx: number, sy: number): void {
    const id = this.textAt(sx, sy);
    if (id) {
      this.requestTextEdit(id);
    } else if (this.currentTool === 'select') {
      const hit = this.hitAt(screenToWorld(this.camera, sx, sy), 'mouse');
      if (hit && this.board.kind(hit) === 'arrow') {
        this.requestTextEdit(hit);
        return;
      }
      this.events.onTextRequest?.({ world: screenToWorld(this.camera, sx, sy) });
    }
  }

  pointerDown(p: PointerInput): void {
    this.pointers.set(p.id, { x: p.x, y: p.y });

    if (p.pointerType === 'touch' && this.pointers.size === 2) {
      this.startPinch();
      return;
    }
    if (this.gesture.kind !== 'idle') return;

    const wantsPan = this.currentTool === 'hand' || this.spaceHeld || p.button === 1;
    if (wantsPan) {
      this.gesture = { kind: 'pan', pointer: p.id, last: { x: p.x, y: p.y } };
      return;
    }
    if (p.button !== 0) return;

    const w = screenToWorld(this.camera, p.x, p.y);
    switch (this.currentTool) {
      case 'select': {
        const handle = this.handleAt(p.x, p.y, p.pointerType);
        if (handle === 'w' || handle === 'e') {
          const id = this.selectedId;
          const from = id && elementRect(this.board, id);
          if (from) this.gesture = { kind: 'wrap', pointer: p.id, id, side: handle, from, startScreen: { x: p.x, y: p.y }, dragging: false };
          return;
        }
        if (handle) {
          this.startResize(p, handle, w);
          return;
        }
        const hit = this.hitAt(w, p.pointerType);
        const startMove = (narrowTo: string | null) => {
          const touch = p.pointerType === 'touch';
          this.gesture = {
            kind: 'move',
            pointer: p.id,
            ids: [...this.selection],
            last: w,
            startScreen: { x: p.x, y: p.y },
            dragging: false,
            threshold: touch ? DRAG_THRESHOLD.touch : DRAG_THRESHOLD.mouse,
            narrowTo,
          };
        };
        if (!hit && !p.shift && this.insideSelection(w)) {
          // Espaço vazio dentro da moldura da seleção: arrasta o grupo, como se tivesse
          // pegado num dos elementos.
          startMove(null);
          return;
        }
        if (!hit) {
          // Lugar vazio: começa a seleção por caixa (com Shift, soma à seleção atual).
          const base = p.shift ? [...this.selection] : [];
          this.setSelection(base);
          this.gesture = { kind: 'marquee', pointer: p.id, start: w, current: w, startScreen: { x: p.x, y: p.y }, base };
          return;
        }
        if (p.shift) {
          // Shift+clique: tira se já estava, põe se não estava.
          const has = this.selection.includes(hit);
          this.setSelection(has ? this.selection.filter((id) => id !== hit) : [...this.selection, hit]);
          if (has) return;
          startMove(null);
          return;
        }
        if (!this.selection.includes(hit)) {
          this.select(hit);
          startMove(null);
          return;
        }
        // Arrastar qualquer selecionado leva a seleção inteira junto; só clicar fica com ele.
        startMove(this.selection.length > 1 ? hit : null);
        return;
      }
      case 'eraser':
        this.gesture = { kind: 'erase', pointer: p.id, last: { x: p.x, y: p.y } };
        this.eraseAt(p.x, p.y);
        return;
      case 'text': {
        const existing = this.textAt(p.x, p.y);
        if (existing) this.requestTextEdit(existing);
        else this.events.onTextRequest?.({ world: w });
        return;
      }
      case 'rectangle':
      case 'figure': {
        const { color, width, roughness } = this.ink;
        const id =
          this.currentTool === 'rectangle'
            ? this.board.addRectangle(w.x, w.y, 0, 0, color, width, roughness)
            : this.board.addFigure(w.x, w.y, 0, 0, color, width, roughness);
        this.gesture = { kind: 'box', shape: this.currentTool, pointer: p.id, id, start: w, startScreen: { x: p.x, y: p.y } };
        break;
      }
      case 'arrow': {
        const id = this.board.addArrow(w.x, w.y, w.x, w.y, this.ink.color, this.ink.width, this.ink.roughness);
        this.hoverTarget = null;
        this.gesture = { kind: 'arrow', pointer: p.id, id, start: w, startScreen: { x: p.x, y: p.y } };
        break;
      }
      case 'pencil': {
        const id = this.board.addFreehand(w.x, w.y, pressureOf(p), this.ink.color, this.ink.width);
        this.gesture = { kind: 'pencil', pointer: p.id, id };
        break;
      }
      case 'hand':
        return;
    }
    this.events.onDocumentChange?.();
  }

  pointerMove(p: PointerInput): void {
    if (!this.pointers.has(p.id)) return;
    this.pointers.set(p.id, { x: p.x, y: p.y });
    const g = this.gesture;

    if (g.kind === 'pinch') {
      this.updatePinch();
      return;
    }
    if (g.kind === 'idle' || g.pointer !== p.id) return;

    switch (g.kind) {
      case 'pan':
        this.camera = panBy(this.camera, p.x - g.last.x, p.y - g.last.y);
        g.last = { x: p.x, y: p.y };
        this.events.onViewChange?.();
        return;
      case 'box': {
        const w = screenToWorld(this.camera, p.x, p.y);
        this.board.setFrame(g.id, g.start.x, g.start.y, w.x - g.start.x, w.y - g.start.y);
        this.events.onDocumentChange?.();
        return;
      }
      case 'arrow': {
        const w = screenToWorld(this.camera, p.x, p.y);
        this.board.dragArrow(g.id, g.start.x, g.start.y, w.x, w.y, p.mod ? undefined : BIND_REACH / this.camera.zoom);
        this.events.onDocumentChange?.();
        return;
      }
      case 'pencil': {
        const w = screenToWorld(this.camera, p.x, p.y);
        if (this.board.pushPoint(g.id, w.x, w.y, pressureOf(p))) this.events.onDocumentChange?.();
        return;
      }
      case 'move': {
        if (!g.dragging) {
          if (Math.hypot(p.x - g.startScreen.x, p.y - g.startScreen.y) < g.threshold) return;
          g.dragging = true;
        }
        const w = screenToWorld(this.camera, p.x, p.y);
        this.board.translateMany(g.ids, w.x - g.last.x, w.y - g.last.y);
        g.last = w;
        this.events.onDocumentChange?.();
        return;
      }
      case 'marquee': {
        g.current = screenToWorld(this.camera, p.x, p.y);
        const area = rectFrom(g.start, g.current);
        // Entra o que estiver inteiro dentro da caixa.
        const inside = this.board.visibleIds().filter((id) => {
          const r = elementRect(this.board, id);
          return r !== null && containsRect(area, r);
        });
        this.setSelection([...g.base, ...inside]);
        this.events.onViewChange?.();
        return;
      }
      case 'resize': {
        const w = screenToWorld(this.camera, p.x, p.y);
        let dx = w.x + g.grab.x - g.anchor.x;
        let dy = w.y + g.grab.y - g.anchor.y;
        const width = g.from.maxX - g.from.minX;
        const height = g.from.maxY - g.from.minY;
        if ((g.keepAspect || p.shift) && width > 0 && height > 0) {
          const s = Math.max(Math.abs(dx) / width, Math.abs(dy) / height);
          dx = (dx < 0 ? -1 : 1) * width * s;
          dy = (dy < 0 ? -1 : 1) * height * s;
        }
        const to = rectFrom(g.anchor, { x: g.anchor.x + dx, y: g.anchor.y + dy });
        // Cada elemento é esticado na mesma proporção do conjunto, mantendo a posição relativa.
        const ratio = (next: number, prev: number) => (prev > 0 ? next / prev : 1);
        const sx = ratio(to.maxX - to.minX, width);
        const sy = ratio(to.maxY - to.minY, height);
        for (const { id, rect: r } of g.items) {
          this.board.resize(
            id,
            to.minX + (r.minX - g.from.minX) * sx,
            to.minY + (r.minY - g.from.minY) * sy,
            to.minX + (r.maxX - g.from.minX) * sx,
            to.minY + (r.maxY - g.from.minY) * sy,
          );
        }
        this.events.onDocumentChange?.();
        return;
      }
      case 'wrap': {
        // Clicar na lateral sem arrastar não pode fixar a largura.
        g.dragging ||= Math.abs(p.x - g.startScreen.x) > DRAG_THRESHOLD.mouse;
        const text = this.board.text(g.id);
        const fontSize = this.board.fontSize(g.id);
        if (!g.dragging || !this.measure || text === undefined || fontSize === undefined) return;
        const moved = (p.x - g.startScreen.x) / this.camera.zoom;
        // Nunca mais estreito que uma letra.
        const width = Math.max(fontSize, g.from.maxX - g.from.minX + (g.side === 'e' ? moved : -moved));
        const x = g.side === 'e' ? g.from.minX : g.from.maxX - width;
        this.board.wrapText(g.id, x, width, this.measure(text, fontSize, width).height);
        this.events.onDocumentChange?.();
        return;
      }
      case 'erase': {
        const steps = Math.max(1, Math.ceil(Math.hypot(p.x - g.last.x, p.y - g.last.y) / ERASER_STEP));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          this.eraseAt(g.last.x + (p.x - g.last.x) * t, g.last.y + (p.y - g.last.y) * t);
        }
        g.last = { x: p.x, y: p.y };
        return;
      }
    }
  }

  pointerUp(p: PointerInput): void {
    const g = this.gesture;
    this.pointers.delete(p.id);
    if ((g.kind === 'box' || g.kind === 'arrow') && g.pointer === p.id) {
      const tiny = Math.abs(p.x - g.startScreen.x) < MIN_SHAPE_SIZE && Math.abs(p.y - g.startScreen.y) < MIN_SHAPE_SIZE;
      if (tiny && g.kind === 'box' && g.shape === 'figure') {
        // Um clique só põe um boneco de tamanho padrão centrado no clique.
        const { width, height } = FIGURE_SIZE;
        this.board.setFrame(g.id, g.start.x - width / 2, g.start.y - height / 2, width, height);
        this.events.onDocumentChange?.();
      } else if (tiny) {
        this.board.remove(g.id);
        this.events.onDocumentChange?.();
      }
    }
    if (g.kind === 'pinch') {
      // Ao tirar um dos dedos, só termina quando os dois saírem: evita um risco acidental.
      if (this.pointers.size === 0) {
        this.gesture = { kind: 'idle' };
        this.finishStep();
      }
      return;
    }
    if (g.kind === 'move' && g.pointer === p.id && !g.dragging && g.narrowTo) {
      this.select(g.narrowTo);
    }
    if ('pointer' in g && g.pointer === p.id) {
      this.gesture = { kind: 'idle' };
      this.finishStep();
    }
  }

  pointerCancel(p: PointerInput): void {
    this.pointerUp(p);
  }

  /**
   * Rodinha e trackpad: rolar arrasta a vista; com Ctrl/Cmd (ou pinça no trackpad,
   * que o navegador entrega como Ctrl + rodinha) dá zoom em torno do cursor.
   */
  wheel(sx: number, sy: number, dx: number, dy: number, zoomModifier: boolean): void {
    if (zoomModifier) {
      this.camera = zoomAt(this.camera, sx, sy, this.camera.zoom * Math.exp(-dy * 0.01));
    } else {
      this.camera = panBy(this.camera, -dx, -dy);
    }
    this.events.onViewChange?.();
  }

  /** Zoom pelos botões ou pelo teclado, em torno do centro da tela. */
  zoomBy(factor: number, center: Vec): void {
    this.camera = zoomAt(this.camera, center.x, center.y, this.camera.zoom * factor);
    this.events.onViewChange?.();
  }

  resetZoom(center: Vec): void {
    this.camera = zoomAt(this.camera, center.x, center.y, 1);
    this.events.onViewChange?.();
  }

  private startResize(p: PointerInput, handle: Handle, w: Vec): void {
    const items = this.selection.flatMap((id) => {
      const rect = elementRect(this.board, id);
      return rect ? [{ id, rect }] : [];
    });
    const from = groupRect(this.board, this.selection);
    if (!from || items.length === 0) return;
    const grabbed = corner(from, handle);
    const only = items.length === 1 ? this.board.kind(items[0]?.id ?? '') : null;
    this.gesture = {
      kind: 'resize',
      pointer: p.id,
      items,
      from,
      anchor: corner(from, opposite(handle)),
      grab: { x: grabbed.x - w.x, y: grabbed.y - w.y },
      // Texto e imagem só crescem por igual: esticar só para um lado deformaria. Um grupo
      // também, para os elementos dele não se deformarem cada um de um jeito.
      keepAspect: items.length > 1 || only === 'text' || only === 'image',
    };
  }

  private requestTextEdit(id: string): void {
    const middle = this.board.lineMiddle(id);
    if (middle) {
      this.events.onTextRequest?.({ id, world: { x: middle[0] ?? 0, y: middle[1] ?? 0 }, centered: true });
      return;
    }
    const b = this.board.bounds(id);
    this.events.onTextRequest?.({ id, world: { x: b?.[0] ?? 0, y: b?.[1] ?? 0 } });
  }

  private eraseAt(sx: number, sy: number): void {
    const w = screenToWorld(this.camera, sx, sy);
    const hit = this.board.hitTest(w.x, w.y, ERASER_RADIUS / this.camera.zoom);
    if (!hit) return;
    this.board.remove(hit);
    this.pruneSelection();
    this.events.onDocumentChange?.();
  }

  private startPinch(): void {
    // O primeiro dedo pode ter começado um traço: era o começo do gesto, não um desenho.
    const g = this.gesture;
    if (g.kind === 'box' || g.kind === 'arrow' || g.kind === 'pencil') {
      this.board.remove(g.id);
      this.events.onDocumentChange?.();
    }
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return;
    const mid = midpoint(a, b);
    this.gesture = {
      kind: 'pinch',
      startDistance: Math.max(1, distance(a, b)),
      startZoom: this.camera.zoom,
      anchor: screenToWorld(this.camera, mid.x, mid.y),
    };
  }

  private updatePinch(): void {
    const g = this.gesture;
    const [a, b] = [...this.pointers.values()];
    if (g.kind !== 'pinch' || !a || !b) return;
    const mid = midpoint(a, b);
    const zoom = g.startZoom * (distance(a, b) / g.startDistance);
    // Primeiro aplica o zoom, depois desloca para o ponto do mundo do início ficar sob os dedos.
    const zoomed = zoomAt(this.camera, mid.x, mid.y, zoom);
    this.camera = { x: g.anchor.x - mid.x / zoomed.zoom, y: g.anchor.y - mid.y / zoomed.zoom, zoom: zoomed.zoom };
    this.events.onViewChange?.();
  }
}

function pressureOf(p: PointerInput): number {
  // Mouse e dedo não têm pressão real: usam o meio.
  return p.pointerType === 'pen' && p.pressure > 0 ? p.pressure : 0.5;
}

const distance = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
