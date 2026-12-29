<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { appState } from '../app-state.svelte';
  import { quality } from '../render/quality.svelte';
  import { createExperienceAudio } from './audio';
  import { observePrint, shake, framing, RevealDirector, shots, type Cue } from './reveal-director';
  import { levels } from './reveal';
  import type { ExperienceCard } from './types';
  import HoloCard from './HoloCard.svelte';
  import StormSky from './StormSky.svelte';

  let {
    card,
    onclose,
    quiet = false,
  }: { card: ExperienceCard; onclose: () => void; quiet?: boolean } = $props();
  let view: HTMLDialogElement;
  let width = $state(0),
    height = $state(0);
  let cue = $state.raw<Cue | null>(null);
  let reduced = $state(true);
  const still = $derived(quiet || reduced);
  const tier = untrack(() => card.tier ?? 1);
  const duration = Math.max(shots[tier].duration, 1200);
  const stamp = $derived(card.instance?.serial?.label ?? card.stamp);
  let observed = $state(0);
  const fit = $derived(framing(width, height, observed || (card.width || 5) / (card.height || 7)));
  // A presentation only. Neither opening nor inventory callbacks enter this dialog.
  onMount(() => {
    view.showModal();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    reduced = motion.matches;
    const sound = createExperienceAudio();
    const show = new RevealDirector(Math.floor(Math.random() * 0x100000000));
    if (!quiet && !reduced && appState.sound) {
      sound.setScene('waiting');
      sound.unlock();
    }
    let timer: ReturnType<typeof setTimeout>;
    let shocks: Animation[] = [];
    const frame = requestAnimationFrame(() => {
      if (!still) {
        cue = show.first(
          0,
          tier,
          { x: view.clientWidth / 2, y: view.clientHeight / 2 },
          performance.now(),
        );
        if (cue && quality.skyLevel > 1)
          shocks = shake(view, cue, matchMedia('(pointer:coarse)').matches);
        if (appState.sound) sound.strike(tier, 0.5);
      }
      timer = setTimeout(onclose, duration);
    });
    const visibility = () => {
      if (document.hidden) onclose();
    };
    motion.addEventListener('change', onclose);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      motion.removeEventListener('change', onclose);
      document.removeEventListener('visibilitychange', visibility);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      shocks.forEach((item) => item.cancel());
      sound.dispose();
      view.close();
    };
  });
</script>

<dialog
  bind:this={view}
  class="replay"
  class:playing={!!cue}
  class:preparing={!still && !cue}
  style:--time={duration + 'ms'}
  aria-label="重看特写"
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
  bind:clientWidth={width}
  bind:clientHeight={height}
>
  <StormSky level={quality.skyLevel} {still} paused={false} spread={false} tension={0} {cue} />
  <button class="dismiss" type="button" onclick={onclose} aria-label="结束特写">结束特写　×</button>
  <div
    class="print"
    use:observePrint={(ratio) => (observed = ratio)}
    class:rolling={!!cue}
    style:width={fit.width + 'px'}
  >
    <HoloCard {card} interactive={false} foilEnabled={appState.foil} reducedMotion />
  </div>
  <div class="credit">
    <span>
      {levels[tier]}
      {#if stamp}
        · 模拟印号 {stamp}{/if}
    </span><strong>{card.name}</strong>
  </div>
</dialog>

<style>
  dialog.replay {
    position: fixed;
    inset: 0;
    margin: 0;
    border: none;
    padding: 0;
    max-width: none;
    max-height: none;
    width: 100%;
    height: 100dvh;
    overflow: hidden;
    background: #0c1421;
    color: #f5faff;
    isolation: isolate;
    perspective: 1300px;
  }
  dialog.replay::backdrop {
    background: transparent;
  }
  dialog.replay.preparing {
    opacity: 0;
  }
  dialog.replay.playing {
    animation: theater var(--time) ease-in-out both;
  }
  @keyframes theater {
    0%,
    100% {
      opacity: 0;
    }
    14%,
    82% {
      opacity: 1;
    }
  }
  .dismiss {
    position: absolute;
    top: max(18px, env(safe-area-inset-top));
    right: 18px;
    z-index: 3;
    background: #101a26cc;
    color: white;
    cursor: pointer;
    border: 1px solid #c0d9fc55;
    padding: 12px 18px;
    border-radius: 30px;
  }
  .print {
    position: absolute;
    left: 50%;
    top: 48%;
    transform: translate(-50%, -50%);
    box-shadow:
      0 0 48px #9fcbff52,
      0 22px 42px #000a;
  }
  .rolling {
    animation: arrival var(--time) cubic-bezier(0.34, 0.05, 0.22, 1) both;
  }
  .credit {
    position: absolute;
    bottom: max(5%, 18px);
    text-align: center;
    left: 5%;
    width: 90%;
    text-shadow: 0 2px 10px #000;
  }
  .credit span {
    color: #d3e8ff;
    font-size: 13px;
    letter-spacing: 0.16em;
  }
  strong {
    display: block;
    font-size: clamp(17px, 2.5vw, 32px);
    letter-spacing: 0.04em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @keyframes arrival {
    from {
      transform: translate(-50%, -50%) rotateY(-70deg) scale(0.68);
    }
    32% {
      transform: translate(-50%, -51%) rotateY(3deg) scale(1.016);
    }
    54%,
    74% {
      transform: translate(-50%, -50%) rotateY(0deg) scale(1);
    }
    to {
      transform: translate(-50%, -49%) rotateY(-4deg) scale(0.935);
    }
  }
</style>
