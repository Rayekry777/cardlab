<script lang="ts">
  import { onMount } from 'svelte';
  import { sineInOut } from 'svelte/easing';
  import { fade } from 'svelte/transition';
  import { contactSeconds, dischargeDuration } from './reveal-director';
  import { cloudBank, foilPieces, strike, type SkyCue } from './storm-sky';

  let {
    level,
    still,
    paused,
    spread,
    flare = false,
    tension,
    cue,
  }: {
    level: number;
    still: boolean;
    paused: boolean;
    spread: boolean;
    flare?: boolean;
    tension: number;
    cue: SkyCue | null;
  } = $props();

  let bank: HTMLCanvasElement;
  let vapor: HTMLCanvasElement;
  let loaded = $state(false);
  const frozen = $derived(still || level <= 1);
  const pressure = $derived(frozen ? 0 : Math.min(1, Math.max(0, tension)));

  onMount(() => {
    let mounted = true;
    void cloudBank().then((image) => {
      if (!mounted || !image) return;
      const ctx = bank.getContext('2d');
      if (!ctx) return;
      bank.width = image.width;
      bank.height = image.height;
      ctx.drawImage(image, 0, 0);
      // A close, torn cloud edge crosses the distant bank with independent parallax.
      const near = vapor.getContext('2d');
      if (near) {
        near.drawImage(image, 0, 0, vapor.width, vapor.height);
        const mask = near.createRadialGradient(256, 160, 28, 256, 160, 244);
        mask.addColorStop(0, '#0000');
        mask.addColorStop(0.66, '#000b');
        mask.addColorStop(1, '#000');
        near.globalCompositeOperation = 'destination-in';
        near.fillStyle = mask;
        near.fillRect(0, 0, vapor.width, vapor.height);
      }
      loaded = true;
    });
    return () => {
      mounted = false;
    };
  });

  function bolt(node: HTMLCanvasElement, value: SkyCue) {
    return strike(node, value, level);
  }
</script>

<div
  class="storm-sky"
  aria-hidden="true"
  class:paused
  class:frozen
  class:spread
  class:breaking={cue?.kind === 'tear'}
  style:--contact={contactSeconds(0) + 's'}
  style:--drift-fps={level === 2 ? 15 : level === 3 ? 24 : 30}
>
  <div
    class="clouds"
    class:charging={pressure > 0}
    style:--pressure={Math.round(pressure * 24) / 24}
  >
    <canvas class="bank" bind:this={bank} class:loaded></canvas>
    <canvas bind:this={vapor} class="scud" class:loaded width="512" height="320"></canvas>
    <div class="mist"></div>
  </div>
  {#if !frozen}
    {#if !spread}
      <div class="wind" out:fade={{ duration: 1280, easing: sineInOut }}>
        {#each Array(level === 2 ? 22 : 40) as _, i}
          <i
            style:--x={((i * 37 + 7) % 105) + '%'}
            style:--delay={-((i * 117) % 1280) + 'ms'}
            style:--duration={850 + ((i * 83) % 690) + 'ms'}
            style:--offset={((i * 127) % 62) - 31 + 'vh'}
          ></i>
        {/each}
      </div>
    {/if}
  {/if}
  <div class="floor"></div>

  {#if cue && !frozen && !paused}
    {#key cue.id}
      <div
        class="discharge"
        class:enhanced={flare && cue.kind === 'reveal' && cue.impact}
        style:--x={cue.x + 'px'}
        style:--y={cue.y + 'px'}
        style:--pulse={Math.min(cue.duration, dischargeDuration(cue.tier)) + 'ms'}
      >
        {#if cue.impact}
          <canvas class="arc" use:bolt={cue}></canvas>
          {#if cue.kind === 'tear'}
            {#each foilPieces(cue.seed, level) as piece}
              <i class="foil" style={piece}></i>
            {/each}
          {/if}
        {/if}
        {#if cue.kind !== 'tear'}<div class="afterglow" class:soft={!cue.impact}></div>{/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  .storm-sky,
  .clouds,
  .bank,
  .mist,
  .floor,
  .discharge,
  .afterglow,
  .arc {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .storm-sky {
    overflow: hidden;
    z-index: 0;
    isolation: isolate;
    contain: strict;
    background: radial-gradient(ellipse at 50% 42%, #4b5e72, #182636 52%, #060b11 85%);
  }
  .clouds {
    inset: -4%;
    container-type: size;
    transform: scale(calc(1 + var(--pressure) * 0.19)) translateY(calc(4% * var(--pressure)));
    transition:
      transform 1100ms cubic-bezier(0.24, 0.06, 0.25, 1),
      opacity 1150ms ease-in-out;
  }
  /* Follow the hand closely, then let the cloud mass recede through the deal. */
  .clouds.charging {
    transition: transform 145ms ease-out;
  }
  .breaking .clouds {
    transition-delay: calc(var(--contact) * 0.48), 0s;
  }
  .spread .clouds {
    opacity: 0.72;
  }
  .bank {
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity 320ms;
  }
  .bank.loaded {
    opacity: 1;
  }
  .mist {
    inset: -8%;
    background:
      radial-gradient(ellipse 33% 12% at 30% 61%, #7094ba25, transparent),
      radial-gradient(ellipse 29% 34% at 75% 32%, #7ba1c028, transparent);
  }
  .storm-sky:not(.frozen) .bank {
    animation: cloud-drift 7s steps(calc(7 * var(--drift-fps))) infinite alternate;
  }
  .storm-sky:not(.frozen) .mist {
    animation: mist-drift 4s steps(calc(4 * var(--drift-fps))) infinite alternate;
  }
  .scud {
    position: absolute;
    inset: -15%;
    width: 130%;
    height: 130%;
    opacity: 0;
    transition: opacity 1100ms ease-in-out;
  }
  .storm-sky:not(.frozen) .scud {
    animation: scud 5s steps(calc(5 * var(--drift-fps))) infinite alternate;
  }
  .scud.loaded {
    opacity: 0.46;
  }
  .spread .scud.loaded {
    opacity: 0.16;
  }
  .storm-sky.paused .wind i,
  .storm-sky.paused:not(.frozen) .scud,
  .storm-sky.paused:not(.frozen) .bank,
  .storm-sky.paused:not(.frozen) .mist {
    animation-play-state: paused;
  }
  .floor {
    background:
      radial-gradient(ellipse 44% 7% at 50% 82%, #9ecae817, transparent),
      linear-gradient(to top, #060a10d6, transparent 29%),
      radial-gradient(ellipse at 50% 49%, transparent 38%, #060c149e 82%),
      linear-gradient(#02091475, transparent 20%);
  }
  .arc {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .afterglow {
    background: radial-gradient(
      ellipse 42% 48% at var(--x) var(--y),
      var(--core, #d5edff9c),
      #92ceff2d 46%,
      transparent
    );
    animation: falloff var(--pulse) ease-in-out both;
  }
  .enhanced .afterglow {
    --core: #e4f5ffca;
  }
  .afterglow.soft {
    background: radial-gradient(ellipse 29% 38% at var(--x) var(--y), #c5e7ff7a, transparent);
  }
  .foil {
    position: absolute;
    left: calc(var(--x) + var(--ox));
    top: var(--y);
    width: var(--size);
    height: calc(var(--size) * 0.56);
    background: #d2e6fa;
    border-bottom: 1px solid #63788d;
    animation: shard 1110ms calc(var(--contact) - 24ms + var(--delay))
      cubic-bezier(0.18, 0.68, 0.43, 0.98) both;
  }

  .wind {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    opacity: 0.62;
    transition: opacity 880ms ease-in-out;
  }
  .wind i {
    position: absolute;
    left: var(--x);
    top: var(--offset);
    width: 1px;
    height: clamp(16px, 3.5vh, 46px);
    background: linear-gradient(transparent, #c6e5ff87);
    animation: gust var(--duration) var(--delay) linear infinite;
  }
  .wind i:nth-child(3n) {
    height: 1.2vh;
  }
  .wind i:nth-child(4n) {
    width: 1.5px;
    opacity: 0.4;
  }
  .breaking .wind {
    opacity: 0.98;
    transition-duration: 310ms;
  }
  @keyframes gust {
    from {
      transform: translate3d(12vw, -38vh, 0) rotate(14deg);
    }
    to {
      transform: translate3d(-20vw, 143vh, 0) rotate(14deg);
    }
  }
  @keyframes cloud-drift {
    from {
      transform: translate3d(-5%, -3%, 0) scale(1.13) rotate(-4deg);
    }
    to {
      transform: translate3d(6%, 4%, 0) scale(1.21) rotate(4deg);
    }
  }
  @keyframes scud {
    from {
      transform: translate3d(10%, 5%, 0) rotate(5deg) scale(1.09);
    }
    to {
      transform: translate3d(-11%, -7%, 0) rotate(-8deg) scale(1.26);
    }
  }
  @keyframes mist-drift {
    from {
      transform: translate3d(22%, 6%, 0);
      opacity: 0.33;
    }
    to {
      transform: translate3d(-16%, -6%, 0);
      opacity: 1;
    }
  }
  @keyframes falloff {
    0% {
      opacity: 0;
    }
    26% {
      opacity: 0.82;
    }
    100% {
      opacity: 0;
    }
  }
  @keyframes shard {
    0% {
      opacity: 0;
      transform: scale(0.45);
    }
    8% {
      opacity: 1;
    }
    36% {
      transform: translate3d(calc(var(--vx) * 1.25), calc(var(--vy) * 1.52), 0)
        rotate(calc(var(--spin) * 0.55)) rotateX(216deg) scale(1.25);
    }
    65% {
      opacity: 0.86;
      transform: translate3d(calc(var(--vx) * 1.85), calc(var(--vy) * 0.68 + 4vh), 0)
        rotate(var(--spin)) rotateX(360deg);
    }
    100% {
      opacity: 0;
      transform: translate3d(calc(var(--vx) * 2.25), calc(var(--vy) * -0.7 + 22vh), 0)
        rotate(calc(var(--spin) * 1.5)) rotateX(578deg) scale(0.5);
    }
  }
  /* Reuse the same texture in a portrait viewport without stretching cloud lobes. */
  @container (aspect-ratio < 0.85) {
    .bank {
      width: 100cqh;
      height: 100cqw;
      left: calc(50% - 50cqh);
      top: calc(50% - 50cqw);
      rotate: 90deg;
    }
  }
  .frozen .bank,
  .frozen .clouds,
  .frozen .scud,
  .paused .bank,
  .paused .scud,
  .paused .clouds {
    transition: none;
  }
  .frozen .scud.loaded {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .storm-sky * {
      animation: none !important;
      transition: none !important;
    }
    .discharge {
      display: none;
    }
  }
</style>
