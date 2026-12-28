<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { type BoardMeta, DEFAULT_WORKSPACE, type Workspace } from '../lib/boards/store';
  import { when } from '../lib/boards/when';

  let {
    workspaces,
    boards,
    currentId,
    onOpen,
    onCreateBoard,
    onCreateWorkspace,
    onRenameBoard,
    onRenameWorkspace,
    onMove,
    onDuplicate,
    onShare,
    onTrash,
    onRestore,
    onDeleteWorkspace,
    onClose,
  }: {
    workspaces: Workspace[];
    boards: BoardMeta[];
    currentId: string | null;
    onOpen: (id: string) => void;
    onCreateBoard: (workspaceId: string) => void;
    /** Devolve o id do espaço criado, para já abrir o nome para edição. */
    onCreateWorkspace: () => Promise<string>;
    onRenameBoard: (id: string, name: string) => void;
    onRenameWorkspace: (id: string, name: string) => void;
    onMove: (id: string, workspaceId: string) => void;
    onDuplicate: (id: string) => void;
    /** Ausente quando não há Drive. */
    onShare?: ((id: string) => void) | undefined;
    onTrash: (id: string) => void;
    onRestore: (id: string) => void;
    onDeleteWorkspace: (id: string) => void;
    onClose: () => void;
  } = $props();

  let panel: HTMLElement | undefined = $state();
  /** Quadro ou espaço com o menu de ações aberto. */
  let menuFor = $state<string | null>(null);
  let renaming = $state<{ id: string; value: string } | null>(null);
  let trashOpen = $state(false);

  const spaces = $derived(workspaces.filter((w) => w.deletedAt === null));
  const known = $derived(new Set(spaces.map((w) => w.id)));
  const trash = $derived(boards.filter((b) => b.deletedAt !== null));
  /** Quadro de um espaço que não existe mais aparece no "Pessoal", nunca some. */
  const inSpace = (id: string) =>
    boards.filter((b) => b.deletedAt === null && (known.has(b.workspaceId) ? b.workspaceId : DEFAULT_WORKSPACE) === id);

  async function startRename(id: string, value: string): Promise<void> {
    menuFor = null;
    renaming = { id, value };
    await tick();
    panel?.querySelector<HTMLInputElement>('input.rename')?.select();
  }

  function finishRename(save: (id: string, name: string) => void, before: string): void {
    if (!renaming) return;
    const { id, value } = renaming;
    renaming = null;
    const name = value.trim();
    if (name && name !== before) save(id, name);
  }

  function onRenameKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
    if (e.key === 'Escape') {
      e.stopPropagation();
      renaming = null;
    }
  }

  function act(run: () => void): void {
    menuFor = null;
    run();
  }

  async function addWorkspace(): Promise<void> {
    const id = await onCreateWorkspace();
    await startRename(id, 'Novo espaço');
  }
</script>

<svelte:window onpointerdown={(e) => menuFor && !(e.target as Element).closest?.('.actions, .more') && (menuFor = null)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  class="boards"
  aria-label="Quadros"
  bind:this={panel}
  onkeydown={(e) => {
    if (e.key !== 'Escape') return;
    if (menuFor) menuFor = null;
    else onClose();
  }}
>
  <header>
    <h2>Quadros</h2>
    <button class="icon" aria-label="Fechar" title="Fechar" onclick={onClose}><Icon name="close" size={16} /></button>
  </header>

  <div class="scroll">
    {#each spaces as ws (ws.id)}
      <section aria-label={ws.name}>
        <div class="space">
          {#if renaming?.id === ws.id}
            <input
              class="rename"
              aria-label="Nome do espaço"
              bind:value={renaming.value}
              onkeydown={onRenameKey}
              onblur={() => finishRename(onRenameWorkspace, ws.name)}
            />
          {:else}
            <h3 title={ws.name}>{ws.name}</h3>
            <button class="icon" aria-label="Novo quadro em {ws.name}" title="Novo quadro" onclick={() => onCreateBoard(ws.id)}>
              <Icon name="plus" size={16} />
            </button>
            <button
              class="icon more"
              aria-label="Opções do espaço {ws.name}"
              aria-expanded={menuFor === ws.id}
              title="Opções"
              onclick={() => (menuFor = menuFor === ws.id ? null : ws.id)}
            >
              <Icon name="more" size={16} />
            </button>
          {/if}
        </div>
        {#if menuFor === ws.id}
          <div class="actions">
            <button onclick={() => startRename(ws.id, ws.name)}>Renomear</button>
            {#if ws.id !== DEFAULT_WORKSPACE}
              <button class="danger" onclick={() => act(() => onDeleteWorkspace(ws.id))}>Apagar espaço</button>
            {/if}
          </div>
        {/if}

        <ul>
          {#each inSpace(ws.id) as b (b.id)}
            <li>
              <div class="row" class:current={b.id === currentId}>
                {#if renaming?.id === b.id}
                  <input
                    class="rename"
                    aria-label="Nome do quadro"
                    bind:value={renaming.value}
                    onkeydown={onRenameKey}
                    onblur={() => finishRename(onRenameBoard, b.name)}
                  />
                {:else}
                  <button
                    class="open"
                    aria-current={b.id === currentId ? 'true' : undefined}
                    title={b.name}
                    onclick={() => onOpen(b.id)}
                    ondblclick={() => startRename(b.id, b.name)}
                  >
                    <span class="name">{b.name}</span>
                    <span class="when">{when(b.updatedAt)}</span>
                  </button>
                  <button
                    class="icon more"
                    aria-label="Opções de {b.name}"
                    aria-expanded={menuFor === b.id}
                    title="Opções"
                    onclick={() => (menuFor = menuFor === b.id ? null : b.id)}
                  >
                    <Icon name="more" size={16} />
                  </button>
                {/if}
              </div>
              {#if menuFor === b.id}
                <div class="actions">
                  <button onclick={() => startRename(b.id, b.name)}>Renomear</button>
                  <button onclick={() => act(() => onDuplicate(b.id))}>Duplicar</button>
                  {#if onShare}<button onclick={() => act(() => onShare(b.id))}>Compartilhar</button>{/if}
                  {#if spaces.length > 1}
                    <label>
                      Mover para
                      <select value={ws.id} onchange={(e) => act(() => onMove(b.id, e.currentTarget.value))}>
                        {#each spaces as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
                      </select>
                    </label>
                  {/if}
                  <button class="danger" onclick={() => act(() => onTrash(b.id))}>Mover para a lixeira</button>
                </div>
              {/if}
            </li>
          {:else}
            <li class="empty">Nenhum quadro aqui ainda.</li>
          {/each}
        </ul>
      </section>
    {/each}

    <button class="add" onclick={addWorkspace}><Icon name="plus" size={16} /> Novo espaço</button>

    {#if trash.length > 0}
      <section aria-label="Lixeira">
        <button class="add" aria-expanded={trashOpen} onclick={() => (trashOpen = !trashOpen)}>
          <Icon name="trash" size={16} /> Lixeira ({trash.length})
        </button>
        {#if trashOpen}
          <p class="empty">Os quadros ficam aqui por 30 dias.</p>
          <ul>
            {#each trash as b (b.id)}
              <li class="row trashed">
                <span class="name" title={b.name}>{b.name}</span>
                <button class="restore" onclick={() => onRestore(b.id)}>Restaurar</button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  </div>
</aside>

<style>
  .boards {
    position: absolute;
    z-index: 6;
    top: calc(max(12px, env(safe-area-inset-top)) + 60px);
    left: max(12px, env(safe-area-inset-left));
    bottom: calc(max(12px, env(safe-area-inset-bottom)) + 60px);
    display: flex;
    flex-direction: column;
    width: min(280px, calc(100% - 24px));
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    font-size: 14px;
  }

  @media (max-width: 1240px) {
    .boards {
      top: calc(max(12px, env(safe-area-inset-top)) + 116px);
    }
  }

  header,
  .space,
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  header {
    padding: 8px 8px 8px 14px;
    border-bottom: 1px solid var(--panel-border);
  }

  h2,
  h3 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }

  h2 {
    font-size: 15px;
  }

  h3 {
    padding-left: 8px;
    font-size: 13px;
    color: var(--muted);
  }

  .scroll {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
  }

  section {
    margin-bottom: 10px;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  button {
    border: 0;
    border-radius: 8px;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  button:hover {
    background: #f3f1ec;
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    color: var(--muted);
  }

  .row {
    border-radius: 8px;
  }

  .row.current {
    background: var(--accent-soft);
  }

  .open {
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    padding: 8px;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .when {
    flex: none;
    font-size: 12px;
    color: var(--muted);
  }

  .rename {
    flex: 1;
    min-width: 0;
    padding: 6px 7px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
    font: inherit;
  }

  .actions {
    display: flex;
    flex-direction: column;
    margin: 2px 0 6px 8px;
    padding-left: 6px;
    border-left: 2px solid var(--panel-border);
  }

  .actions button,
  .actions label {
    padding: 7px 8px;
    font-size: 13px;
  }

  .actions label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .actions select {
    flex: 1;
    min-width: 0;
    padding: 4px;
    border: 1px solid var(--panel-border);
    border-radius: 6px;
    background: var(--panel);
    color: inherit;
    font: inherit;
  }

  .danger {
    color: #b91c1c;
  }

  .add {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 8px;
    color: var(--muted);
  }

  .empty {
    margin: 0;
    padding: 4px 8px;
    font-size: 13px;
    color: var(--muted);
  }

  .trashed {
    padding-left: 8px;
  }

  .restore {
    flex: none;
    padding: 6px 8px;
    font-size: 13px;
    color: var(--accent);
  }
</style>
