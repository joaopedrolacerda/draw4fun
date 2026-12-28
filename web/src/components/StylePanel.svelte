<script lang="ts">
  import Icon, { type IconName } from './Icon.svelte';
  import type { Dash, LayerMove, SelectionStyle } from '../lib/editor';

  let {
    style,
    inks,
    fills,
    show,
    onColor,
    onFill,
    onWidth,
    onDash,
    onRoughness,
    onRounded,
    onHead,
    onOpacity,
    onLayer,
  }: {
    /** Aparência atual; `null` no que não se aplica ao que está selecionado. */
    style: SelectionStyle;
    inks: readonly string[];
    fills: readonly string[];
    /** Cor em que a tinta aparece sobre o fundo atual. */
    show: (color: string) => string;
    onColor: (color: string) => void;
    onFill: (color: string | null) => void;
    onWidth: (width: number) => void;
    onDash: (dash: Dash) => void;
    onRoughness: (roughness: number) => void;
    onRounded: (rounded: boolean) => void;
    onHead: (head: boolean) => void;
    /** `done`: soltou o controle, fecha o passo do desfazer. */
    onOpacity: (opacity: number, done: boolean) => void;
    onLayer: (to: LayerMove) => void;
  } = $props();

  const widths = [
    { value: 1, label: 'Fino' },
    { value: 2, label: 'Médio' },
    { value: 4, label: 'Grosso' },
    { value: 8, label: 'Extra' },
  ];
  const dashes: { value: Dash; label: string; pattern: string }[] = [
    { value: 'solid', label: 'Contínua', pattern: '' },
    { value: 'dashed', label: 'Tracejada', pattern: '5 4' },
    { value: 'dotted', label: 'Pontilhada', pattern: '0.1 4' },
  ];
  const hands = [
    { value: 0, label: 'Reto' },
    { value: 1, label: 'À mão' },
    { value: 2, label: 'Rabiscado' },
  ];
  const layers: { to: LayerMove; label: string; icon: IconName }[] = [
    { to: 'back', label: 'Para trás de tudo', icon: 'toBack' },
    { to: 'backward', label: 'Um para trás', icon: 'backward' },
    { to: 'forward', label: 'Um para a frente', icon: 'forward' },
    { to: 'front', label: 'Para a frente de tudo', icon: 'toFront' },
  ];
  /** O seletor de cor do navegador só aceita `#rrggbb`. */
  const hex = (color: string | null) => (color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#1f2933');
</script>

<aside class="style" aria-label="Estilo da seleção">
  {#if style.color !== null}
    <div role="group" aria-label="Cor do traço">
      <h3>Traço</h3>
      <div class="row">
        {#each inks as c (c)}
          <button class="color" class:active={style.color === c} aria-pressed={style.color === c} aria-label="Traço {c}" style:--c={show(c)} onclick={() => onColor(c)}></button>
        {/each}
        <label class="color any" class:active={!inks.includes(style.color)} title="Outra cor">
          <input type="color" aria-label="Outra cor de traço" value={hex(style.color)} onchange={(e) => (onColor(e.currentTarget.value), e.currentTarget.blur())} />
        </label>
      </div>
    </div>
  {/if}

  {#if style.canFill}
    <div role="group" aria-label="Preenchimento">
      <h3>Preenchimento</h3>
      <div class="row">
        <button class="color none" class:active={style.fill === null} aria-pressed={style.fill === null} aria-label="Sem preenchimento" title="Sem preenchimento" onclick={() => onFill(null)}></button>
        {#each fills as c (c)}
          <button class="color" class:active={style.fill === c} aria-pressed={style.fill === c} aria-label="Preencher {c}" style:--c={c} onclick={() => onFill(c)}></button>
        {/each}
        <label class="color any" class:active={style.fill !== null && !fills.includes(style.fill)} title="Outra cor">
          <input type="color" aria-label="Outra cor de preenchimento" value={hex(style.fill ?? '#ffffff')} onchange={(e) => (onFill(e.currentTarget.value), e.currentTarget.blur())} />
        </label>
      </div>
    </div>
  {/if}

  {#if style.width !== null}
    <div role="group" aria-label="Espessura">
      <h3>Espessura</h3>
      <div class="row">
        {#each widths as w (w.value)}
          <button class="option" class:active={style.width === w.value} aria-pressed={style.width === w.value} aria-label={w.label} title={w.label} onclick={() => onWidth(w.value)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" stroke-width={1 + w.value * 0.75} /></svg>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if style.dash !== null}
    <div role="group" aria-label="Linha">
      <h3>Linha</h3>
      <div class="row">
        {#each dashes as d (d.value)}
          <button class="option" class:active={style.dash === d.value} aria-pressed={style.dash === d.value} aria-label={d.label} title={d.label} onclick={() => onDash(d.value)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16" stroke-width="2" stroke-dasharray={d.pattern} /></svg>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if style.head !== null}
    <div role="group" aria-label="Ponta">
      <h3>Ponta</h3>
      <div class="row">
        <button class="option text" class:active={!style.head} aria-pressed={!style.head} onclick={() => onHead(false)}>Linha</button>
        <button class="option text" class:active={style.head} aria-pressed={style.head} onclick={() => onHead(true)}>Seta</button>
      </div>
    </div>
  {/if}

  {#if style.roughness !== null}
    <div role="group" aria-label="Mão">
      <h3>Mão</h3>
      <div class="row">
        {#each hands as h (h.value)}
          <button class="option text" class:active={style.roughness === h.value} aria-pressed={style.roughness === h.value} onclick={() => onRoughness(h.value)}>{h.label}</button>
        {/each}
      </div>
    </div>
  {/if}

  {#if style.rounded !== null}
    <div role="group" aria-label="Cantos">
      <h3>Cantos</h3>
      <div class="row">
        <button class="option text" class:active={!style.rounded} aria-pressed={!style.rounded} onclick={() => onRounded(false)}>Retos</button>
        <button class="option text" class:active={style.rounded} aria-pressed={style.rounded} onclick={() => onRounded(true)}>Redondos</button>
      </div>
    </div>
  {/if}

  <label class="opacity">
    <span>Opacidade <output>{Math.round(style.opacity * 100)}%</output></span>
    <input
      type="range"
      min="10"
      max="100"
      step="5"
      value={Math.round(style.opacity * 100)}
      oninput={(e) => onOpacity(Number(e.currentTarget.value) / 100, false)}
      onchange={(e) => (onOpacity(Number(e.currentTarget.value) / 100, true), e.currentTarget.blur())}
    />
  </label>

  <div role="group" aria-label="Camadas">
    <h3>Camadas</h3>
    <div class="row">
      {#each layers as l (l.to)}
        <button class="option" aria-label={l.label} title={l.label} onclick={() => onLayer(l.to)}><Icon name={l.icon} size={18} /></button>
      {/each}
    </div>
  </div>
</aside>

<style>
  .style {
    position: absolute;
    z-index: 5;
    top: calc(max(12px, env(safe-area-inset-top)) + 60px);
    left: max(12px, env(safe-area-inset-left));
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 236px;
    max-height: calc(100% - 144px);
    overflow-y: auto;
    padding: 12px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  @media (max-width: 1240px) {
    .style {
      top: calc(max(12px, env(safe-area-inset-top)) + 116px);
      max-height: calc(100% - 200px);
    }
  }

  /* No celular vira uma gaveta embaixo, para o desenho selecionado continuar à vista. */
  @media (max-width: 700px) {
    .style {
      top: auto;
      right: max(12px, env(safe-area-inset-right));
      bottom: calc(max(12px, env(safe-area-inset-bottom)) + 60px);
      width: auto;
      max-height: 42%;
    }
  }

  h3,
  .opacity span {
    display: flex;
    justify-content: space-between;
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .color {
    position: relative;
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 2px solid var(--panel);
    border-radius: 50%;
    background: var(--c);
    box-shadow: 0 0 0 1px var(--panel-border);
    cursor: pointer;
  }

  .color.active {
    box-shadow: 0 0 0 2px var(--accent);
  }

  .none {
    background: linear-gradient(135deg, transparent 46%, #b91c1c 46% 54%, transparent 54%);
  }

  .any {
    background: conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #6366f1, #ec4899, #ef4444);
  }

  .any:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .any input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .option {
    display: grid;
    flex: 1;
    place-items: center;
    height: 34px;
    padding: 0 6px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: transparent;
    font-size: 13px;
    cursor: pointer;
  }

  .option:hover {
    background: #f3f1ec;
  }

  .option.active {
    border-color: transparent;
    background: var(--accent-soft);
    color: var(--accent);
  }

  .option svg {
    width: 22px;
    height: 22px;
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
  }

  .opacity input {
    width: 100%;
    margin: 0;
    accent-color: var(--accent);
  }
</style>
