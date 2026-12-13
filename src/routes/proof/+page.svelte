<script lang="ts">
  import { finishes } from '../../lib/render/material';
  import HoloCard from '../../lib/experience/HoloCard.svelte';
  import { sampleCards } from '../../lib/nba-catalog';
  import { quality, qualityNames, setQuality } from '../../lib/render/quality.svelte';
  import { appState } from '../../lib/app-state.svelte';
  const cards = sampleCards();
  const labels =
    cards[0]?.imageKind === 'swatch'
      ? cards.map((card) => '模拟 · ' + finishes[card.finish!.kind])
      : [
          cards[0]?.imageKind === 'product-promotion' ? '宣传图 · 基础卡' : '实拍 · 基础卡',
          '模拟 · 棱镜折',
          '分层 · Voices',
          '测试 · 签字 1/1',
        ];
  let pose = $state(0),
    enabled = $state(true),
    selected = $state(-1);
</script>

<svelte:head><title>四卡校样 · CardLab</title></svelte:head>
<div class="proof">
  <header>
    <a href="/">← 开包台</a><strong>CL / MATERIAL LAB</strong><a href="/studio">进入创作室 ↗</a>
  </header>
  <div class="intro">
    <div>
      <small>01 — 04　 /　OPTICAL STUDIES</small>
      <h1>材质校样</h1>
    </div>
    <div class="tools">
      {#each ['自由', '左倾', '正视', '右倾'] as name, i}<button
          class:hot={i === pose}
          onclick={() => (pose = i)}
        >
          {name}
        </button>{/each}
      <button onclick={() => (enabled = !enabled)}>{enabled ? '关闭反光' : '开启反光'}</button>
      <select
        aria-label="画质"
        value={quality.choice}
        onchange={(e) => setQuality(+e.currentTarget.value)}
      >
        {#each qualityNames as name, i}<option value={i}>{name}</option>{/each}
      </select>
    </div>
  </div>
  <div class="grid" class:single={selected >= 0}>
    {#each cards as card, i}
      {#if selected < 0 || selected === i}
        <section>
          <div class="view">
            <HoloCard
              {card}
              foilEnabled={enabled && appState.foil}
              touchPosition={pose ? { x: (pose - 1) * 46 + 4, y: pose === 2 ? 50 : 36 } : undefined}
              onactivate={() => (selected = selected === i ? -1 : i)}
            />
          </div>
          {#if card.stamp}<span class="proof-stamp">样张 · {card.stamp}</span>{/if}
          <p>0{i + 1}　{labels[i]}</p>
          <b>{card.name}</b>
        </section>
      {/if}
    {:else}<p>导入本机 NBA 卡图后可对照样卡。创作室也支持自己的图片。</p>{/each}
  </div>
  <footer>
    拖动看光　 /　 点击{selected < 0 ? '放大' : '返回'}　 ·　 {qualityNames[quality.level]}画质
  </footer>
</div>

<style>
  section {
    position: relative;
  }
  .proof-stamp {
    position: absolute;
    right: 2px;
    bottom: 20px;
    padding: 4px 7px;
    border: 1px solid #fadc86;
    color: #fadc86;
    border-radius: 6px;
    font-size: 11px;
  }
  @media (max-width: 760px) {
    .proof-stamp {
      position: static;
      display: inline-block;
      margin-top: 6px;
    }
  }
  .proof {
    height: 100dvh;
    overflow: auto;
    color: #f3f5ff;
    background: radial-gradient(ellipse at 50% 42%, #243147 0%, #101924 53%, #080e16 100%);
    padding: 24px 5%;
  }
  header,
  .intro,
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  header,
  .intro {
    justify-content: space-between;
  }
  header {
    font-size: 13px;
    border-bottom: 1px solid #ffffff21;
    padding: 6px 54px 28px 0;
  }
  a {
    text-decoration: none;
  }
  strong,
  small,
  footer {
    font: 12px var(--mono);
    letter-spacing: 2px;
    color: #b1c9e3;
  }
  .intro {
    margin: 5vh 0;
  }
  h1 {
    margin: 7px 0 0;
    letter-spacing: 1px;
    font-size: clamp(26px, 3vw, 50px);
  }
  button,
  select {
    font-size: 13px;
    color: #e7edf7;
    border: 1px solid #ffffff20;
    background: #202d3d;
    border-radius: 9px;
    padding: 9px 14px;
  }
  .hot {
    background: #d7faac;
    color: #151e22;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 2.8vw;
  }
  .view {
    box-shadow: 0 18px 40px #0005;
  }
  section {
    width: 100%;
    max-width: 35vh;
    margin: auto;
  }
  p {
    margin: 24px 0 7px;
    color: #a6bdd6;
    font-size: 13px;
  }
  b {
    font-size: 16px;
  }
  footer {
    margin: 42px auto 12px;
    text-align: center;
  }
  .single {
    display: flex;
  }
  .single section {
    max-width: min(42vh, 90vw);
  }
  @media (max-width: 760px) {
    .grid:not(.single) {
      grid-template-columns: 1fr 1fr;
      gap: 22px;
    }
    .intro {
      margin: 24px 0;
    }
    header strong {
      display: none;
    }
    .tools {
      gap: 4px;
    }
    button,
    select {
      padding: 7px;
      font-size: 12px;
    }
  }
</style>
