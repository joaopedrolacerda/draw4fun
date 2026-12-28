<script lang="ts">
  // Página de quem abre um link só para ver: o quadro, arrastar e zoom. Não lê nem grava nada neste navegador.
  import { onMount } from 'svelte';
  import Icon from './components/Icon.svelte';
  import { fitCamera } from './lib/camera';
  import { boardFromJson, loadCore } from './lib/core';
  import { LinkGoneError, openShared } from './lib/drive/share';
  import { Editor, type PointerInput } from './lib/editor';
  import { exportFrame } from './lib/exportImage';
  import { Renderer } from './lib/renderer';
  import { DEFAULT_FONT_SIZE, fontString } from './lib/text';

  let { link }: { link: string } = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let name = $state('');
  let zoom = $state(1);
  let problem = $state<{ text: string; retry: boolean } | null>(null);
  let ready = $state(false);

  /** Só com a ferramenta de mão: o editor cuida de arrastar, pinça e roda. */
  let editor: Editor | null = null;
  const renderer = new Renderer(() => requestDraw());
  let view = { width: 0, height: 0, dpr: 1 };
  let frame = 0;

  function requestDraw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const ctx = canvas?.getContext('2d');
      if (!editor || !ctx) return;
      renderer.draw(ctx, editor.board, editor.camera, view.width, view.height, view.dpr);
      zoom = editor.camera.zoom;
    });
  }

  function measureView(): void {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    view = { width: rect.width, height: rect.height, dpr: window.devicePixelRatio || 1 };
    canvas.width = Math.round(view.width * view.dpr);
    canvas.height = Math.round(view.height * view.dpr);
    requestDraw();
  }

  function fit(): void {
    if (!editor) return;
    const { board } = editor;
    const area = exportFrame(board.visibleIds().map((id) => Array.from(board.bounds(id) ?? [])), { scale: 1, padding: 72, background: null });
    if (area) editor.camera = fitCamera(area, view.width, view.height);
    requestDraw();
  }

  async function load(): Promise<void> {
    problem = null;
    try {
      const [shared] = await Promise.all([openShared(link), loadCore(), document.fonts.load(fontString(DEFAULT_FONT_SIZE)).catch(() => [])]);
      editor = new Editor(boardFromJson(shared.json), { onViewChange: requestDraw });
      editor.tool = 'hand';
      name = shared.name;
      document.title = `${name} · draw4fun`;
      ready = true;
      fit();
    } catch (e) {
      const gone = e instanceof LinkGoneError;
      if (!gone) console.error(e);
      problem = gone
        ? { text: 'Este link não está mais ativo. Peça um novo a quem compartilhou.', retry: false }
        : { text: 'Não foi possível abrir o quadro agora.', retry: true };
    }
  }

  onMount(() => {
    measureView();
    const observer = new ResizeObserver(measureView);
    if (canvas) observer.observe(canvas);
    void load();
    return () => observer.disconnect();
  });

  function toInput(e: PointerEvent): PointerInput {
    return { id: e.pointerId, x: e.clientX, y: e.clientY, pressure: e.pressure, button: e.button, pointerType: e.pointerType, shift: false, mod: false };
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1;
    editor?.wheel(e.clientX, e.clientY, e.deltaX * scale, e.deltaY * scale, e.ctrlKey || e.metaKey);
  }

  const zoomBy = (factor: number) => editor?.zoomBy(factor, { x: view.width / 2, y: view.height / 2 });
</script>

<main>
  <canvas
    bind:this={canvas}
    aria-label="Quadro {name}, só para ver"
    onpointerdown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), editor?.pointerDown(toInput(e)))}
    onpointermove={(e) => editor?.pointerMove(toInput(e))}
    onpointerup={(e) => editor?.pointerUp(toInput(e))}
    onpointercancel={(e) => editor?.pointerUp(toInput(e))}
    onwheel={onWheel}
  ></canvas>

  {#if ready}
    <header class="panel">
      <h1 title={name}>{name}</h1>
      <span>Só para ver</span>
    </header>
    <a class="panel" href="/">Criar o meu quadro</a>
    <div class="panel zoom" aria-label="Zoom">
      <button aria-label="Diminuir zoom" onclick={() => zoomBy(1 / 1.2)}><Icon name="minus" size={16} /></button>
      <button class="percent" title="Mostrar o quadro inteiro" onclick={fit}>{Math.round(zoom * 100)}%</button>
      <button aria-label="Aumentar zoom" onclick={() => zoomBy(1.2)}><Icon name="plus" size={16} /></button>
    </div>
  {:else}
    <div class="message" role="status">
      {#if problem}
        <p>{problem.text}</p>
        {#if problem.retry}<button onclick={load}>Tentar de novo</button>{:else}<a href="/">Ir para o draw4fun</a>{/if}
      {:else}
        <p>Abrindo o quadro…</p>
      {/if}
    </div>
  {/if}
</main>

<style>
  main {
    position: relative;
    width: 100%;
    height: 100%;
  }

  canvas {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    cursor: grab;
  }

  canvas:active {
    cursor: grabbing;
  }

  .panel {
    position: absolute;
    top: max(12px, env(safe-area-inset-top));
    display: flex;
    align-items: center;
    height: 48px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    font-size: 14px;
  }

  header {
    left: max(12px, env(safe-area-inset-left));
    gap: 10px;
    max-width: calc(100% - 200px);
    padding: 0 14px;
  }

  h1 {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 500;
  }

  header span {
    flex: none;
    font-size: 12px;
    color: var(--muted);
  }

  a.panel {
    right: max(12px, env(safe-area-inset-right));
    padding: 0 14px;
    color: var(--text);
    text-decoration: none;
  }

  .zoom {
    top: auto;
    bottom: max(12px, env(safe-area-inset-bottom));
    left: max(12px, env(safe-area-inset-left));
    padding: 6px;
  }

  .zoom button {
    display: grid;
    place-items: center;
    min-width: 36px;
    height: 36px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    cursor: pointer;
  }

  .zoom button:hover {
    background: #f3f1ec;
  }

  .percent {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .message {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    padding: 24px;
    text-align: center;
  }

  .message button {
    padding: 8px 14px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: var(--panel);
    cursor: pointer;
  }

  .message a {
    color: var(--accent);
  }
</style>
