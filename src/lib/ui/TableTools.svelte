<script lang="ts">
  import { quality, qualityNames, setQuality } from '../render/quality.svelte';
  import { toggleFoil, appState } from '../app-state.svelte';
  let show = $state(false);
</script>

<div class="table-tools">
  <a href="/studio" class="entry" aria-label="创作室">
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      aria-hidden="true"
    >
      <path d="M4 20l4.5-1L21 6.5 17.5 3 5 15.5 4 20ZM15 6l3 3M4 3v7M.5 6.5h7" />
    </svg>创作室
  </a>
  <button
    class="settings"
    aria-expanded={show}
    aria-label="画质与设置"
    onclick={() => (show = !show)}
  >
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      stroke-width="1.7"
    >
      <path d="M3 7h4m5 0h9M3 17h9m5 0h4" /><circle cx="9.5" cy="7" r="2.5" /><circle
        cx="14.5"
        cy="17"
        r="2.5"
      />
    </svg>
  </button>
  {#if show}<aside>
      <strong>渲染画质</strong>
      <div class="choices">
        {#each qualityNames as label, i}<button
            class:chosen={quality.choice === i}
            onclick={() => setQuality(i)}
          >
            {label}
          </button>{/each}
      </div>
      <small>{quality.choice ? '手动' : '自动'} · 当前{qualityNames[quality.level]}画质</small>
      <button onclick={toggleFoil}>{appState.foil ? '关闭' : '开启'}反光</button>
      <a href="/proof">材质校样 ↗</a>
      <a href="/studio?tab=files">备份与迁移 ↗</a>
    </aside>{/if}
</div>

<style>
  .table-tools {
    position: absolute;
    inset: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) auto
      max(16px, env(safe-area-inset-left));
    z-index: 16;
    pointer-events: none;
    font-size: 13px;
    color: #272929;
  }
  a,
  button,
  aside {
    pointer-events: auto;
    text-decoration: none;
    border: none;
  }
  .entry,
  .settings {
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    border-radius: 30px;
    position: absolute;
    background: #0c192ae8;
    color: #edf6ff;
    border: 1px solid #a2c7eb52;
  }
  .entry {
    left: 104px;
    padding: 0 15px;
  }
  .settings {
    right: 52px;
    width: 44px;
  }
  aside {
    display: grid;
    position: absolute;
    top: 53px;
    right: 0;
    gap: 12px;
    background: #fff;
    border: 1px solid #0001;
    border-radius: 18px;
    padding: 19px;
    box-shadow: 0 18px 52px #24333926;
  }
  .choices {
    display: flex;
    gap: 2px;
  }
  aside button {
    padding: 8px;
    border-radius: 8px;
    background: #f0f2f1;
  }
  small {
    color: #687269;
  }
  .chosen {
    background: #17211f;
    color: white;
  }
  aside a {
    padding: 5px 0;
  }
  @media (max-width: 350px) {
    .entry {
      padding: 0 9px;
      left: 97px;
    }
  }
</style>
