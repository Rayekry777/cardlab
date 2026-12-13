<script lang="ts">
  let { direction, tension }: { direction: number; tension: number } = $props();
  const id = $props.id();
</script>

<div class="seam-light" style:--side={direction} style:--tension={tension} aria-hidden="true">
  <svg viewBox="0 0 150 146" fill="none">
    <defs>
      <linearGradient id={id + '-cool'} x1="0" y1="1" x2="0.84" y2="0">
        <stop stop-color="#f2fcff" />
        <stop offset=".28" stop-color="#8ed7e4" stop-opacity=".92" />
        <stop offset=".68" stop-color="#9fb1dc" stop-opacity=".55" />
        <stop offset="1" stop-color="#bcecf8" stop-opacity="0" />
      </linearGradient>
      <linearGradient id={id + '-warm'} x1="0" y1="1" x2="1" y2="0">
        <stop stop-color="#fff7da" />
        <stop offset=".38" stop-color="#edbd82" stop-opacity=".88" />
        <stop offset=".78" stop-color="#bda2af" stop-opacity=".32" />
        <stop offset="1" stop-color="#ffebc0" stop-opacity="0" />
      </linearGradient>
      <linearGradient id={id + '-spectral'} x1="0" y1="1" x2="0.9" y2="0">
        <stop stop-color="#fffde8" />
        <stop offset=".23" stop-color="#90ffff" />
        <stop offset=".50" stop-color="#a999ff" stop-opacity=".95" />
        <stop offset=".78" stop-color="#fa91b9" stop-opacity=".68" />
        <stop offset="1" stop-color="#ffedbd" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path
      class="cool"
      fill={'url(#' + id + '-cool)'}
      d="M18 134C30 95 87 92 76 16L85 6C110 71 59 111 18 134Z"
    />
    <path
      class="warm"
      fill={'url(#' + id + '-warm)'}
      d="M18 134C31 116 112 104 132 37L149 16C136 97 79 126 18 134Z"
    />
    <path
      class="spectral"
      fill={'url(#' + id + '-spectral)'}
      d="M18 134C24 111 66 108 90 67Q118 26 111 1Q138 46 100 89Q71 118 18 134Z"
    />
    <path class="edge" d="M18 134Q29 111 62 101Q105 87 118 70" />
    <path class="edge far" d="M18 134C31 107 80 87 79 37" />
    <path class="edge" d="M119 75v-8m-4 4h8 M50 68v-5m-2.5 2.5h5" />
    <circle class="spark" cx="112" cy="48" r="1.5" />
    <circle class="spark" cx="88" cy="39" r="1" />
  </svg>
</div>

<style>
  .seam-light {
    position: absolute;
    left: var(--seam-x);
    top: var(--seam-y);
    width: min(75vw, calc(var(--pack-width) * 1.78));
    pointer-events: none;
    transform: translateZ(5px) scaleX(var(--side));
    transform-origin: left top;
    z-index: 3;
  }
  svg {
    display: block;
    width: 100%;
    overflow: visible;
    transform: translate(-12%, -91%) scale(calc(0.48 + var(--tension) * 0.52));
    transform-origin: 12% 91%;
    opacity: var(--tension);
  }
  .cool {
    filter: drop-shadow(0 0 7px #9ecbe9af);
  }
  .warm {
    filter: drop-shadow(0 0 7px #f8cd82b0);
  }
  .spectral {
    filter: drop-shadow(0 0 6px #a198f6b0);
  }
  .edge {
    stroke: #fffcdf;
    stroke-width: 0.75;
    stroke-linecap: round;
  }
  .far {
    stroke: #e4f1ff;
    opacity: 0.66;
  }
  .spark {
    fill: #fffdf1;
  }
</style>
