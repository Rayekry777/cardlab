<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { appState } from '../lib/app-state.svelte';
  import { monitorQuality } from '../lib/render/quality.svelte';
  onMount(monitorQuality);
  import Icon from '../lib/ui/Icon.svelte';

  let { children } = $props();

  onMount(() => {
    try {
      appState.sound = localStorage.getItem('cardlab:sound') !== 'off';
      appState.foil = localStorage.getItem('cardlab:foil') !== 'off';
    } catch {
      /* Audio preference is optional. */
    }
  });

  function toggleSound(): void {
    appState.sound = !appState.sound;
    try {
      localStorage.setItem('cardlab:sound', appState.sound ? 'on' : 'off');
    } catch {
      /* Audio preference is optional. */
    }
  }
</script>

<a class="skip-link" href="#main">跳到主要内容</a>
<button
  class="home-sound"
  hidden={appState.collectionOpen}
  aria-label={appState.sound ? '关闭音效' : '开启音效'}
  aria-pressed={appState.sound}
  title={appState.sound ? '关闭音效' : '开启音效'}
  onclick={toggleSound}
>
  <Icon name={appState.sound ? 'sound' : 'mute'} size={16} />
</button>
<main id="main">{@render children()}</main>

<style>
  main {
    height: 100dvh;
    min-height: 100svh;
    overflow: hidden;
  }
  .home-sound {
    position: fixed;
    z-index: 30;
    top: max(16px, env(safe-area-inset-top));
    right: max(16px, env(safe-area-inset-right));
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: rgb(255 255 255 / 74%);
    color: #181817;
    transition:
      background 0.18s,
      transform 0.16s;
  }
  :global(body:has(.experience.immersive:not([hidden]))) .home-sound:not(:hover) {
    color: #edf6ff;
    border: 1px solid #a2c7eb52;
    background: #0c192ae8;
  }
  .home-sound:hover {
    background: #fff;
  }
  .home-sound[hidden] {
    display: none;
  }
  .home-sound:active {
    transform: scale(0.94);
  }
  .home-sound:focus-visible {
    outline: 2px solid #3156c7;
    outline-offset: 4px;
  }
</style>
