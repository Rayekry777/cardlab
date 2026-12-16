<script module lang="ts">
  // Dark team ink and a contrasting accent for the catalogue's own record cards.
  const teamInk: Record<string, [string, string]> = {
    'Atlanta Hawks': ['#8c2632', '#ffc368'],
    'Boston Celtics': ['#075340', '#c2db96'],
    'Brooklyn Nets': ['#25272d', '#d6d9df'],
    'Charlotte Hornets': ['#243553', '#83d4ce'],
    'Chicago Bulls': ['#841d36', '#f1c2b2'],
    'Cleveland Cavaliers': ['#582147', '#e9bd79'],
    'Dallas Mavericks': ['#164878', '#a5d3dc'],
    'Denver Nuggets': ['#233856', '#f8cd68'],
    'Detroit Pistons': ['#254b86', '#ff9b9d'],
    'Golden State Warriors': ['#244688', '#f9cb63'],
    'Houston Rockets': ['#78253b', '#ecabb1'],
    'Indiana Pacers': ['#203a5c', '#ffcd67'],
    'Los Angeles Clippers': ['#213b61', '#ef9998'],
    'Los Angeles Lakers': ['#4a2e67', '#f5c660'],
    'Memphis Grizzlies': ['#324d73', '#a0c8e8'],
    'Miami Heat': ['#66253c', '#f4b76b'],
    'Milwaukee Bucks': ['#1f4d3a', '#e3d4b1'],
    'Minnesota Timberwolves': ['#203d56', '#a5d682'],
    'New Orleans Pelicans': ['#233b53', '#d6bc8a'],
    'New York Knicks': ['#204b83', '#ffae70'],
    'Oklahoma City Thunder': ['#216486', '#ffc18c'],
    'Orlando Magic': ['#1d5279', '#a0cce3'],
    'Philadelphia 76ers': ['#254781', '#f8a4ac'],
    'Phoenix Suns': ['#493065', '#ffae77'],
    'Portland Trail Blazers': ['#5e2833', '#ffc0aa'],
    'Sacramento Kings': ['#473c67', '#d1c0e7'],
    'San Antonio Spurs': ['#37414b', '#d7dedf'],
    'Toronto Raptors': ['#742337', '#efb4ad'],
    'Utah Jazz': ['#2c4057', '#c6b6f3'],
    'Washington Wizards': ['#233c61', '#ef9eab'],
  };
</script>

<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { ExperienceCard } from './types';
  import { SpringValue, stepSprings } from './spring';
  import Optics from '../render/Optics.svelte';
  import { materialOf } from '../render/material';
  import { quality } from '../render/quality.svelte';
  import { nbaFoilMask } from './nba-foil';

  interface Props {
    card: ExperienceCard;
    revealed?: boolean;
    showBack?: boolean;
    foilEnabled?: boolean;
    tableSize?: boolean;
    concealed?: boolean;
    interactive?: boolean;
    reducedMotion?: boolean;
    touchPosition?: { x: number; y: number };
    compact?: boolean;
    stage?: boolean;
    idlePhase?: number;
    activationLabel?: string;
    onactivate?: (event: MouseEvent) => void;
    onflip?: () => void;
    oninspect?: () => void;
    onedge?: (front: boolean) => void;
    onangle?: (angle: number) => void;
  }
  let {
    card,
    revealed = true,
    showBack = false,
    foilEnabled = true,
    tableSize = false,
    concealed = false,
    interactive = true,
    reducedMotion = false,
    touchPosition,
    compact = false,
    stage = false,
    activationLabel,
    onactivate,
    onflip,
    oninspect,
    onedge,
    onangle,
  }: Props = $props();
  let px = $state(50);
  let py = $state(50);
  let active = $state(false);
  let failedImages = $state.raw<string[]>([]);
  let failedReference = $state('');
  let reference = $derived(
    card.baseReference?.thumbnailUrl !== failedReference ? card.baseReference : undefined,
  );
  function imageCandidates(
    full?: string,
    print?: string,
    preview?: string,
    small?: string,
  ): string[] {
    const ordered = tableSize ? [preview, print, full, small] : [print, full, preview, small];
    return [...new Set(ordered.filter((url): url is string => !!url))];
  }
  let frontImages = $derived(
    imageCandidates(card.frontUrl, card.frontPrintUrl, card.galleryPreviewUrl, card.thumbnailUrl),
  );
  let backImages = $derived(
    imageCandidates(card.backUrl, card.backPrintUrl, card.backPreviewUrl, card.backThumbnailUrl),
  );
  let frontImage = $derived(frontImages.find((url) => !failedImages.includes(url)));
  let backImage = $derived(backImages.find((url) => !failedImages.includes(url)));
  let frontTile = $derived(card.galleryTileUrl ?? card.thumbnailUrl);
  let backTile = $derived(card.backTileUrl ?? card.backThumbnailUrl);
  type LoadedImage = { url: string; ratio: number };
  let loadedFront = $state.raw<LoadedImage>();
  let loadedBack = $state.raw<LoadedImage>();
  let loadedFrontRatio = $derived(loadedFront?.url === frontImage ? loadedFront?.ratio : undefined);
  let loadedBackRatio = $derived(loadedBack?.url === backImage ? loadedBack?.ratio : undefined);
  let touchTimer: ReturnType<typeof setTimeout> | undefined;
  let pointerPress: { id: number; x: number; y: number; moved: boolean } | null = null;
  let skipPointerClick = false;
  let face = $derived(!concealed && revealed && !showBack);
  const rotation = new SpringValue(180, 0.59, 0.22);
  const springs = [rotation];
  let angle = $state(180);
  let showingFront = $state(false);
  let sleeve = $state(true);
  let mountedFace: boolean | undefined;
  let frame = 0;
  let systemReduced = $state(false);
  onMount(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      systemReduced = preference.matches;
    };
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  });
  // The printed reverse replaces the anonymous sleeve behind the turning edge.
  $effect(() => {
    const next = face;
    const hideIdentity = concealed;
    const instant = reducedMotion || systemReduced;
    untrack(() => {
      if (mountedFace === undefined || instant) {
        cancelAnimationFrame(frame);
        frame = 0;
        const crossed = mountedFace !== undefined && showingFront !== next;
        rotation.reset(next ? 0 : 180);
        angle = rotation.x;
        onangle?.(angle);
        showingFront = next;
        sleeve = hideIdentity;
        if (crossed) onedge?.(next);
      } else if (mountedFace !== next) {
        rotation.to = next ? 0 : 180;
        if (!next && !showingFront) sleeve = hideIdentity;
        let previous = performance.now();
        cancelAnimationFrame(frame);
        function advance(now: number) {
          stepSprings(springs, (now - previous) / 1000);
          previous = now;
          angle = rotation.x;
          const forward = angle < 90;
          if (forward !== showingFront) {
            showingFront = forward;
            sleeve = hideIdentity;
            if (forward === next) onedge?.(forward);
          }
          if (Math.abs(rotation.to - angle) < 0.035 && Math.abs(rotation.v) < 0.24) {
            rotation.reset(rotation.to);
            angle = rotation.to;
            frame = 0;
          } else frame = requestAnimationFrame(advance);
          onangle?.(angle);
        }
        frame = requestAnimationFrame(advance);
      } else if (hideIdentity) {
        sleeve = true;
      }
      mountedFace = next;
    });
  });
  let tracking = $derived(active || touchPosition !== undefined);
  // Keep settled print at its native orientation and use the same physical
  // surface normal on either side. A flip should not invert the pointer tilt.
  let pitch = $derived(tracking ? (50 - (touchPosition?.y ?? py)) * 0.28 : 0);
  let yaw = $derived(tracking ? ((touchPosition?.x ?? px) - 50) * 0.34 : 0);
  let ink = $derived(teamInk[card.team ?? ''] ?? ['#354454', '#d3cab3']);
  let longestWord = $derived(Math.max(1, ...card.name.split(/[\s-]+/).map((word) => word.length)));
  let isDemo = $derived(/demo/i.test(card.imageKind ?? ''));
  let variant = $derived(card.id.split(':')[0]);
  const optical = $derived(materialOf(card));
  const depth = $derived(
    systemReduced || reducedMotion || quality.level === 1
      ? 0
      : optical.depth * (quality.level === 2 ? 0.45 : quality.level === 3 ? 0.8 : 1),
  );
  const dx = $derived(yaw * depth * 0.145);
  const dy = $derived(-pitch * depth * 0.12);
  let foilMask = $derived(
    card.foilMaskUrl ?? (isDemo ? '/textures/cardlab-demo-foil-mask.svg' : nbaFoilMask(card.id)),
  );
  const frontRatio = $derived(
    loadedFrontRatio ?? (card.width && card.height ? card.width / card.height : undefined),
  );
  let backRatio = $derived(
    loadedBackRatio ??
      (card.backWidth && card.backHeight ? card.backWidth / card.backHeight : undefined),
  );
  let ratio = $derived(
    showingFront
      ? (frontImage && frontRatio) || 5 / 7
      : (!sleeve && backImage && backRatio) || 5 / 7,
  );
  const imageUrl = (url: string | undefined): string =>
    url ? `url(${JSON.stringify(url)})` : 'linear-gradient(#fff,#fff)';

  function move(event: PointerEvent): void {
    if (
      pointerPress?.id === event.pointerId &&
      Math.hypot(event.clientX - pointerPress.x, event.clientY - pointerPress.y) > 8
    )
      pointerPress.moved = true;
    if (!interactive || !event.isPrimary) return;
    const box =
      event.currentTarget instanceof HTMLElement
        ? event.currentTarget.getBoundingClientRect()
        : null;
    if (!box) return;
    px = Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100));
    py = Math.min(100, Math.max(0, ((event.clientY - box.top) / box.height) * 100));
    active = true;
  }
  function press(event: PointerEvent): void {
    if (!interactive || !event.isPrimary || event.button !== 0) return;
    skipPointerClick = false;
    clearTimeout(touchTimer);
    pointerPress = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    move(event);
  }
  function leave(): void {
    if (pointerPress) return;
    clearTimeout(touchTimer);
    active = false;
    px = py = 50;
  }
  function release(event: PointerEvent): void {
    if (!event.isPrimary || pointerPress?.id !== event.pointerId) return;
    const tap =
      !pointerPress.moved &&
      Math.hypot(event.clientX - pointerPress.x, event.clientY - pointerPress.y) <= 8;
    pointerPress = null;
    skipPointerClick = !tap || event.pointerType !== 'mouse';
    if (event.pointerType === 'mouse') return;
    clearTimeout(touchTimer);
    touchTimer = setTimeout(leave, tap ? 180 : 420);
    // Some touch sequences have no compatibility click, others produce both events.
    if (tap) dispatchActivation(event);
  }
  function cancelTouch(): void {
    pointerPress = null;
    skipPointerClick = true;
    leave();
  }
  onDestroy(() => {
    clearTimeout(touchTimer);
    if (frame) cancelAnimationFrame(frame);
  });
  async function readImage(event: Event, url: string, side: 'front' | 'back'): Promise<void> {
    const image = event.currentTarget;
    if (!(image instanceof HTMLImageElement)) return;
    const source = image.currentSrc;
    await image.decode().catch(() => {});
    if (!image.isConnected || source !== image.currentSrc || !image.naturalHeight) return;
    const loaded = { url, ratio: image.naturalWidth / image.naturalHeight };
    if (side === 'front') loadedFront = loaded;
    else loadedBack = loaded;
  }
  function failImage(url: string): void {
    if (!failedImages.includes(url)) failedImages = [...failedImages, url];
  }
  function activate(event: MouseEvent): void {
    if (event.detail !== 0 && skipPointerClick) return;
    dispatchActivation(event);
  }
  function dispatchActivation(event: MouseEvent): void {
    if (!interactive) return;
    if (onactivate) onactivate(event);
    else if (!revealed) onflip?.();
    else oninspect?.();
  }
</script>

{#snippet frontArtwork()}
  {#if frontImage}
    {@const url = frontImage}
    {#key url}
      <img
        class="card-image"
        src={url}
        alt=""
        draggable="false"
        class:print-pending={!!frontTile && !loadedFrontRatio}
        decoding="async"
        onload={(event) => readImage(event, url, 'front')}
        onerror={() => failImage(url)}
      />
    {/key}
  {:else}
    <span class="image-unavailable" class:has-reference={!!reference}>
      <span class="record-plate">
        {#if reference}
          <span class="reference-frame">
            <img
              src={reference.thumbnailUrl}
              alt=""
              draggable="false"
              onerror={(event) => (failedReference = event.currentTarget.getAttribute('src') ?? '')}
            />
          </span>
          <span class="reference-caption">基础卡参考</span>
        {/if}
        {#if card.number && card.number !== '—'}
          <span class="record-number">#{card.number}</span>
        {/if}
      </span>
      <span class="record-body">
        <span class="catalog-head">
          <span>资料卡</span><span>{frontImages.length ? '卡图暂不可用' : '待补实物图'}</span>
        </span>
        <span class="record-player">
          {#if card.team}<span>{card.team}</span>{/if}
          <strong>{card.name}</strong>
        </span>
        <small class="record-edition">{card.subtitle}</small>
      </span>
    </span>
  {/if}
{/snippet}

<button
  type="button"
  class="holo-card {card.material}"
  class:face-visible={face}
  class:active
  class:tracking
  class:layered={!!card.layerUrl}
  style:--lift-x={dx + '%'}
  style:--lift-y={dy + '%'}
  style:--finish-tint={optical.tint}
  class:simulated={card.imageKind === 'parallel'}
  class:compact
  class:stage
  class:concealed
  class:gold={variant.endsWith('-gold') || variant.endsWith('-gold-wave')}
  class:superfractor={variant.includes('superfractor')}
  class:frozen={variant.includes('frozenfractor')}
  style:aspect-ratio={ratio}
  style:--card-aspect={ratio}
  style:--turn-angle={angle + 'deg'}
  style:--turn-light={Math.max(0, Math.sin((angle * Math.PI) / 180))}
  class:no-motion={reducedMotion || systemReduced}
  class:inert={!interactive}
  style:--input-pitch={pitch}
  style:--input-yaw={yaw}
  style:--record-ink={ink[0]}
  style:--record-accent={ink[1]}
  style:--player-size={Math.min(11.4, 143 / longestWord) + 'cqw'}
  style:--foil-mask={imageUrl(foilMask)}
  style:--print-response={foilEnabled ? (card.photographedGlare ? 0.25 : 1) : 0}
  style:--reverse-response={foilEnabled ? (card.backPhotographedGlare ? 0.54 : 1) : 0}
  style:--sleeve-response={foilEnabled ? 1 : 0}
  style:--ink-mask={imageUrl(card.inkMaskUrl)}
  style:--foil-texture={card.textureUrl ? imageUrl(card.textureUrl) : undefined}
  aria-label={activationLabel ??
    (!revealed || concealed
      ? '翻开一张卡片'
      : `${card.name}，${showBack ? '卡背' : '卡面'}${isDemo ? '，原创演示图' : card.derivedVisual ? '，平行款视觉模拟' : ''}`)}
  tabindex={interactive ? 0 : -1}
  aria-disabled={!interactive}
  onpointerdown={press}
  onpointermove={move}
  onpointerup={release}
  onpointerleave={leave}
  onpointercancel={cancelTouch}
  onlostpointercapture={(event) => {
    if (pointerPress?.id === event.pointerId) cancelTouch();
  }}
  onblur={leave}
  onclick={activate}
>
  <span class="card-gimbal">
    <span class="card-rotator">
      <span class="card-solid edge-one"></span><span class="card-solid edge-two"></span><span
        class="card-solid edge-three"
      ></span>
      <span class="card-front" aria-hidden={!face}>
        <span
          class="shared-uv"
          style:background-image={frontImage && frontTile && !loadedFrontRatio
            ? imageUrl(frontTile)
            : undefined}
        >
          {#if !concealed || card.frontUrl}{@render frontArtwork()}{/if}
          {#if !concealed && frontImage}
            {#if card.imageKind === 'parallel'}<span class="tint"></span>{/if}
            <span class="foil-field" aria-hidden="true">
              {#if foilEnabled && face && quality.level > 1 && !stage && (!tableSize || tracking || !(systemReduced || reducedMotion))}
                <Optics
                  material={optical}
                  x={yaw / 17}
                  y={-pitch / 14}
                  aspect={1 / ratio}
                  texture={card.textureUrl}
                  still={systemReduced || reducedMotion}
                />
              {/if}
              <span class="foil-rainbow"></span><span class="foil-pattern"></span>
              <span class="foil-reflection"></span>
            </span>
            <span class="foil-silver"></span>
            {#if card.inkMaskUrl}<span
                class="ink-protection"
                style:background-image={imageUrl(
                  frontTile && !loadedFrontRatio ? frontTile : frontImage,
                )}
              ></span>{/if}
            <span class="clearcoat"></span>
            {#if card.layerUrl}<img
                class="hero-layer"
                style:--offset-x={(card.transform?.x ?? 0) + '%'}
                style:--offset-y={(card.transform?.y ?? 0) + '%'}
                style:--zoom={card.transform?.zoom ?? 1}
                style:mask-image={card.layerMask ? imageUrl(card.layerMask) : undefined}
                alt=""
                draggable="false"
                src={card.layerUrl}
              />{/if}
            {#if card.overlayUrl}<img
                class="overlay-layer"
                alt=""
                draggable="false"
                src={card.overlayUrl}
              />{/if}
            {#if card.derivedVisual && card.imageKind !== 'record'}<small class="simulation-label">
                临时模拟
              </small>{/if}
            {#if card.frontArt?.treatment === 'ai-restored'}<small class="art-note">
                AI 修复
              </small>{/if}
          {/if}
        </span>
      </span>
      <span
        class="card-back"
        aria-hidden={face}
        style:background-image={!sleeve && backImage && backTile && !loadedBackRatio
          ? imageUrl(backTile)
          : undefined}
      >
        {#if !sleeve && backImage}
          {@const url = backImage}
          {#key url}
            <img
              class="card-image"
              src={url}
              alt=""
              draggable="false"
              class:print-pending={!!backTile && !loadedBackRatio}
              decoding="async"
              onload={(event) => readImage(event, url, 'back')}
              onerror={() => failImage(url)}
            />
          {/key}
          {#if card.backSimulated && !card.backUrl?.startsWith('data:image/svg+xml')}<small
              class="simulation-label"
            >
              临时模拟
            </small>{/if}
          {#if card.backArt?.treatment === 'ai-restored'}<small class="art-note">
              AI 修复
            </small>{/if}
        {:else}
          <span class="opaque-sleeve" aria-label="不透明卡套">
            <span class="court-emboss"></span>
          </span>
        {/if}
        <span class="reverse-foil" class:sleeve-foil={sleeve || !backImage} aria-hidden="true">
          <span class="reverse-diffraction"></span>
          <span class="reverse-specular"></span>
        </span>
      </span>
    </span>
  </span>
</button>

<style>
  /* Rainbow/glare/clearcoat layering is derived from SimpleMkt prism-holo-pack
     styles.css at 5a94862acf3c9dda65fcb928b57d31867312484f (MIT).
     Explicit foil/ink masks protect the NBA card's printed regions. */
  @property --holo-pitch {
    syntax: '<number>';
    inherits: true;
    initial-value: 0;
  }
  @property --holo-yaw {
    syntax: '<number>';
    inherits: true;
    initial-value: 0;
  }
  .holo-card {
    position: relative;
    transition-property: none;
    display: block;
    width: 100%;
    aspect-ratio: 5/7;
    padding: 0;
    border: 0;
    background: transparent;
    border-radius: 1.3% / 1%;
    cursor: pointer;
    perspective: 900px;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
    text-align: left;
    -webkit-tap-highlight-color: transparent;
    color: #fff;
    container-type: inline-size;
  }
  .holo-card:focus-visible {
    outline: 2px solid #595342;
    outline-offset: 5px;
  }
  .concealed {
    border-radius: 3% / 2.2%;
  }
  .inert {
    cursor: default;
  }
  .card-gimbal {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    transform-style: preserve-3d;
    --holo-pitch: var(--input-pitch);
    --holo-yaw: var(--input-yaw);
    /* The foil follows the angle of the sheet throughout the easing curve. */
    --px: clamp(0, 50 + var(--holo-yaw) * 2.0833, 100);
    --py: clamp(0, 50 - var(--holo-pitch) * 2.0833, 100);
    --hyp: min(1, hypot(var(--holo-pitch), var(--holo-yaw)) / 18);
    --light-x: calc((50 - (var(--px) - 50) * 1.15 + (var(--py) - 50) * 0.48) * 1%);
    --light-y: calc((53 + (var(--py) - 50) * 0.67) * 1%);
    --light-axis: calc(111deg + var(--holo-pitch) * 0.78deg - var(--holo-yaw) * 0.22deg);
    --reflection-x: calc((50 - var(--holo-yaw) * 2.7) * 1%);
    --reflection-y: calc((50 + var(--holo-pitch) * 2.7) * 1%);
    transform: rotateX(calc(var(--holo-pitch) * 1deg)) rotateY(calc(var(--holo-yaw) * 1deg));
    transition:
      --holo-pitch 0.22s cubic-bezier(0.17, 0.78, 0.29, 1.08),
      --holo-yaw 0.22s cubic-bezier(0.17, 0.78, 0.29, 1.08);
  }
  .card-rotator {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    transform-style: preserve-3d;
    transform: rotateX(calc(var(--turn-light) * -4deg)) rotateY(var(--turn-angle));
  }
  .card-front,
  .card-back,
  .card-solid {
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }
  .card-front,
  .card-back {
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
  }
  .card-front {
    overflow: hidden;
    background: #172d34;
    box-shadow: inset 0 0 0 1px #ffffff7a;
  }
  .shared-uv {
    position: absolute;
    inset: 0;
    isolation: isolate;
    overflow: hidden;
    border-radius: inherit;
  }
  .card-image {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .shared-uv,
  .card-back {
    background-size: contain;
    background-repeat: no-repeat;
    background-position: center;
  }
  .card-image.print-pending {
    opacity: 0;
  }
  .card-solid {
    background: linear-gradient(115deg, #ebe7db, #827c72 52%, #dad7ce);
    transform: translateZ(-0.7px);
  }
  .edge-two {
    transform: translateZ(-1.3px);
    background: #b2ada6;
  }
  .edge-three {
    transform: translateZ(-2px);
    background: #96928d;
    box-shadow:
      0 20px 28px -12px #18130e6b,
      0 6px 9px -5px #18130e42;
  }
  .stage .edge-three {
    box-shadow: 0 1px 2px #17130d40;
  }
  .foil-field,
  .foil-silver {
    position: absolute;
    inset: 0;
    z-index: 2;
    mask-image: var(--foil-mask);
    mask-size: 100% 100%;
    mask-position: center;
    mask-repeat: no-repeat;
    mask-mode: alpha;
    pointer-events: none;
    overflow: hidden;
    border-radius: inherit;
  }
  .foil-field {
    --spectrum: linear-gradient(
      var(--light-axis),
      transparent 31%,
      #9f7fe4 37%,
      #70cde3 41%,
      #80e5c5 45%,
      #fff2a2 49%,
      #ffc7a4 52%,
      #d096ea 57%,
      #6caad9 62%,
      transparent 70%
    );
    --reflected-color: #bbebffb8;
    mix-blend-mode: screen;
    opacity: calc(var(--print-response) * min(0.96, var(--hyp) * 0.96 + var(--turn-light) * 0.6));
  }
  .holo-card .foil-field {
    opacity: calc(
      var(--print-response) * min(1, 0.34 + var(--hyp) * 0.94 + var(--turn-light) * 0.68)
    );
  }
  .holo-card.chrome .foil-field {
    opacity: calc(var(--print-response) * min(0.84, 0.12 + var(--hyp) * 0.7));
  }
  .foil-field:has(:global(.optics.ready)) > span {
    display: none;
  }
  .hero-layer,
  .overlay-layer,
  .tint {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .tint {
    mask: var(--foil-mask) center/100% 100%;
    background: var(--finish-tint);
    mix-blend-mode: color;
    opacity: 0.68;
  }
  .simulated .card-image {
    filter: saturate(1.06) contrast(1.05);
  }
  .hero-layer {
    clip-path: inset(0);
    mask-size: 100% 100%;
    mask-mode: alpha;
    z-index: 5;
    transform: translate(
        calc(var(--lift-x) + var(--offset-x)),
        calc(var(--lift-y) + var(--offset-y))
      )
      scale(var(--zoom));
    transition: transform 0.14s ease-out;
    filter: drop-shadow(0 1.1cqw 1.4cqw #060b1c48);
  }
  .overlay-layer {
    z-index: 6;
  }
  .layered .card-front,
  .layered .shared-uv {
    overflow: visible;
  }
  .layered .card-front {
    clip-path: inset(0 round 2%);
  }
  .layered .card-image {
    border-radius: inherit;
  }
  .simulation-label {
    position: absolute;
    top: 2.2%;
    right: 3%;
    background: #111825c9;
    color: white;
    border-radius: 1cqw;
    padding: 0.65cqw 1.55cqw;
    font-size: 3.1cqw;
    z-index: 9;
    letter-spacing: 0.06em;
  }
  .layered .foil-field {
    transform: translate(calc(-0.25 * var(--lift-x)), calc(-0.25 * var(--lift-y))) scale(0.98);
  }
  .layered .foil-field {
    clip-path: inset(0 round 2%);
  }
  .foil-pattern,
  .foil-rainbow,
  .foil-reflection {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .foil-rainbow {
    background: var(--spectrum) var(--light-x) var(--light-y) / 245% 130% no-repeat;
    opacity: 0.77;
  }
  .foil-pattern {
    background: var(--foil-texture, none) center / 100% 100%;
    mask: radial-gradient(
      ellipse 62% 39% at var(--reflection-x) var(--reflection-y),
      black 4%,
      #000c 34%,
      transparent 100%
    );
  }
  .foil-reflection {
    background: radial-gradient(
      ellipse 39% 21% at var(--reflection-x) var(--reflection-y),
      #fff9,
      var(--reflected-color) 24%,
      transparent 100%
    );
    opacity: 0.68;
  }
  .foil-silver {
    /* The pair of highlights is painted in the same coordinates as the
       original scan. A plain Chrome card uses the tight silver ridge only. */
    background: linear-gradient(
        var(--light-axis),
        transparent 44%,
        #f1fcff22 47%,
        #fff9 49.7%,
        #eaf5ff63 51%,
        transparent 56%
      )
      var(--light-x) var(--light-y) / 218% 128% no-repeat;
    mix-blend-mode: screen;
    opacity: calc(var(--print-response) * min(0.87, var(--hyp) * 0.8 + var(--turn-light) * 0.45));
  }
  .prism .foil-pattern {
    background-image: var(--foil-texture, url('/textures/cardlab-prism-facets.svg'));
  }
  .prism .foil-reflection {
    background-image:
      radial-gradient(
        ellipse 30% 15% at var(--reflection-x) var(--reflection-y),
        #f9fff4a8,
        transparent 98%
      ),
      radial-gradient(
        ellipse 54% 31% at var(--reflection-x) var(--reflection-y),
        #7ec1ffc7,
        #c38df562 40%,
        transparent 100%
      );
  }
  .chrome .foil-field {
    --spectrum: linear-gradient(var(--light-axis), transparent 25%, #e2edfb 48%, transparent 64%);
  }
  .gold .foil-field,
  .superfractor .foil-field {
    --reflected-color: #ffe09bbf;
    --spectrum: linear-gradient(
      var(--light-axis),
      transparent 24%,
      #977347 35%,
      #ddac49 41%,
      #ffdb7a 47%,
      #fff8cf 50%,
      #ffc766 54%,
      #c59243 62%,
      transparent 73%
    );
  }
  .superfractor .foil-pattern {
    background-image:
      repeating-radial-gradient(circle at 52% 50%, #fff0 0 1px, #fff6 1.35px 1.8px, #fff0 2px 3px),
      conic-gradient(
        from calc(var(--px) * 1.5deg),
        #f9de8d33,
        #fff6cacc,
        #a77a2922,
        #f8df8c88,
        #fffce0,
        #b48b3a22,
        #f9de8d33
      );
    background-size: 8% 6%;
  }
  .frozen .foil-field {
    --spectrum: linear-gradient(
      var(--light-axis),
      transparent 30%,
      #79b4d9 39%,
      #d0f7fe 47%,
      #f1f8ff 51%,
      #abcfed 58%,
      transparent 69%
    );
  }
  .ink-protection {
    background-size: 100% 100%;
    position: absolute;
    inset: 0;
    z-index: 3;
    mask-image: var(--ink-mask);
    mask-size: 100% 100%;
    mask-repeat: no-repeat;
    mask-mode: alpha;
    pointer-events: none;
  }
  .clearcoat {
    position: absolute;
    inset: 0;
    z-index: 4;
    pointer-events: none;
    mask: var(--foil-mask) center / 100% 100% no-repeat;
    opacity: calc(var(--print-response) * min(0.78, var(--hyp) * 0.64 + var(--turn-light) * 0.32));
    background: linear-gradient(
        var(--light-axis),
        transparent 28%,
        #f2fcff12 38%,
        #fff2 44%,
        transparent 53%
      )
      var(--light-x) var(--light-y) / 198% 124% no-repeat;
    box-shadow: inset 0 0 0 1px #ffffff71;
    border-radius: inherit;
  }
  .image-unavailable {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-rows: 48% minmax(0, 1fr);
    overflow: hidden;
    border-radius: inherit;
    color: #242521;
    background: #f7f4ec;
    box-shadow: inset 0 0 0 1px #312e2929;
    font-family: Inter, system-ui, sans-serif;
  }
  .record-plate {
    position: relative;
    overflow: hidden;
    background: linear-gradient(
      125deg,
      color-mix(in srgb, var(--record-ink) 87%, #000),
      var(--record-ink) 65%,
      color-mix(in srgb, var(--record-accent) 29%, var(--record-ink))
    );
    color: #fffcf1;
    border-bottom: 0.85cqw solid var(--record-accent);
  }
  .record-plate::before {
    position: absolute;
    content: '';
    inset: 0;
    background: linear-gradient(
      115deg,
      color-mix(in srgb, var(--record-accent) 55%, #fff4),
      var(--record-accent)
    );
    mask: url('/textures/cardlab-record-ball.svg') center / cover no-repeat;
    opacity: 0.77;
  }
  .record-number {
    position: absolute;
    left: 6.7%;
    top: 14%;
    font: 550 5.7cqw/1 var(--mono, ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.035em;
  }
  .record-body {
    display: grid;
    grid-template-rows: auto 1fr auto;
    align-items: center;
    gap: 1.7cqw;
    padding: 3.5cqw 6.4cqw 4.5cqw;
  }
  .catalog-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1cqw;
    font-size: clamp(8px, 3.6cqw, 16px);
    line-height: 1.2;
    color: #5b5a53;
  }
  .record-player {
    display: grid;
    align-content: center;
    gap: 1.7cqw;
  }
  .record-player strong {
    font-size: clamp(12px, var(--player-size), 57px);
    font-weight: 690;
    line-height: 0.99;
    letter-spacing: -0.05em;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }
  .record-player > span {
    color: color-mix(in srgb, var(--record-ink) 80%, #3e3d35);
    font-size: clamp(8px, 4.1cqw, 20px);
    font-weight: 570;
    line-height: 1.08;
  }
  .record-edition {
    align-self: end;
    display: block;
    padding-top: 2.2cqw;
    border-top: 1px solid #49473e49;
    color: #3e3e37;
    font-size: clamp(8px, 4.4cqw, 22px);
    font-weight: 550;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .reference-frame {
    position: absolute;
    top: 7%;
    bottom: 7%;
    right: 6.4%;
    width: 52%;
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }
  .reference-frame img {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    box-shadow: 0 1px 4px #09090970;
  }
  .has-reference .record-plate::before {
    opacity: 0.22;
  }
  .reference-caption {
    position: absolute;
    bottom: 12%;
    left: 6.7%;
    max-width: 32%;
    font-size: clamp(8px, 4.1cqw, 22px);
    line-height: 1.35;
    color: #fffcf1;
  }
  .card-back {
    overflow: hidden;
    transform: rotateY(180deg) translateZ(2.2px);
    background-color: #292b2c;
    isolation: isolate;
  }
  .opaque-sleeve {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background:
      repeating-linear-gradient(126deg, #c2d8ff12 0 0.55px, transparent 0.55px 2.5px),
      repeating-linear-gradient(57deg, #02100c1c 0 0.7px, transparent 0.7px 2.7px),
      radial-gradient(ellipse at 18% 7%, #233916 0, transparent 41%),
      radial-gradient(ellipse at 88% 95%, #402947 0, transparent 52%),
      radial-gradient(ellipse at 54% 46%, #2f4055, #172235 48%, #131a29 94%);
    box-shadow:
      inset 0 0 0 1px #101111,
      inset 1.5px 1px 1px 1px #d9ddf78c,
      inset -2px -2px 3px #050b17;
  }
  .court-emboss {
    position: absolute;
    inset: 0;
    mask: url('/textures/cardlab-court-emboss.svg') center / 100% 100% no-repeat;
    background: linear-gradient(
      142deg,
      #e6fbef,
      #8cb5d2 26%,
      #d4aff5 45%,
      #a7d9ff 62%,
      #b6c7ad 82%,
      #906c9c
    );
  }
  .reverse-foil,
  .reverse-foil span {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .reverse-foil {
    --reverse-x: calc((50 + var(--holo-yaw) * 2.8) * 1%);
    --reverse-y: calc((50 + var(--holo-pitch) * 2.5) * 1%);
    --reverse-axis: calc(124deg + var(--holo-yaw) * 0.8deg + var(--holo-pitch) * 0.42deg);
    z-index: 2;
    mask: url('/textures/cardlab-reverse-foil.svg') center / 100% 100% no-repeat;
    opacity: calc(var(--reverse-response) * min(0.94, var(--hyp) + var(--turn-light) * 0.78));
  }
  .reverse-foil.sleeve-foil {
    mix-blend-mode: screen;
    mask: url('/textures/cardlab-court-emboss.svg') center / 100% 100% no-repeat;
    opacity: calc(var(--sleeve-response) * min(1, 0.2 + var(--hyp) + var(--turn-light) * 0.9));
  }
  .reverse-diffraction {
    background:
      radial-gradient(ellipse 30% 19% at var(--reverse-x) var(--reverse-y), #e6fbffcf, transparent),
      linear-gradient(
          var(--reverse-axis),
          transparent 14%,
          #996cf9 28%,
          #407dff 36%,
          #76ebf6 43%,
          #b8ffe1 48%,
          #fff1a8 53%,
          #ffaf97 59%,
          #e578dc 65%,
          #747dff 72%,
          transparent 86%
        )
        var(--reverse-x) var(--reverse-y) / 192% 143% no-repeat;
    mask: radial-gradient(
      ellipse 102% 75% at var(--reverse-x) var(--reverse-y),
      black 13%,
      #000d 48%,
      transparent
    );
  }
  .reverse-specular {
    background:
      linear-gradient(
          var(--reverse-axis),
          transparent 39%,
          #acfaff44 43%,
          #fff6ddf0 47.5%,
          #fff 49%,
          #e9e5ff55 52%,
          transparent 59%
        )
        var(--reverse-x) center / 220% 135% no-repeat,
      url('/textures/cardlab-prism-facets.svg') center / 100% 100%;
    mask: radial-gradient(
      ellipse 58% 35% at var(--reverse-x) var(--reverse-y),
      black,
      transparent 95%
    );
  }
  .art-note {
    position: absolute;
    z-index: 5;
    right: 3%;
    bottom: 2.5%;
    padding: 2px 5px;
    border-radius: 3px;
    background: #20221ee6;
    color: #fff;
    font-size: clamp(8px, 3cqw, 12px);
  }
  .no-motion .card-gimbal {
    transform: none;
    transition: none;
  }
  .no-motion .card-rotator {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .card-gimbal {
      transition: none;
      transform: none;
    }
    .card-rotator {
      transition: none;
    }
  }
</style>
