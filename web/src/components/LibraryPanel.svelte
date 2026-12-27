<script lang="ts">
  // Painel de bibliotecas do Excalidraw: as guardadas neste aparelho, em miniaturas, e o
  // catálogo público, que só é baixado quando a pessoa abre a aba dele.
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import type { DiagramShape } from '../lib/diagramShapes';
  import {
    LibraryStore,
    catalogUrl,
    fetchCatalog,
    fetchLibrary,
    parseLibrary,
    searchCatalog,
    thumbnail,
    type CatalogEntry,
    type LibraryItem,
  } from '../lib/library';
  import { FONT_FAMILY } from '../lib/text';

  let { onInsert, onClose }: { onInsert: (shapes: DiagramShape[]) => void; onClose: () => void } = $props();

  /** O catálogo tem centenas de entradas, cada uma com imagem: mostra aos poucos. */
  const PAGE = 30;

  const store = new LibraryStore();
  let tab = $state<'mine' | 'catalog'>('mine');
  let libraries = $state.raw<{ id: string; name: string; items: LibraryItem[] }[]>([]);
  let loaded = $state(false);
  let catalog = $state.raw<CatalogEntry[] | null>(null);
  let query = $state('');
  let limit = $state(PAGE);
  let busy = $state<string | null>(null);
  let error = $state<string | null>(null);
  let fileInput: HTMLInputElement | undefined = $state();
  const found = $derived(searchCatalog(catalog ?? [], query));
  const owned = $derived(new Set(libraries.map((l) => l.id)));

  const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  onMount(async () => {
    try {
      const stored = (await store.list()).flatMap((l) => {
        try {
          return [{ id: l.id, name: l.name, items: parseLibrary(l.json) }];
        } catch (err) {
          console.error('biblioteca guardada ilegível', l.name, err);
          return [];
        }
      });
      // Uma biblioteca pode ter sido importada enquanto as guardadas eram lidas: não a perde.
      const added = new Set(libraries.map((l) => l.id));
      libraries = [...stored.filter((l) => !added.has(l.id)), ...libraries];
    } catch (err) {
      console.error(err);
      error = 'Não deu para ler as bibliotecas guardadas neste aparelho.';
    }
    loaded = true;
  });

  async function add(id: string, name: string, json: string): Promise<void> {
    const items = parseLibrary(json);
    libraries = [...libraries.filter((l) => l.id !== id), { id, name, items }];
    try {
      await store.put({ id, name, json });
    } catch (err) {
      console.error(err);
      error = 'A biblioteca abriu, mas não ficou guardada: vai sumir ao fechar.';
    }
  }

  async function importFiles(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    error = null;
    for (const file of files) {
      try {
        const name = file.name.replace(/\.excalidrawlib$|\.json$/i, '');
        await add(`arquivo:${name}`, name, await file.text());
      } catch (err) {
        error = `${file.name}: ${messageOf(err)}`;
      }
    }
  }

  async function openCatalog(): Promise<void> {
    tab = 'catalog';
    error = null;
    if (catalog) return;
    try {
      catalog = await fetchCatalog();
    } catch (err) {
      error = messageOf(err);
    }
  }

  async function addFromCatalog(entry: CatalogEntry): Promise<void> {
    busy = entry.id;
    error = null;
    try {
      await add(entry.id, entry.name, await fetchLibrary(entry));
      tab = 'mine';
    } catch (err) {
      error = messageOf(err);
    } finally {
      busy = null;
    }
  }

  async function remove(id: string): Promise<void> {
    try {
      await store.remove(id);
      libraries = libraries.filter((l) => l.id !== id);
    } catch (err) {
      console.error(err);
      error = 'Não deu para remover a biblioteca.';
    }
  }
</script>

<div class="library" role="dialog" aria-label="Bibliotecas">
  <header>
    <div class="tabs" role="tablist">
      <button role="tab" aria-selected={tab === 'mine'} onclick={() => ((tab = 'mine'), (error = null))}>Minhas</button>
      <button role="tab" aria-selected={tab === 'catalog'} onclick={openCatalog}>Catálogo</button>
    </div>
    <button class="icon" aria-label="Fechar bibliotecas" title="Fechar" onclick={onClose}><Icon name="close" size={16} /></button>
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="content">
    {#if tab === 'mine'}
      <button class="wide" onclick={() => fileInput?.click()}>Importar arquivo .excalidrawlib</button>
      <input bind:this={fileInput} type="file" accept=".excalidrawlib,.json" multiple hidden onchange={importFiles} />
      {#each libraries as library (library.id)}
        <section>
          <h3>
            <span>{library.name}</span>
            <button class="icon" aria-label="Remover {library.name}" title="Remover deste aparelho" onclick={() => remove(library.id)}>
              <Icon name="trash" size={16} />
            </button>
          </h3>
          <div class="grid">
            {#each library.items as item, i (i)}
              {@const t = thumbnail(item.shapes)}
              <button class="item" title={item.name || 'Pôr no quadro'} aria-label={item.name || `Desenho ${i + 1}`} onclick={() => onInsert(item.shapes)}>
                <svg viewBox={t.viewBox} aria-hidden="true">
                  {#each t.parts as p, n (n)}
                    {#if p.kind === 'path'}
                      <path d={p.d} stroke={p.stroke} fill={p.fill} stroke-width={p.width} stroke-linejoin="round" stroke-linecap="round" />
                    {:else}
                      {@const rows = p.text.split('\n')}
                      {#each rows as row, r (r)}
                        <text
                          x={p.x}
                          y={p.y + (r - (rows.length - 1) / 2) * p.fontSize * 1.25}
                          fill={p.color}
                          font-size={p.fontSize}
                          font-family={FONT_FAMILY}
                          text-anchor="middle"
                          dominant-baseline="central">{row}</text
                        >
                      {/each}
                    {/if}
                  {/each}
                </svg>
              </button>
            {/each}
          </div>
        </section>
      {:else}
        {#if loaded}
          <p class="hint">Nenhuma biblioteca ainda. Importe um arquivo ou escolha uma no catálogo do Excalidraw.</p>
        {/if}
      {/each}
    {:else}
      <input class="search" type="search" placeholder="Buscar (os nomes estão em inglês)" aria-label="Buscar no catálogo" bind:value={query} oninput={() => (limit = PAGE)} />
      {#each found.slice(0, limit) as entry (entry.id)}
        <div class="entry">
          {#if entry.preview}<img src={catalogUrl(entry.preview)} alt="" loading="lazy" />{/if}
          <strong>{entry.name}</strong>
          <span>{entry.description}</span>
          {#if entry.author}<span class="author">por {entry.author}</span>{/if}
          <button disabled={busy !== null || owned.has(entry.id)} onclick={() => addFromCatalog(entry)}>
            {owned.has(entry.id) ? 'Adicionada' : busy === entry.id ? 'Baixando…' : 'Adicionar'}
          </button>
        </div>
      {:else}
        {#if catalog}<p class="hint">Nada encontrado.</p>{:else if !error}<p class="hint">Carregando o catálogo…</p>{/if}
      {/each}
      {#if found.length > limit}<button class="wide" onclick={() => (limit += PAGE)}>Mostrar mais</button>{/if}
    {/if}
  </div>
</div>

<style>
  .library {
    position: absolute;
    z-index: 6;
    top: 72px;
    right: 12px;
    bottom: 64px;
    display: flex;
    flex-direction: column;
    width: min(300px, calc(100% - 24px));
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    font-size: 13px;
  }

  header,
  h3 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  header {
    padding: 8px;
    border-bottom: 1px solid var(--panel-border);
  }

  h3 {
    margin: 12px 0 6px;
    font-size: 13px;
    font-weight: 600;
  }

  .tabs {
    display: flex;
    gap: 4px;
  }

  button {
    padding: 6px 10px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: var(--paper);
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    background: #f3f1ec;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .tabs button,
  .icon {
    border-color: transparent;
    background: transparent;
  }

  .tabs button[aria-selected='true'] {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    padding: 6px;
  }

  .content {
    flex: 1;
    min-height: 0;
    padding: 10px;
    overflow-y: auto;
  }

  .wide {
    width: 100%;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }

  .item {
    aspect-ratio: 1;
    padding: 6px;
    background: white;
  }

  .item svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .search {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: var(--paper);
    color: var(--text);
    font: inherit;
  }

  .entry {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: 12px 0;
    border-bottom: 1px solid var(--panel-border);
  }

  .entry img {
    align-self: stretch;
    height: 110px;
    object-fit: contain;
    border-radius: 8px;
    background: white;
  }

  .author,
  .hint {
    color: var(--muted);
  }

  .error {
    margin: 0;
    padding: 8px 10px;
    color: #b91c1c;
  }
</style>
