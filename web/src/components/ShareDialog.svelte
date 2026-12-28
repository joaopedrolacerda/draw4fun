<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import type { Sharing } from '../lib/drive/share';

  let {
    name,
    connected,
    sharing,
    file,
    onConnect,
    onClose,
  }: {
    name: string;
    connected: boolean;
    sharing: Sharing;
    /** Arquivo do quadro no Drive, depois de enviar o que faltava. */
    file: () => Promise<string>;
    onConnect: () => void;
    onClose: () => void;
  } = $props();

  let dialog: HTMLElement | undefined = $state();
  let address = $state<string | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);

  async function run(action: (fileId: string) => Promise<string | null>): Promise<void> {
    busy = true;
    error = null;
    copied = false;
    try {
      address = await action(await file());
    } catch (e) {
      console.error(e);
      error = e instanceof TypeError ? 'Sem internet. Tente de novo quando a conexão voltar.' : e instanceof Error ? e.message : 'Não deu certo. Tente de novo.';
    } finally {
      busy = false;
    }
  }

  async function copy(): Promise<void> {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      copied = true;
    } catch {
      error = 'O navegador não deixou copiar. Selecione o link e copie.';
    }
  }

  onMount(() => {
    dialog?.focus();
    if (connected) void run((id) => sharing.current(id));
  });
</script>

<div class="backdrop" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onClose()}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="share-title"
    tabindex="-1"
    bind:this={dialog}
    onkeydown={(e) => {
      // As teclas são da janela, não do quadro atrás dela.
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
    }}
  >
    <header>
      <h2 id="share-title">Compartilhar “{name}”</h2>
      <button class="icon" aria-label="Fechar" title="Fechar" onclick={onClose}><Icon name="close" size={16} /></button>
    </header>

    {#if !connected}
      <p>Para criar um link, o quadro precisa estar no seu Google Drive.</p>
      <button class="primary" onclick={onConnect}>Entrar com Google</button>
    {:else if address}
      <p>Quem tiver este link vê o quadro, sem conta e sem poder mudar nada. As mudanças aparecem ao recarregar.</p>
      <div class="link">
        <input readonly aria-label="Link do quadro" value={address} onfocus={(e) => e.currentTarget.select()} />
        <button class="primary" onclick={copy}>{copied ? 'Copiado' : 'Copiar'}</button>
      </div>
      <p class="hint">O link também para se você sair da conta Google ou mover o quadro para a lixeira.</p>
      <button class="danger" disabled={busy} onclick={() => run(async (id) => (await sharing.stop(id), null))}>Parar de compartilhar</button>
    {:else}
      <p>Crie um link para outra pessoa ver este quadro, sem conta e sem poder mudar nada. Você desliga quando quiser.</p>
      <button class="primary" disabled={busy} onclick={() => run((id) => sharing.start(id))}>{busy ? 'Aguarde…' : 'Criar link'}</button>
    {/if}

    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</div>

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgb(31 41 51 / 0.18);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    width: min(440px, 100%);
    padding: 16px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    outline: none;
    font-size: 14px;
    line-height: 1.45;
  }

  header,
  .link {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
  }

  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
  }

  p {
    margin: 0;
  }

  .hint {
    font-size: 13px;
    color: var(--muted);
  }

  .error {
    color: #b91c1c;
  }

  input {
    flex: 1;
    min-width: 0;
    height: 38px;
    padding: 0 10px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: var(--paper);
    color: var(--text);
    font: inherit;
  }

  button {
    flex: none;
    height: 38px;
    padding: 0 14px;
    border: 1px solid var(--panel-border);
    border-radius: 8px;
    background: transparent;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .primary {
    border-color: var(--accent);
    background: var(--accent);
    color: white;
  }

  .danger {
    color: #b91c1c;
  }

  .icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
  }
</style>
