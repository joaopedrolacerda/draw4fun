<script lang="ts">
  import { onMount } from 'svelte';
  import Icon, { type IconName } from './components/Icon.svelte';
  import BoardsPanel from './components/BoardsPanel.svelte';
  import DriveMenu from './components/DriveMenu.svelte';
  import LibraryPanel from './components/LibraryPanel.svelte';
  import ShareDialog from './components/ShareDialog.svelte';
  import StylePanel from './components/StylePanel.svelte';
  import DiagramDialog from './components/DiagramDialog.svelte';
  import { DriveApi } from './lib/drive/api';
  import { ServerAuth } from './lib/drive/auth';
  import { DriveController, localFlag, type DriveUiState } from './lib/drive/controller';
  import { Sharing } from './lib/drive/share';
  import { type BoardMeta, BoardStore, DEFAULT_WORKSPACE, FIRST_BOARD_NAME, type Workspace } from './lib/boards/store';
  import { initialCamera, worldToScreen, type Camera, type Vec } from './lib/camera';
  import { boardFromJson, isClipboard, loadCore, newBoard } from './lib/core';
  import { Editor, INK_COLORS, LABEL_FONT_SIZE, type PointerInput, type SelectionStyle, type TextRequest, type Tool } from './lib/editor';
  import type { BoardHost } from './lib/host';
  import { Renderer } from './lib/renderer';
  import { BACKGROUNDS, DEFAULT_BACKGROUND, displayInk, isDark, resolveBackground, tint } from './lib/background';
  import { DEFAULT_EXPORT } from './lib/exportImage';
  import { ACCEPTED_TYPES, loadImageFile, pickImageFiles, type LoadedImage } from './lib/images';
  import type { DiagramShape } from './lib/diagramShapes';
  import { BLANK_DIAGRAM, TEMPLATES, type DiagramInsert } from './lib/mermaid';
  import { BLANK_PLAIN } from './lib/plainDiagram';
  import { Autosaver, EmergencyBackup, type SaveStatus } from './lib/storage';
  import { DEFAULT_FONT_SIZE, FONT_FAMILY, LINE_HEIGHT, fontString, lineWidth, measureText, type TextSize } from './lib/text';

  /** Só dentro de outro programa (plugin do Obsidian): ele guarda o arquivo no lugar do navegador. */
  let { host }: { host?: BoardHost } = $props();

  const tools: { id: Tool; label: string; icon: IconName; key: string }[] = [
    { id: 'select', label: 'Seleção', icon: 'select', key: 'V' },
    { id: 'hand', label: 'Mão (arrastar a vista)', icon: 'hand', key: 'H' },
    { id: 'rectangle', label: 'Retângulo', icon: 'rectangle', key: 'R' },
    { id: 'arrow', label: 'Seta (gruda nas formas; Ctrl/Cmd desenha solta)', icon: 'arrow', key: 'A' },
    { id: 'figure', label: 'Boneco (clique ou arraste)', icon: 'figure', key: 'B' },
    { id: 'pencil', label: 'Lápis', icon: 'pencil', key: 'P' },
    { id: 'text', label: 'Texto', icon: 'text', key: 'T' },
    { id: 'eraser', label: 'Borracha', icon: 'eraser', key: 'E' },
  ];

  const statusText: Record<SaveStatus, string> = {
    saved: 'Salvo neste navegador',
    pending: 'Alterações pendentes',
    saving: 'Salvando…',
    error: 'Não foi possível salvar',
  };

  /** Caixa de texto aberta: o que está sendo digitado e onde. */
  interface TextEditing extends TextRequest {
    value: string;
    color: string;
    fontSize: number;
    /** Largura em que o texto quebra, se foi escolhida. */
    wrap: number | undefined;
  }

  let root: HTMLElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let textarea: HTMLTextAreaElement | undefined = $state();
  let tool = $state<Tool>('pencil');
  let color = $state<string>(INK_COLORS[0]);
  let camera = $state<Camera>({ x: 0, y: 0, zoom: 1 });
  let status = $state<SaveStatus>('saved');
  let notice = $state<string | null>(null);
  /** Aviso curto que some sozinho (por exemplo, "Copiado como PNG"). */
  let toast = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let spaceHeld = $state(false);
  let panning = $state(false);
  /** Quantos elementos estão selecionados (a barra mostra as ações de seleção quando há algum). */
  let selectedCount = $state(0);
  let editing = $state<TextEditing | null>(null);
  /** Cursor de redimensionar quando o mouse passa por uma alça. */
  let hoverCursor = $state<string | null>(null);
  let canUndo = $state(false);
  /** Sem ID de cliente configurado, o Drive fica escondido (veja o README). */
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || null;
  /** Dentro de um hospedeiro não há Drive: quem sincroniza é ele. */
  const driveAvailable = $derived(googleClientId !== null && !host);
  let driveState = $state<DriveUiState>('off');
  let driveDetail = $state<string | null>(null);
  let driveFolderUrl = $state<string | null>(null);
  let drive: DriveController | null = null;
  /** Há mudança que ainda não foi para o Drive. */
  let unsent = $state(false);
  /** Parado, com mudança esperando: precisa ficar visível, para ninguém achar que está salvo lá. */
  const driveStuck = $derived(
    driveAvailable && (driveState === 'needs-auth' || (unsent && (driveState === 'error' || driveState === 'offline'))),
  );
  let workspaces = $state.raw<Workspace[]>([]);
  let boards = $state.raw<BoardMeta[]>([]);
  let currentId = $state<string | null>(null);
  let boardsOpen = $state(false);
  let sharing = $state.raw<Sharing | null>(null);
  /** Quadro com a janela de compartilhar aberta. */
  let sharingId = $state<string | null>(null);
  const sharingBoard = $derived(boards.find((b) => b.id === sharingId));
  const currentBoard = $derived(boards.find((b) => b.id === currentId));
  let canRedo = $state(false);
  /** Painel de bibliotecas aberto. */
  let libraryOpen = $state(false);
  /** Aparência da seleção, para o painel de estilo. */
  let selectionStyle = $state.raw<SelectionStyle | null>(null);
  /** Painel de estilo à mostra quando há seleção. Em tela pequena começa fechado, para não cobrir o quadro. */
  let styleOpen = $state(window.innerWidth > 900);
  /** Janela de diagrama aberta: título, texto inicial e se o texto é simples ou Mermaid. */
  let diagram = $state<{ title: string; code: string; language: 'plain' | 'mermaid' } | null>(null);
  /** Submenu de diagrama aberto, posicionado embaixo do botão (fora da barra, que rola). */
  let diagramMenu = $state<{ left: number; top: number } | null>(null);
  /** Cor de fundo do quadro aberto. */
  let background = $state<string>(DEFAULT_BACKGROUND);
  /** Menu de fundo aberto, posicionado embaixo do botão. */
  let backgroundMenu = $state<{ left: number; top: number } | null>(null);

  let editor: Editor | null = null;
  let autosaver: Autosaver | null = null;
  /** Quadros deste navegador; `null` num hospedeiro ou se o navegador não deixa guardar. */
  let store: BoardStore | null = null;
  /** Onde cada quadro foi deixado (posição e zoom), enquanto a página está aberta. */
  const cameras = new Map<string, Camera>();
  let renderer = new Renderer(() => requestDraw());
  /** Trocando o quadro por um conteúdo que já está no arquivo: não é mudança a gravar. */
  let replacing = false;
  /** Cópia síncrona do desenho para quando a página sai (fechar, recarregar, ir para o Google). */
  const emergencyBackup = new EmergencyBackup();
  let fileInput: HTMLInputElement | undefined = $state();
  /** Último ponto do mouse sobre o quadro: é onde a imagem colada entra. */
  let lastPointer: Vec | null = null;
  const view = { width: 0, height: 0, dpr: 1 };
  let frame = 0;

  /** Medida de texto com a fonte de verdade. Com `wrap`, o texto quebra nessa largura. */
  function measure(value: string, fontSize: number, wrap?: number): TextSize {
    return measureText(value, fontSize, (line) => lineWidth(line, fontSize), wrap);
  }

  /** Embaixo do botão, sem sair do quadro (que não ocupa a janela toda dentro de um hospedeiro). */
  function menuPosition(button: HTMLElement, width: number): { left: number; top: number } {
    const r = button.getBoundingClientRect();
    const box = root?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, 0);
    return { left: Math.max(8, Math.min(r.left - box.left, box.width - width)), top: r.bottom - box.top + 8 };
  }

  function toggleDiagramMenu(e: MouseEvent): void {
    if (diagramMenu) {
      diagramMenu = null;
      return;
    }
    commitText();
    diagramMenu = menuPosition(e.currentTarget as HTMLElement, 268);
  }

  function openDiagram(title: string, code: string, language: 'plain' | 'mermaid' = 'mermaid'): void {
    diagramMenu = null;
    diagram = { title, code, language };
  }

  /** Põe o diagrama no centro da tela, já selecionado para mover ou redimensionar. */
  function insertDiagram(result: DiagramInsert): void {
    if (!editor) return;
    if (result.kind === 'shapes') editor.insertDiagram(result.shapes, center(), viewport(), measure, 0.8);
    else editor.insertImage(result.image, center(), viewport(), 0.8);
    tool = 'select';
    diagram = null;
    requestDraw();
  }

  function startMindMap(): void {
    if (!editor) return;
    commitText();
    tool = 'select';
    editor.addMindMap(center(), measure);
    showToast('Tab cria um ramo · Enter cria um irmão', 5000);
  }

  function insertFromLibrary(shapes: DiagramShape[]): void {
    if (!editor) return;
    commitText();
    editor.insertDiagram(shapes, center(), viewport(), measure, 0.5, true);
    tool = 'select';
  }

  /** Preenchimentos do painel: as tintas do quadro, bem claras, e um amarelo. */
  const FILL_COLORS = [...INK_COLORS.map((c) => tint(c, 0.75)), '#fdf0b8'];

  function syncStyle(): void {
    selectionStyle = editor?.selectionStyle ?? null;
  }

  function toggleBackgroundMenu(e: MouseEvent): void {
    if (backgroundMenu) {
      backgroundMenu = null;
      return;
    }
    commitText();
    backgroundMenu = menuPosition(e.currentTarget as HTMLElement, 188);
  }

  function chooseBackground(next: string): void {
    backgroundMenu = null;
    editor?.setBackground(next);
    syncBackground();
  }

  function syncBackground(): void {
    background = resolveBackground(editor?.background);
  }

  function onWindowPointerDown(e: PointerEvent): void {
    const target = targetOf(e);
    if (diagramMenu && !target?.closest('.diagram-menu, .diagram-button')) diagramMenu = null;
    if (backgroundMenu && !target?.closest('.background-menu, .background-button')) backgroundMenu = null;
  }

  function requestDraw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const ctx = canvas?.getContext('2d');
      if (!editor || !ctx) return;
      renderer.draw(ctx, editor.board, editor.camera, view.width, view.height, view.dpr, {
        selectedIds: editor.selectedIds,
        marquee: editor.marquee,
        bindTargets: editor.bindTargets,
        hiddenId: editing?.id ?? null,
      });
      camera = { ...editor.camera };
      panning = editor.isPanning;
    });
  }

  /**
   * Tamanho da tela. O `ResizeObserver` atualiza `view`, mas numa aba aberta em segundo
   * plano ele pode demorar a avisar: aí mede na hora, para nada ser posto com tamanho zero.
   */
  function viewport() {
    if ((view.width === 0 || view.height === 0) && canvas) {
      const rect = canvas.getBoundingClientRect();
      view.width = rect.width;
      view.height = rect.height;
    }
    return view;
  }

  function center() {
    const v = viewport();
    return { x: v.width / 2, y: v.height / 2 };
  }

  function selectTool(next: Tool): void {
    commitText();
    tool = next;
    if (editor) editor.tool = next;
    requestDraw();
  }

  function selectColor(next: string): void {
    color = next;
    if (!editor) return;
    editor.ink = { ...editor.ink, color: next };
    // Com algo selecionado, a cor vale também para o que já está desenhado.
    if (editor.setSelectionColor(next)) requestDraw();
  }

  function deleteSelected(): void {
    editor?.deleteSelected();
  }

  // --- Google Drive ------------------------------------------------------

  function startDrive(): void {
    if (!driveAvailable || !store) return;
    const auth = new ServerAuth();
    const back = auth.completeRedirect();
    if (back && !back.ok) notice = back.error;
    const api = new DriveApi((renew) => auth.token(renew));
    sharing = new Sharing(api);
    drive = new DriveController({
      auth,
      drive: api,
      store,
      flush: async () => {
        if (autosaver?.hasPending) await autosaver.flush();
      },
      connectedFlag: localFlag(),
      onState: (state, detail) => {
        driveState = state;
        driveDetail = detail ?? null;
        driveFolderUrl = drive?.folderUrl ?? null;
      },
    });
    void drive.start(back?.ok);
  }

  function openShare(id: string): void {
    commitText();
    boardsOpen = false;
    sharingId = id;
  }

  /** Arquivo do quadro no Drive, já com o que acabou de ser desenhado. */
  async function uploadedFile(id: string): Promise<string> {
    await drive?.syncNow();
    const file = (await store?.boards())?.find((b) => b.id === id)?.fileId;
    if (!file) throw new Error('O quadro ainda não foi para o Drive. Verifique a internet e tente de novo.');
    return file;
  }

  async function connectDrive(): Promise<void> {
    commitText();
    // A página vai para o Google e volta: grava o desenho antes de sair.
    if (editor && currentId) emergencyBackup.write(currentId, editor.board.toJson());
    await autosaver?.flush();
    void drive?.connect();
  }

  // --- Quadros e espaços ---------------------------------------------------

  const LAST_BOARD_KEY = 'draw4fun:quadro-aberto';

  /** Cada aba lembra o seu quadro; uma aba nova abre o último usado. */
  function rememberBoard(id: string): void {
    try {
      sessionStorage.setItem(LAST_BOARD_KEY, id);
      localStorage.setItem(LAST_BOARD_KEY, id);
    } catch {
      // Sem armazenamento: abre o mexido por último.
    }
  }
  function lastBoard(): string | null {
    try {
      return sessionStorage.getItem(LAST_BOARD_KEY) ?? localStorage.getItem(LAST_BOARD_KEY);
    } catch {
      return null;
    }
  }

  async function refreshBoards(): Promise<void> {
    if (!store) return;
    unsent = await store.hasUnsent();
    workspaces = await store.workspaces();
    // Por último e sem espera depois: a checagem abaixo precisa da lista mais nova.
    boards = await store.boards();
    // O quadro aberto foi para a lixeira (por aqui, em outra aba ou no Drive).
    if (currentId && !switching && currentBoard?.deletedAt !== null) await openAnother();
  }

  /** Põe na tela um conteúdo que já está guardado, sem marcar como mudança. */
  function showBoard(board: ReturnType<typeof newBoard>, id: string): void {
    if (!editor) return;
    if (currentId) cameras.set(currentId, { ...editor.camera });
    editing = null;
    renderer = new Renderer(() => requestDraw());
    replacing = true;
    try {
      editor.replaceBoard(board);
    } finally {
      replacing = false;
    }
    editor.camera = cameras.get(id) ?? initialCamera();
    currentId = id;
    rememberBoard(id);
    requestDraw();
  }

  let switching = false;

  /** Troca o quadro aberto. Devolve `false` se ele não pôde ser lido (e nada muda). */
  async function openBoardById(id: string): Promise<boolean> {
    if (!store || !editor || switching) return false;
    if (id === currentId) return true;
    switching = true;
    try {
      commitText();
      const content = await store.content(id);
      if (!content) return false;
      const board = openBoard(content.json);
      // O que foi desenhado até este instante é do quadro que está saindo.
      while (autosaver?.hasPending) await autosaver.flush();
      if (status === 'error') {
        board.free();
        notice = 'O quadro atual não pôde ser salvo, então não trocamos de quadro.';
        return false;
      }
      showBoard(board, id);
      return true;
    } catch (err) {
      console.error(err);
      notice = 'Este quadro não pôde ser aberto. O arquivo dele não foi alterado.';
      return false;
    } finally {
      switching = false;
    }
  }

  /** O aberto deixou de existir: abre o mexido por último, ou um novo. */
  async function openAnother(): Promise<void> {
    for (const b of boards) {
      if (b.deletedAt === null && b.id !== currentId && (await openBoardById(b.id))) return;
    }
    if (store) await openBoardById((await store.createBoard(DEFAULT_WORKSPACE, FIRST_BOARD_NAME)).id);
  }

  /** Mudança na lista: faz, e manda para o Drive. */
  async function changeBoards(run: (s: BoardStore) => Promise<unknown>): Promise<void> {
    if (!store) return;
    try {
      await run(store);
      drive?.localChange();
    } catch (err) {
      console.error(err);
      notice = 'Não foi possível guardar essa mudança neste navegador.';
    }
  }

  async function createBoard(workspaceId: string): Promise<void> {
    await changeBoards(async (s) => {
      const names = new Set(boards.map((b) => b.name));
      let name = 'Novo quadro';
      for (let n = 2; names.has(name); n++) name = `Novo quadro ${n}`;
      await openBoardById((await s.createBoard(workspaceId, name)).id);
    });
  }

  async function createWorkspace(): Promise<string> {
    let id = '';
    await changeBoards(async (s) => {
      id = (await s.createWorkspace('Novo espaço')).id;
      await refreshBoards();
    });
    return id;
  }

  async function duplicateBoard(id: string): Promise<void> {
    if (id === currentId) {
      commitText();
      await autosaver?.flush();
    }
    await changeBoards(async (s) => openBoardById((await s.duplicateBoard(id)).id));
  }

  async function deleteWorkspace(id: string): Promise<void> {
    await changeBoards(async (s) => {
      if (!(await s.deleteWorkspace(id))) notice = 'Só dá para apagar um espaço vazio. Mova ou apague os quadros dele antes.';
    });
  }

  /** Outra aba ou o Drive mudou o quadro aberto: junta com o que está na tela. */
  async function mergeStored(id: string): Promise<void> {
    const content = await store?.content(id);
    if (!content?.json || !editor || id !== currentId) return;
    replacing = true;
    try {
      editor.mergeRemote(content.json);
    } catch (err) {
      console.error(err);
    } finally {
      replacing = false;
    }
  }

  // --- Imagens -----------------------------------------------------------

  /** Põe as imagens no quadro a partir de `at` (tela); várias de uma vez ficam em cascata. */
  async function addImages(files: File[], at: Vec): Promise<void> {
    if (!editor || files.length === 0) return;
    commitText();
    for (const [i, file] of files.entries()) {
      try {
        const image = await loadImageFile(file);
        tool = 'select';
        editor.insertImage(image, { x: at.x + i * 24, y: at.y + i * 24 }, viewport());
      } catch (err) {
        console.error(err);
        notice = err instanceof Error ? err.message : 'Não foi possível abrir a imagem.';
      }
    }
  }

  function onFilesChosen(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    void addImages(pickImageFiles(input.files), center());
    input.value = '';
  }

  // --- Copiar, recortar e colar -----------------------------------------

  /** Alvo de verdade do evento: visto de fora de um Shadow DOM, `e.target` seria só a casca. */
  const targetOf = (e: Event): Element | null => (e.composedPath()[0] ?? e.target) as Element | null;

  // Pelo nome, e não por `instanceof`: em outra janela do hospedeiro as classes são outras.
  const isTyping = (e: Event): boolean => ['INPUT', 'TEXTAREA'].includes(targetOf(e)?.tagName ?? '');

  /** Evento de outra parte do hospedeiro, ou de um campo de texto: não é com o quadro. */
  const notOurs = (e: Event): boolean => isTyping(e) || (host !== undefined && !host.accepts(e));

  /** Marca que o evento `copy` gravou o conteúdo (ver `copyByKey`). */
  let copiedByEvent = false;

  function onCopy(e: ClipboardEvent): void {
    if (notOurs(e) || !hasSelection() || !e.clipboardData || !editor) return;
    const json = editor.copySelection();
    if (!json) return;
    e.clipboardData.setData('text/plain', json);
    e.preventDefault();
    copiedByEvent = true;
  }

  function onCut(e: ClipboardEvent): void {
    if (notOurs(e) || !hasSelection() || !e.clipboardData || !editor) return;
    const json = editor.cutSelection();
    if (!json) return;
    e.clipboardData.setData('text/plain', json);
    e.preventDefault();
  }

  /**
   * Colar: imagem vira imagem; conteúdo copiado do draw4fun vira cópia dos elementos;
   * qualquer outro texto vira um elemento de texto.
   */
  function onPaste(e: ClipboardEvent): void {
    if (notOurs(e) || !editor) return;
    const files = pickImageFiles(e.clipboardData?.files);
    if (files.length > 0) {
      e.preventDefault();
      void addImages(files, lastPointer ?? center());
      return;
    }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text.trim().length === 0) return;
    e.preventDefault();
    commitText();
    try {
      const inserted = isClipboard(text)
        ? editor.paste(text, lastPointer).length > 0
        : editor.pasteText(text, lastPointer ?? center(), measure(text, editor.fontSize)) !== null;
      if (inserted) tool = 'select';
    } catch (err) {
      console.error(err);
      notice = 'Não foi possível colar esse conteúdo.';
    }
  }

  /**
   * Ctrl/Cmd+C e +X tratados na tecla, porque o Safari nem sempre dispara o evento `copy`
   * quando não há texto selecionado na página. Primeiro pede ao navegador o comando de
   * copiar, que dispara `onCopy` na hora; se ele não vier, grava pela API de área de
   * transferência. Recortar é copiar e depois apagar.
   */
  function copyByKey(cut: boolean): boolean {
    if (!editor || !hasSelection()) return false;
    const json = editor.copySelection();
    if (!json) return false;
    copiedByEvent = false;
    try {
      (root?.ownerDocument ?? document).execCommand('copy');
    } catch {
      // Navegador sem o comando: segue para a API.
    }
    if (!copiedByEvent) {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(json).catch((err: unknown) => {
          console.error(err);
          notice = 'O navegador não deixou copiar.';
        });
      } else {
        notice = 'O navegador não deixou copiar.';
      }
    }
    if (cut) editor.deleteSelected();
    return true;
  }

  function undo(): void {
    commitText();
    editor?.undo();
  }

  function redo(): void {
    commitText();
    editor?.redo();
  }

  function hasSelection(): boolean {
    return (editor?.selectedIds.length ?? 0) > 0;
  }

  function showToast(message: string, ms = 2000): void {
    toast = message;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), ms);
  }

  /**
   * Copia os selecionados como imagem PNG (fundo branco, 2x). A imagem vai para a área de
   * transferência como promessa, dentro do clique: o Safari só aceita assim.
   */
  async function copySelectionAsPng(): Promise<void> {
    commitText();
    const ids = editor ? [...editor.selectedIds] : [];
    if (!editor || ids.length === 0) return;
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      notice = 'Este navegador não deixa copiar imagens.';
      return;
    }
    try {
      const png = renderer.renderToPng(editor.board, ids, { ...DEFAULT_EXPORT, background });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      showToast('Copiado como PNG');
    } catch (err) {
      console.error(err);
      notice = 'O navegador não deixou copiar a imagem.';
    }
  }

  function duplicateSelected(): void {
    if (editor && editor.duplicateSelection().length > 0) tool = 'select';
  }

  function onDragOver(e: DragEvent): void {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
    }
  }

  function onDrop(e: DragEvent): void {
    const files = pickImageFiles(e.dataTransfer?.files);
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = canvas?.getBoundingClientRect();
    void addImages(files, { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) });
  }

  // --- Texto -------------------------------------------------------------

  function openText(request: TextRequest): void {
    if (!editor) return;
    const id = request.id;
    editing = {
      ...request,
      value: id ? (editor.board.text(id) ?? editor.board.label(id) ?? '') : '',
      color: id ? (editor.board.strokeColor(id) ?? color) : color,
      fontSize: id ? (editor.board.fontSize(id) ?? editor.board.labelFontSize(id) ?? LABEL_FONT_SIZE) : editor.fontSize,
      wrap: id ? editor.board.wrapWidth(id) : undefined,
    };
    requestDraw();
    // Espera o clique terminar: senão o navegador devolve o foco ao canvas e a caixa fecha na hora.
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.select();
    });
  }

  function commitText(): void {
    const current = editing;
    if (!current || !editor) return;
    editing = null;
    editor.commitText({ id: current.id, world: current.world }, current.value, measure(current.value, current.fontSize, current.wrap));
    requestDraw();
  }

  function onTextKeyDown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    const idea = editing?.id !== undefined && (editor?.board.isMind(editing.id) ?? false);
    if (idea && e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      commitText();
      editor?.addIdea('child');
      return;
    }
    // Ideias e textos de linha são curtos: Enter grava, e Shift+Enter quebra a linha.
    const short = idea || editing?.centered;
    if (e.key === 'Escape' || (short && e.key === 'Enter' && !e.shiftKey) || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      commitText();
    }
  }

  const textBox = $derived.by(() => {
    if (!editing) return null;
    const at = worldToScreen(camera, editing.world.x, editing.world.y);
    const size = measure(editing.value || ' ', editing.fontSize, editing.wrap);
    const fontPx = editing.fontSize * camera.zoom;
    // Sobra para o cursor; com largura fixa, a mesma folga da quebra, para as linhas baterem.
    const room = editing.wrap === undefined ? fontPx : 1;
    return {
      left: editing.centered ? at.x - (size.width * camera.zoom + room) / 2 : at.x,
      top: editing.centered ? at.y - (size.height * camera.zoom) / 2 : at.y,
      width: size.width * camera.zoom + room,
      height: size.height * camera.zoom,
      fontPx,
    };
  });

  // --- Ponteiro, rodinha e teclado ---------------------------------------

  function toInput(e: PointerEvent): PointerInput {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return {
      id: e.pointerId,
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pressure,
      button: e.button,
      pointerType: e.pointerType,
      shift: e.shiftKey,
      mod: e.ctrlKey || e.metaKey,
    };
  }

  function onPointerDown(e: PointerEvent): void {
    if (editing) {
      // Clicar fora da caixa de texto só grava o texto; não começa outra coisa.
      commitText();
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    editor?.pointerDown(toInput(e));
    requestDraw();
  }

  function onPointerMove(e: PointerEvent): void {
    if (!editor) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    lastPointer = { x: e.clientX - box.left, y: e.clientY - box.top };
    if (e.buttons === 0 && e.pointerType === 'mouse') {
      hoverCursor = editor.cursorAt(lastPointer.x, lastPointer.y);
      if (editor.hover(lastPointer.x, lastPointer.y, e.ctrlKey || e.metaKey)) requestDraw();
    }
    // Eventos agrupados pelo navegador: sem eles, o traço livre fica com cantos.
    const target = e.currentTarget as HTMLElement;
    const events = e.getCoalescedEvents?.() ?? [e];
    const rect = target.getBoundingClientRect();
    for (const ev of events.length > 0 ? events : [e]) {
      editor.pointerMove({
        id: ev.pointerId,
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
        pressure: ev.pressure,
        button: e.button,
        pointerType: ev.pointerType,
        shift: e.shiftKey,
        mod: e.ctrlKey || e.metaKey,
      });
    }
  }

  function onPointerUp(e: PointerEvent): void {
    editor?.pointerUp(toInput(e));
    requestDraw();
  }

  function onDoubleClick(e: MouseEvent): void {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    editor?.doubleClick(e.clientX - rect.left, e.clientY - rect.top);
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (!editor) return;
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    editor.wheel(e.clientX - rect.left, e.clientY - rect.top, e.deltaX * scale, e.deltaY * scale, e.ctrlKey || e.metaKey);
  }

  const shortcuts: Record<string, Tool> = {
    v: 'select',
    h: 'hand',
    r: 'rectangle',
    a: 'arrow',
    b: 'figure',
    p: 'pencil',
    t: 'text',
    e: 'eraser',
    '1': 'select',
    '2': 'hand',
    '3': 'rectangle',
    '4': 'arrow',
    '5': 'figure',
    '6': 'pencil',
    '7': 'text',
    '8': 'eraser',
  };

  function onKeyDown(e: KeyboardEvent): void {
    if (notOurs(e) || diagram) return;
    if ((diagramMenu || backgroundMenu) && e.key === 'Escape') {
      diagramMenu = null;
      backgroundMenu = null;
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const onButton = targetOf(e)?.matches('button:focus-visible') ?? false;
    if (e.code === 'Space') {
      e.preventDefault();
      spaceHeld = true;
      if (editor) editor.spaceHeld = true;
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelection()) {
      e.preventDefault();
      deleteSelected();
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (mod && !e.shiftKey && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'x')) {
      if (copyByKey(e.key.toLowerCase() === 'x')) e.preventDefault();
    } else if (e.shiftKey && e.altKey && e.code === 'KeyC' && hasSelection()) {
      // Shift+Alt+C (no Mac, Alt+Shift+C escreve "Ç": por isso o código da tecla).
      e.preventDefault();
      void copySelectionAsPng();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      commitText();
      tool = 'select';
      editor?.selectAll();
    } else if (mod && e.key.toLowerCase() === 'd' && hasSelection()) {
      e.preventDefault();
      duplicateSelected();
    } else if (e.key === 'Escape') {
      editor?.select(null);
    } else if (onButton && (e.key === 'Enter' || e.key === 'Tab')) {
      // Quem navega pelos botões com o teclado precisa dessas teclas.
      return;
    } else if (!mod && !e.shiftKey && e.key === 'Tab' && editor?.addIdea('child')) {
      e.preventDefault();
    } else if (!mod && e.key === 'Enter' && (editor?.addIdea('sibling') || editor?.editSelected())) {
      e.preventDefault();
    } else if (e.key === 'F2' && editor?.editSelected()) {
      e.preventDefault();
    } else if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      editor?.zoomBy(1.2, center());
    } else if (mod && e.key === '-') {
      e.preventDefault();
      editor?.zoomBy(1 / 1.2, center());
    } else if (mod && e.key === '0') {
      e.preventDefault();
      editor?.resetZoom(center());
    } else if (!mod && !e.altKey) {
      const next = shortcuts[e.key.toLowerCase()];
      if (next) selectTool(next);
    }
  }

  function onKeyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      spaceHeld = false;
      if (editor) editor.spaceHeld = false;
    }
  }

  // --- Para o hospedeiro ---------------------------------------------------

  /** Grava no quadro o texto que ainda está sendo digitado. */
  export function commit(): void {
    commitText();
  }

  /** O quadro em JSON, ou `null` se ainda não abriu. */
  export function snapshot(): string | null {
    return editor?.board.toJson() ?? null;
  }

  /**
   * O arquivo mudou por fora. `merge` junta com o que está na tela (há mudança não gravada);
   * `replace` passa a mostrar o arquivo. Lança erro se o conteúdo não puder ser lido.
   */
  export function applyExternal(json: string, mode: 'replace' | 'merge'): void {
    if (!editor) return; // ainda carregando: `host.load()` já vai trazer o conteúdo novo
    if (mode === 'merge') {
      editor.mergeRemote(json);
      return;
    }
    const board = openBoard(json);
    editing = null;
    renderer = new Renderer(() => requestDraw());
    replacing = true;
    try {
      editor.replaceBoard(board);
    } finally {
      replacing = false;
    }
  }

  /** Tecla entregue pelo hospedeiro. Se o quadro usou, chama `preventDefault`. */
  export function handleKey(e: KeyboardEvent): void {
    onKeyDown(e);
  }

  export function focus(): void {
    root?.focus({ preventScroll: true });
  }

  const openBoard = (json: string) => (json.trim() === '' ? newBoard() : boardFromJson(json));

  /** Agenda a gravação: no arquivo do hospedeiro ou neste navegador. */
  function persist(): void {
    if (replacing) return;
    if (host) host.onChange();
    else autosaver?.schedule();
  }

  onMount(() => {
    // A janela de verdade do quadro: o hospedeiro pode abrir abas em janelas separadas.
    const win = root?.ownerDocument.defaultView ?? window;
    let disposed = false;

    const resize = () => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      view.width = rect.width;
      view.height = rect.height;
      view.dpr = win.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * view.dpr);
      canvas.height = Math.round(rect.height * view.dpr);
      requestDraw();
    };
    const observer = new ResizeObserver(resize);
    if (canvas) observer.observe(canvas);

    const flush = () => {
      commitText();
      const id = currentId;
      if (!autosaver?.hasPending || !editor || !id) return;
      // Gravação síncrona primeiro: o navegador pode cortar a do IndexedDB no fechamento.
      emergencyBackup.write(id, editor.board.toJson());
      void autosaver.flush().then(() => {
        if (!autosaver?.hasPending && status === 'saved') emergencyBackup.clear(id);
      });
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        flush();
        drive?.hurry();
      } else void drive?.syncNow();
    };
    const syncDrive = () => void drive?.syncNow();
    win.addEventListener('pointerdown', onWindowPointerDown);
    // No hospedeiro as teclas chegam por `handleKey`, na ordem de prioridade dele.
    if (!host) win.addEventListener('keydown', onKeyDown);
    win.addEventListener('keyup', onKeyUp);
    win.addEventListener('copy', onCopy);
    win.addEventListener('cut', onCut);
    win.addEventListener('paste', onPaste);
    window.addEventListener('focus', syncDrive);
    window.addEventListener('online', syncDrive);
    const stopGesture = (e: Event) => e.preventDefault();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    // Safari no iPad: sem isso, a pinça dá zoom na página em vez do canvas.
    document.addEventListener('gesturestart', stopGesture);

    /** Junta aos quadros as cópias de emergência de fechamentos com mudança pendente. */
    const rescue = async (s: BoardStore) => {
      for (const { boardId, json } of emergencyBackup.readAll()) {
        try {
          if (await s.content(boardId)) await s.save(boardId, json);
          else await s.createBoard(DEFAULT_WORKSPACE, 'Quadro recuperado', json);
        } catch (err) {
          console.error(err);
          await s.keepCopy(json);
        }
        emergencyBackup.clear(boardId);
      }
    };

    /** O último quadro aberto que der para ler; se nenhum der, um novo. */
    const loadSaved = async () => {
      const s = new BoardStore({
        onBlocked: () => (notice = 'O draw4fun foi atualizado. Feche as outras abas dele para continuar.'),
      });
      try {
        await rescue(s);
        const wanted = lastBoard();
        const live = (await s.boards()).filter((b) => b.deletedAt === null);
        live.sort((a, b) => Number(b.id === wanted) - Number(a.id === wanted));
        let opened: { id: string; board: ReturnType<typeof newBoard> } | null = null;
        for (const b of live) {
          try {
            opened = { id: b.id, board: openBoard((await s.content(b.id))?.json ?? '') };
            break;
          } catch (err) {
            // Fica guardado como está; só não abre.
            notice = `O quadro "${b.name}" não pôde ser aberto. O conteúdo dele não foi alterado.`;
            console.error(err);
          }
        }
        opened ??= { id: (await s.createBoard(DEFAULT_WORKSPACE, FIRST_BOARD_NAME)).id, board: newBoard() };
        store = s;
        currentId = opened.id;
        rememberBoard(opened.id);
        // Pede ao navegador para não apagar os quadros quando faltar espaço.
        void navigator.storage?.persist?.().catch(() => {});
        return opened.board;
      } catch (err) {
        s.close();
        notice = 'Este navegador não deixou salvar desenhos. O que você fizer agora não vai ficar guardado.';
        console.error(err);
        return newBoard();
      }
    };

    (async () => {
      // A fonte precisa estar carregada antes de medir ou desenhar texto.
      await Promise.all([loadCore(), document.fonts.load(fontString(DEFAULT_FONT_SIZE)).catch(() => [])]);
      if (disposed) return;
      let board: ReturnType<typeof newBoard>;
      if (host) {
        try {
          board = openBoard(host.load());
        } catch (err) {
          host.onUnreadable(err);
          return;
        }
      } else {
        board = await loadSaved();
      }
      if (disposed) {
        board.free();
        return;
      }
      editor = new Editor(board, {
        onDocumentChange: () => {
          syncBackground();
          syncStyle();
          requestDraw();
          persist();
          canUndo = editor?.canUndo ?? false;
          canRedo = editor?.canRedo ?? false;
          if (!replacing) drive?.localChange();
        },
        onRemoteChange: () => {
          syncBackground();
          requestDraw();
          persist();
        },
        onViewChange: requestDraw,
        onSelectionChange: (ids) => {
          selectedCount = ids.length;
          syncStyle();
          requestDraw();
        },
        onTextRequest: openText,
      });
      editor.measure = measure;
      editor.tool = tool;
      editor.ink = { ...editor.ink, color };
      syncBackground();
      if (store) {
        const s = store;
        autosaver = new Autosaver(
          { save: (json) => (currentId ? s.save(currentId, json) : Promise.resolve()) },
          () => editor?.board.toJson() ?? '',
          (next) => (status = next),
        );
        s.subscribe(({ contentId }) => {
          void refreshBoards().catch((err: unknown) => console.error(err));
          if (contentId && contentId === currentId) void mergeStored(contentId);
        });
        await refreshBoards();
      }
      requestDraw();
      startDrive();
    })();

    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      document.removeEventListener('gesturestart', stopGesture);
      window.removeEventListener('focus', syncDrive);
      window.removeEventListener('online', syncDrive);
      drive?.dispose();
      const closing = store;
      win.removeEventListener('pointerdown', onWindowPointerDown);
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('copy', onCopy);
      win.removeEventListener('cut', onCut);
      win.removeEventListener('paste', onPaste);
      flush();
      void autosaver?.flush().finally(() => closing?.close());
      if (host) {
        // A página continua aberta: devolve a memória do quadro.
        cancelAnimationFrame(frame);
        editor?.board.free();
        editor = null;
      }
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- Focável só no hospedeiro, para clicar no quadro tirar o cursor da nota ao lado. -->
<main bind:this={root} tabindex={host ? -1 : undefined} ondragover={onDragOver} ondrop={onDrop}>
  <canvas
    bind:this={canvas}
    class="tool-{tool}"
    class:pan={tool === 'hand' || spaceHeld}
    class:panning
    style:cursor={hoverCursor}
    aria-label="Quadro de desenho"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    ondblclick={onDoubleClick}
    onwheel={onWheel}
    onpointerleave={() => (lastPointer = null)}
    oncontextmenu={(e) => e.preventDefault()}
  ></canvas>

  {#if editing && textBox}
    <textarea
      bind:this={textarea}
      bind:value={editing.value}
      class="text-editor"
      class:centered={editing.centered}
      class:wrapped={editing.wrap !== undefined}
      aria-label="Texto"
      spellcheck="false"
      autocapitalize="sentences"
      wrap={editing.wrap === undefined ? 'off' : 'soft'}
      style:left="{textBox.left}px"
      style:top="{textBox.top}px"
      style:width="{textBox.width}px"
      style:height="{textBox.height}px"
      style:font-size="{textBox.fontPx}px"
      style:line-height={LINE_HEIGHT}
      style:font-family={FONT_FAMILY}
      style:color={displayInk(editing.color, background)}
      onblur={commitText}
      onkeydown={onTextKeyDown}
    ></textarea>
  {/if}

  <div class="toolbar" role="toolbar" aria-label="Ferramentas">
    {#each tools as t (t.id)}
      <button
        class="tool"
        class:active={tool === t.id}
        aria-pressed={tool === t.id}
        aria-label={t.label}
        title="{t.label} — {t.key}"
        onclick={() => selectTool(t.id)}
      >
        <Icon name={t.icon} />
      </button>
    {/each}
    <button
      class="tool diagram-button"
      class:active={diagramMenu !== null}
      aria-label="Diagrama (Mermaid)"
      aria-haspopup="menu"
      aria-expanded={diagramMenu !== null}
      title="Diagrama (Mermaid)"
      onclick={toggleDiagramMenu}
    >
      <Icon name="diagram" />
    </button>
    <button class="tool" aria-label="Mapa mental" title="Mapa mental" onclick={startMindMap}>
      <Icon name="mindmap" />
    </button>
    <button
      class="tool"
      class:active={libraryOpen}
      aria-label="Bibliotecas"
      aria-expanded={libraryOpen}
      title="Bibliotecas do Excalidraw"
      onclick={() => (libraryOpen = !libraryOpen)}
    >
      <Icon name="library" />
    </button>
    <button class="tool" aria-label="Inserir imagem" title="Inserir imagem (ou cole com Ctrl+V)" onclick={() => fileInput?.click()}>
      <Icon name="image" />
    </button>
    <input
      bind:this={fileInput}
      type="file"
      accept={ACCEPTED_TYPES.join(',')}
      multiple
      hidden
      onchange={onFilesChosen}
    />
    <span class="divider" aria-hidden="true"></span>
    {#each INK_COLORS as c (c)}
      <button
        class="swatch"
        class:active={color === c}
        aria-pressed={color === c}
        aria-label="Cor {c}"
        style:--swatch={displayInk(c, background)}
        onclick={() => selectColor(c)}
      ></button>
    {/each}
    <span class="divider" aria-hidden="true"></span>
    <button
      class="tool background-button"
      class:active={backgroundMenu !== null}
      aria-label="Cor do fundo"
      aria-haspopup="menu"
      aria-expanded={backgroundMenu !== null}
      title="Cor do fundo"
      onclick={toggleBackgroundMenu}
    >
      <span class="background-chip" style:--chip={background}></span>
    </button>
  </div>

  {#if selectedCount > 0}
    <div class="selection-bar" role="toolbar" aria-label="Seleção">
      <button
        class="tool"
        class:active={styleOpen}
        aria-pressed={styleOpen}
        aria-label="Estilo"
        title="Cores, traço, cantos e camadas"
        onclick={() => ((styleOpen = !styleOpen), (boardsOpen = false))}
      >
        <Icon name="style" />
      </button>
      <button class="tool" aria-label="Copiar como PNG" title="Copiar como PNG — Shift+Alt+C" onclick={copySelectionAsPng}>
        <Icon name="copyImage" />
      </button>
      <button class="tool" aria-label="Duplicar seleção" title="Duplicar — Ctrl+D" onclick={duplicateSelected}>
        <Icon name="duplicate" />
      </button>
      <button class="tool danger" aria-label="Apagar seleção" title="Apagar — Delete" onclick={deleteSelected}>
        <Icon name="trash" />
      </button>
    </div>
  {/if}

  {#if selectionStyle && styleOpen && !boardsOpen}
    <StylePanel
      style={selectionStyle}
      inks={INK_COLORS}
      fills={FILL_COLORS}
      show={(c) => displayInk(c, background)}
      onColor={selectColor}
      onFill={(c) => editor?.restyle((b, id) => b.setFill(id, c ?? undefined))}
      onWidth={(w) => editor?.restyle((b, id) => b.setStrokeWidth(id, w))}
      onDash={(d) => editor?.restyle((b, id) => b.setDash(id, d))}
      onRoughness={(r) => editor?.restyle((b, id) => b.setRoughness(id, r))}
      onRounded={(r) => editor?.restyle((b, id) => b.setRounded(id, r))}
      onHead={(h) => editor?.restyle((b, id) => b.setHead(id, h))}
      onOpacity={(o, done) => editor?.restyle((b, id) => b.setOpacity(id, o), done)}
      onLayer={(to) => editor?.moveLayer(to)}
    />
  {/if}

  <div class="zoom" aria-label="Zoom">
    <button title="Diminuir zoom — Ctrl −" onclick={() => editor?.zoomBy(1 / 1.2, center())}>
      <Icon name="minus" size={16} />
    </button>
    <button class="percent" title="Voltar para 100% — Ctrl 0" onclick={() => editor?.resetZoom(center())}>
      {Math.round(camera.zoom * 100)}%
    </button>
    <button title="Aumentar zoom — Ctrl +" onclick={() => editor?.zoomBy(1.2, center())}>
      <Icon name="plus" size={16} />
    </button>
  </div>

  {#if !host && currentBoard}
    <div class="board-bar">
      <button
        class="boards-button"
        aria-label="Quadros"
        aria-expanded={boardsOpen}
        title="Quadros e espaços"
        onclick={() => (boardsOpen = !boardsOpen)}
      >
        <Icon name="menu" size={18} />
        <span>{currentBoard.name}</span>
      </button>
      {#if driveAvailable}
        <button class="share-button" aria-label="Compartilhar" title="Compartilhar este quadro" onclick={() => openShare(currentBoard.id)}>
          <Icon name="share" size={18} />
        </button>
      {/if}
    </div>
    {#if boardsOpen}
      <BoardsPanel
        {workspaces}
        {boards}
        {currentId}
        onOpen={(id) => void openBoardById(id)}
        onCreateBoard={(ws) => void createBoard(ws)}
        onCreateWorkspace={createWorkspace}
        onRenameBoard={(id, name) => void changeBoards((s) => s.renameBoard(id, name))}
        onRenameWorkspace={(id, name) => void changeBoards((s) => s.renameWorkspace(id, name))}
        onMove={(id, ws) => void changeBoards((s) => s.moveBoard(id, ws))}
        onDuplicate={(id) => void duplicateBoard(id)}
        onShare={driveAvailable ? openShare : undefined}
        onTrash={(id) => void changeBoards((s) => s.trashBoard(id))}
        onRestore={(id) => void changeBoards((s) => s.restoreBoard(id))}
        onDeleteWorkspace={(id) => void deleteWorkspace(id)}
        onClose={() => (boardsOpen = false)}
      />
    {/if}
  {/if}

  {#if driveStuck}
    <div class="notice stuck" role="alert">
      <span>
        {#if driveState === 'offline'}
          Sem internet. Suas mudanças estão guardadas neste navegador e vão para o Drive quando a conexão voltar.
        {:else if driveState === 'needs-auth'}
          O Drive parou de receber suas mudanças. Elas estão guardadas só neste navegador.
        {:else}
          Suas mudanças ainda não foram para o Drive. {driveDetail ?? ''}
        {/if}
      </span>
      {#if driveState === 'needs-auth'}
        <button onclick={() => void connectDrive()}>Reconectar</button>
      {:else}
        <button onclick={() => void drive?.syncNow()}>Tentar agora</button>
      {/if}
    </div>
  {/if}

  {#if driveAvailable}
    <DriveMenu
      status={driveState}
      detail={driveDetail}
      folderUrl={driveFolderUrl}
      onConnect={connectDrive}
      onSync={() => void drive?.syncNow()}
      onDisconnect={() => void drive?.disconnect()}
    />
  {/if}

  <div class="history" aria-label="Histórico">
    <button title="Desfazer — Ctrl+Z" aria-label="Desfazer" disabled={!canUndo} onclick={undo}>
      <Icon name="undo" size={18} />
    </button>
    <button title="Refazer — Ctrl+Shift+Z" aria-label="Refazer" disabled={!canRedo} onclick={redo}>
      <Icon name="redo" size={18} />
    </button>
  </div>

  {#if toast}
    <p class="toast" role="status">{toast}</p>
  {/if}

  {#if !host}
    <p class="status" class:error={status === 'error'} class:on-dark={isDark(background)} aria-live="polite">{statusText[status]}</p>
  {/if}

  {#if diagramMenu}
    <div class="diagram-menu" role="menu" aria-label="Diagrama" style:left="{diagramMenu.left}px" style:top="{diagramMenu.top}px">
      <button role="menuitem" onclick={() => openDiagram('Diagrama em texto simples', BLANK_PLAIN, 'plain')}>
        <strong>Escrever em texto simples</strong>
        <span>Um passo por linha, sem código</span>
      </button>
      <button role="menuitem" onclick={() => openDiagram('Diagrama em Mermaid', BLANK_DIAGRAM)}>
        <strong>Escrever em Mermaid</strong>
        <span>Começar do zero</span>
      </button>
      <p class="menu-title">Modelos</p>
      {#each TEMPLATES as t (t.id)}
        <button role="menuitem" onclick={() => openDiagram(t.label, t.code)}>
          <strong>{t.label}</strong>
          <span>{t.description}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if backgroundMenu}
    <div
      class="background-menu"
      role="menu"
      aria-label="Cor do fundo"
      style:left="{backgroundMenu.left}px"
      style:top="{backgroundMenu.top}px"
    >
      <p class="menu-title">Fundo</p>
      {#each BACKGROUNDS as b (b.color)}
        <button
          role="menuitemradio"
          aria-checked={background === b.color}
          class:active={background === b.color}
          onclick={() => chooseBackground(b.color)}
        >
          <span class="background-chip" style:--chip={b.color}></span>
          {b.label}
        </button>
      {/each}
    </div>
  {/if}

  {#if libraryOpen}
    <LibraryPanel onInsert={insertFromLibrary} onClose={() => (libraryOpen = false)} />
  {/if}

  {#if diagram}
    <DiagramDialog title={diagram.title} initialCode={diagram.code} initialLanguage={diagram.language} onInsert={insertDiagram} onClose={() => (diagram = null)} />
  {/if}

  {#if sharingBoard && sharing}
    <ShareDialog
      name={sharingBoard.name}
      connected={driveState !== 'off' && driveState !== 'connecting' && driveState !== 'needs-auth'}
      {sharing}
      file={() => uploadedFile(sharingBoard.id)}
      onConnect={() => void connectDrive()}
      onClose={() => (sharingId = null)}
    />
  {/if}

  {#if notice}
    <div class="notice" role="alert">
      <span>{notice}</span>
      <button onclick={() => (notice = null)}>Entendi</button>
    </div>
  {/if}
</main>

<style>
  main {
    outline: none;
    position: relative;
    width: 100%;
    height: 100%;
  }

  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    touch-action: none;
    cursor: crosshair;
  }

  canvas.tool-select {
    cursor: default;
  }

  canvas.tool-text {
    cursor: text;
  }

  canvas.tool-eraser {
    cursor:
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E%3Ccircle cx='10' cy='10' r='8' fill='white' fill-opacity='.6' stroke='%231f2933' stroke-width='1.5'/%3E%3C/svg%3E")
        10 10,
      cell;
  }

  canvas.pan {
    cursor: grab;
  }

  canvas.panning {
    cursor: grabbing;
  }

  .text-editor {
    position: absolute;
    margin: 0;
    padding: 0;
    border: 0;
    outline: 1px dashed var(--accent);
    outline-offset: 4px;
    background: transparent;
    resize: none;
    overflow: hidden;
    white-space: pre;
    min-width: 1ch;
  }

  .text-editor.wrapped {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .text-editor.centered {
    text-align: center;
  }

  .toolbar,
  .selection-bar,
  .zoom,
  .history,
  .notice {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  .toolbar {
    top: max(12px, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 24px);
    overflow-x: auto;
  }

  /* Separada da principal, que assim não muda de tamanho nem encosta no botão do Drive. */
  .selection-bar {
    top: calc(max(12px, env(safe-area-inset-top)) + 58px);
    left: 50%;
    transform: translateX(-50%);
    padding: 4px;
  }

  .tool,
  .zoom button,
  .history button {
    display: grid;
    flex: none;
    place-items: center;
    min-width: 36px;
    height: 36px;
    padding: 0 8px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    cursor: pointer;
  }

  .tool:hover,
  .zoom button:hover:not(:disabled),
  .history button:hover:not(:disabled) {
    background: #f3f1ec;
  }

  .tool.active {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .tool.danger:hover {
    background: #fde8e8;
    color: #b91c1c;
  }

  .divider {
    flex: none;
    width: 1px;
    height: 24px;
    margin: 0 4px;
    background: var(--panel-border);
  }

  .swatch {
    flex: none;
    width: 24px;
    height: 24px;
    margin: 0 2px;
    padding: 0;
    border: 2px solid var(--panel);
    border-radius: 50%;
    background: var(--swatch);
    box-shadow: 0 0 0 1px var(--panel-border);
    cursor: pointer;
  }

  .swatch.active {
    box-shadow: 0 0 0 2px var(--accent);
  }

  .background-chip {
    display: block;
    width: 20px;
    height: 20px;
    border-radius: 6px;
    background: var(--chip);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.25);
  }

  .background-menu {
    position: absolute;
    z-index: 5;
    display: flex;
    flex-direction: column;
    width: 180px;
    padding: 6px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  .background-menu button {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    font: inherit;
    font-size: 14px;
    text-align: left;
    cursor: pointer;
  }

  .background-menu button:hover,
  .background-menu button:focus-visible {
    background: #f3f1ec;
  }

  .background-menu button.active {
    background: var(--accent-soft);
  }

  .diagram-menu {
    position: absolute;
    z-index: 5;
    display: flex;
    flex-direction: column;
    width: 260px;
    padding: 6px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  .diagram-menu button {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 8px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .diagram-menu button:hover,
  .diagram-menu button:focus-visible {
    background: #f3f1ec;
  }

  .diagram-menu strong {
    font-size: 14px;
    font-weight: 500;
  }

  .diagram-menu span {
    font-size: 12px;
    color: var(--muted);
  }

  .menu-title {
    margin: 6px 10px 2px;
    font-size: 11px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
  }

  .zoom {
    left: max(12px, env(safe-area-inset-left));
    bottom: max(12px, env(safe-area-inset-bottom));
    gap: 0;
  }

  .history {
    left: calc(max(12px, env(safe-area-inset-left)) + 152px);
    bottom: max(12px, env(safe-area-inset-bottom));
    gap: 0;
  }

  .history button:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .zoom .percent {
    min-width: 56px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .toast {
    position: absolute;
    bottom: max(64px, calc(env(safe-area-inset-bottom) + 52px));
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    padding: 8px 14px;
    border-radius: 999px;
    background: #1f2933;
    color: white;
    font-size: 13px;
    box-shadow: var(--shadow);
    pointer-events: none;
  }

  .status {
    position: absolute;
    right: max(16px, env(safe-area-inset-right));
    bottom: max(18px, env(safe-area-inset-bottom));
    margin: 0;
    font-size: 12px;
    color: var(--muted);
    pointer-events: none;
  }

  .status.on-dark {
    color: rgba(255, 255, 255, 0.6);
  }

  .status.error {
    color: #b91c1c;
  }

  .status.error.on-dark {
    color: #fca5a5;
  }

  .notice {
    z-index: 7;
    top: 72px;
    left: 50%;
    transform: translateX(-50%);
    max-width: min(520px, calc(100% - 32px));
    gap: 12px;
    padding: 10px 12px;
    font-size: 14px;
  }

  .notice button {
    flex: none;
    padding: 6px 10px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: var(--paper);
    cursor: pointer;
  }

  /* Embaixo, para não cobrir o desenho nem outro aviso. */
  .notice.stuck {
    top: auto;
    width: max-content;
    bottom: calc(max(12px, env(safe-area-inset-bottom)) + 60px);
    border-color: #f0b48a;
    background: #fff4e8;
    color: #7c2d12;
  }

  .board-bar {
    position: absolute;
    top: max(12px, env(safe-area-inset-top));
    left: max(12px, env(safe-area-inset-left));
    display: flex;
    gap: 6px;
  }

  .boards-button,
  .share-button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 48px;
    max-width: 200px;
    padding: 0 14px;
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    background: var(--panel);
    box-shadow: var(--shadow);
    font-size: 14px;
    cursor: pointer;
  }

  .share-button {
    justify-content: center;
    width: 48px;
    padding: 0;
  }

  .boards-button:hover,
  .share-button:hover {
    background: #f6f4ef;
  }

  .boards-button span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Sem espaço ao lado da barra de ferramentas: desce. */
  @media (max-width: 1240px) {
    .board-bar {
      top: calc(max(12px, env(safe-area-inset-top)) + 60px);
    }
  }

  /* No celular os botões Quadros e Drive ocupam essa linha: a barra da seleção fica abaixo deles. */
  @media (max-width: 700px) {
    .selection-bar {
      top: calc(max(12px, env(safe-area-inset-top)) + 116px);
    }
  }

  @media (max-width: 520px) {
    .boards-button {
      max-width: 132px;
      padding: 0 10px;
    }

    .status {
      display: none;
    }
  }
</style>
