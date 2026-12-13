<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  let {
    title,
    eyebrow = 'CARDLAB / STUDIO',
    children,
    onclose,
    wide = false,
  }: {
    title: string;
    eyebrow?: string;
    children: Snippet;
    onclose: () => void;
    wide?: boolean;
  } = $props();
  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  });
</script>

<dialog
  bind:this={dialog}
  class:wide
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => {
    if (event.target === dialog) onclose();
  }}
  aria-label={title}
>
  <div class="modal-shell">
    <header>
      <div>
        <span>{eyebrow}</span>
        <h2>{title}</h2>
      </div>
      <button class="icon-button" onclick={onclose} aria-label="关闭对话框">
        <Icon name="close" />
      </button>
    </header>
    <div class="modal-content">{@render children()}</div>
  </div>
</dialog>

<style>
  dialog {
    border: 0;
    padding: 0;
    background: transparent;
    max-width: min(1080px, calc(100vw - 40px));
    width: 660px;
    max-height: 92dvh;
    color: var(--ink);
    outline: none;
    border-radius: 20px;
    box-shadow: 0 32px 120px #0f191a55;
  }
  dialog.wide {
    width: 1080px;
  }
  dialog::backdrop {
    background: #12201dcc;
    backdrop-filter: blur(10px);
  }
  .modal-shell {
    background: var(--paper);
    overflow: hidden;
    border-radius: 20px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 22px 28px;
    border-bottom: 1px solid var(--line);
  }
  header span {
    font: 10px var(--mono);
    color: var(--muted);
    letter-spacing: 1.5px;
  }
  h2 {
    margin: 6px 0 0;
    font-size: 20px;
    letter-spacing: -0.6px;
  }
  .modal-content {
    padding: 24px 28px;
    max-height: calc(92dvh - 90px);
    overflow: auto;
  }
  @media (max-width: 600px) {
    dialog {
      max-width: calc(100vw - 16px);
    }
    header {
      padding: 16px;
    }
    .modal-content {
      padding: 16px;
    }
  }
</style>
