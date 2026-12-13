<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import HoloCard from './HoloCard.svelte';
  import { appState } from '../app-state.svelte';
  import CardInspector from '../ui/CardInspector.svelte';
  import wrapperFolds from './wrapper-folds.svg?url';
  import FoilBurst from './FoilBurst.svelte';
  import TearRibbons from './TearRibbons.svelte';
  import { quality } from '../render/quality.svelte';
  import SeamLight from './SeamLight.svelte';
  import { createExperienceAudio } from './audio';
  import { SpringValue, stepSprings } from './spring';
  import { TearGeometry, clamp, type TearFrame } from './tear';
  import {
    fanCardPose,
    releasedCardPose,
    orbitBegins,
    orbitDuration,
    landingDuration,
    dealInterval,
    type ReleaseOrigin,
  } from './layout';
  import type { ExperiencePhase, PackExperienceProps } from './types';
  import type { CardFaceState } from '../domain';

  let {
    cards,
    openingId,
    packTitle = 'CHROME / HOBBY',
    wrapper,
    revealStyle = 'classic',
    disabled = false,
    paused = false,
    initiallyOpened = false,
    cardFaces,
    onturn,
    onopen,
    soundEnabled = true,
    immersive = false,
    oncomplete,
  }: PackExperienceProps = $props();
  // Retailer photographs are part of the local gallery only. Public builds use the studio wrapper.
  const hobbyWrapper = $derived(!wrapper && immersive && import.meta.env.MODE !== 'public');
  const wrapperFront =
    import.meta.env.MODE === 'public' ? undefined : 'url("/previews/hobby-wrapper/front.webp")';
  const wrapperBack =
    import.meta.env.MODE === 'public' ? undefined : 'url("/previews/hobby-wrapper/back.webp")';
  let phase = $state<ExperiencePhase>('sealed');
  let entering = $state(false);
  let floating = $state(true);
  let entryElapsed = 0;
  let localFaces = $state<CardFaceState[]>([]);
  let facing = $derived(cardFaces ?? localFaces);
  let muted = $state(false);
  let reducedMotion = $state(false);
  let coarsePointer = $state(false);
  let peekVisible = $state(false);
  let inspectIndex = $state<number | null>(null);
  let inspectBack = $state(false);
  let stageWidth = $state(800);
  let stageHeight = $state(700);
  let packWidth = $state(248);
  let packHeight = $state(420);
  let releasePackY = $state(0);
  let releaseTilt = $state({ rx: 0, ry: 0, flapX: 0, flapZ: 0 });
  let tearFrame = $state<TearFrame | null>(null);
  let progress = $state(0);
  let seamSpeed = $state(0);
  let packView = $state({ x: 0, y: 0, rx: 0, ry: 0, rz: 0, squeeze: 0, flapX: 0, flapZ: 0 });
  let releaseElapsed = $state(0);
  let burstOrigin = $state<{ x: number; y: number; width: number } | null>(null);
  let landingCues = $state<number[]>([]);
  let stageElement: HTMLElement;
  let packElement: HTMLDivElement;
  let grabElement = $state<HTMLButtonElement>(null!);
  let inspectionDialog = $state<HTMLDialogElement>(null!);
  let currentOpening = '';
  let committing = false;
  let mounted = false;
  let raf = 0;
  let previousTime = 0;
  let clock = $state(0);
  let direction = $state(1);
  let geometry = $state.raw(new TearGeometry());
  let audio: ReturnType<typeof createExperienceAudio> | undefined;
  let peekTimer: ReturnType<typeof setTimeout> | undefined;
  let completedOpening = '';
  let ignoreClick = false;
  let openedByKeyboard = false;
  let touchCard = $state<{ index: number; x: number; y: number } | null>(null);
  let focusedCard = $state<number | null>(null);
  let hoverSprings: SpringValue[] = [];
  let lifts = $state.raw<number[]>([]);
  let flipSprings: SpringValue[] = [];
  let castShadows = $state<HTMLElement[]>([]);
  let kicks = $state.raw<number[]>([]);
  let seenOnTable = $state<boolean[]>([]);
  let pendingEdges = new Map<number, boolean>();
  let stageLightId = 0;
  let edgeLight = $state<Record<number, number>>({});
  let stageLight = $state<{ id: number; x: number; y: number } | null>(null);
  let inspectionTrigger: HTMLElement | null = null;
  let releaseOrigin = $state.raw<ReleaseOrigin>({ x: 0, y: 0, rotation: 0, packHeight: 420 });
  let cardWidth = $derived(packWidth * 0.84);
  let ratios = $state<number[]>([]);
  // All sealed sleeves land in fixed slots. A landscape print can then turn in its own slot.
  let slots = $derived(
    cards.map((_, index) =>
      fanCardPose(cards.length - 1 - index, cards.length, stageWidth, stageHeight, cardWidth),
    ),
  );
  let touchTimeout: ReturnType<typeof setTimeout>;
  const pointer = { x: 0, y: 0, inside: false };
  let lastShake = -1000;
  let drag: {
    id: number;
    x: number;
    y: number;
    start: number;
    moved: boolean;
    steer: number;
    dy: number;
    restingY: number;
  } | null = null;
  const pose = {
    x: new SpringValue(0, 0.45, 0.24),
    y: new SpringValue(0, 0.45, 0.24),
    rx: new SpringValue(0, 0.4, 0.22),
    ry: new SpringValue(0, 0.4, 0.22),
    rz: new SpringValue(0, 0.45, 0.27),
    squeeze: new SpringValue(0, 0.3, 0.4),
  };
  const tear = new SpringValue(0, 0.1);
  const flapX = new SpringValue(0, 0.3, 0.2);
  const flapZ = new SpringValue(0, 0.28, 0.35);
  const springs = [...Object.values(pose), tear, flapX, flapZ];
  let revealedCount = $derived(facing.filter((side) => side !== 'unseen').length);
  let inspectedCard = $derived(inspectIndex === null ? undefined : cards[inspectIndex]);
  let fanStyles = $derived(cards.map((_, index) => fanStyle(index)));
  let opened = $derived(phase === 'releasing' || phase === 'spread');
  let effectiveMuted = $derived(muted || !soundEnabled);
  let summary = $derived(
    `${cards.filter((card) => card.material !== 'chrome').length} 张带虹彩材质的卡面。提示只读取本包既定结果。`,
  );

  function reset(id: string, restore = false): void {
    burstOrigin = null;
    landingCues = [];
    if (grabElement && drag && grabElement.hasPointerCapture(drag.id))
      grabElement.releasePointerCapture(drag.id);
    drag = null;
    ignoreClick = false;
    openedByKeyboard = false;
    touchCard = null;
    focusedCard = null;
    hoverSprings = cards.map(() => new SpringValue(0, 0.45, 0.22));
    ratios = cards.map(() => 5 / 7);
    lifts = cards.map(() => 0);
    flipSprings = cards.map(() => new SpringValue(0, 0.53, 0.36));
    kicks = cards.map(() => 0);
    seenOnTable = cards.map((_, index) => restore && cardFaces?.[index] !== 'unseen');
    pendingEdges.clear();
    edgeLight = {};
    stageLight = null;
    seamSpeed = 0;
    clearTimeout(touchTimeout);
    committing = false;
    phase = restore ? 'spread' : 'sealed';
    floating = !restore;
    geometry = new TearGeometry();
    progress = 0;
    direction = 1;
    tearFrame = null;
    releaseElapsed = restore ? 2 : 0;
    localFaces = cards.map(() => (restore ? 'front' : 'unseen'));
    peekVisible = false;
    clearTimeout(peekTimer);
    for (const spring of springs) spring.reset(0);
    entering =
      typeof window !== 'undefined' &&
      immersive &&
      !restore &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    entryElapsed = 0;
    if (entering) {
      pose.x.x = window.innerWidth * 0.62;
      pose.y.x = -50;
      pose.ry.x = -175;
      pose.rz.x = 16;
      schedule();
    }
    packView = { x: 0, y: 0, rx: 0, ry: 0, rz: 0, squeeze: 0, flapX: 0, flapZ: 0 };
    audio?.setRip(0);
    closeInspection();
    currentOpening = id;
  }
  $effect(() => {
    const id = openingId;
    untrack(() => {
      if (id !== currentOpening) reset(id, initiallyOpened);
    });
  });
  $effect(() => {
    if (
      opened &&
      (!immersive || phase === 'spread') &&
      cards.length &&
      revealedCount === cards.length &&
      completedOpening !== openingId
    ) {
      completedOpening = openingId;
      oncomplete?.(openingId, openedByKeyboard);
    }
  });
  $effect(() => {
    const enabled = soundEnabled;
    untrack(() => {
      audio?.setMuted(muted || !enabled);
    });
  });
  $effect(() => {
    if (paused) {
      burstOrigin = null;
      stageLight = null;
      edgeLight = {};
      pendingEdges.clear();
      untrack(() => {
        cancelAnimationFrame(raf);
        raf = 0;
        const session = drag;
        drag = null;
        pointer.inside = false;
        if (session && grabElement?.hasPointerCapture(session.id))
          grabElement.releasePointerCapture(session.id);
        audio?.setRip(0);
      });
    } else untrack(schedule);
  });

  function schedule(): void {
    if (!mounted || paused || raf) return;
    previousTime = performance.now();
    raf = requestAnimationFrame(animate);
  }
  function animate(now: number): void {
    raf = 0;
    if (!mounted || paused) return;
    const frameSeconds = Math.max(0, (now - previousTime) / 1000);
    const dt = Math.min(frameSeconds, 0.05);
    if (entering) {
      entryElapsed += frameSeconds;
      if (entryElapsed >= 0.95) entering = false;
    }
    previousTime = now;
    clock += dt;
    if (immersive && !opened && !reducedMotion && !disabled) {
      const damping = drag?.moved ? 0.25 : 1;
      const nx = pointer.inside ? clamp((pointer.x / stageWidth) * 2 - 1, -1, 1) : 0;
      const ny = pointer.inside ? clamp((pointer.y / stageHeight) * 2 - 1, -1, 1) : 0;
      const tug =
        drag?.moved && !tear.to
          ? Math.sign(drag.dy) * 170 * (1 - 1 / (1 + Math.abs(drag.dy) / 170))
          : 0;
      pose.y.to = drag ? drag.restingY + tug : 0;
      if (!drag?.moved) pose.ry.to = nx * 22;
      pose.rx.to = -ny * 16 * damping - pose.squeeze.x * 6;
      pose.rz.to = -direction * progress * (drag?.moved ? 5.5 : 2);
      pose.squeeze.to = tug ? -Math.abs(tug) / 90 : drag?.moved && progress > 0 ? 1 : 0;
    }
    stepSprings(springs, dt);
    progress = clamp(tear.x, 0, 1);
    if (phase === 'tearing' && !committing) {
      seamSpeed = reducedMotion ? 0 : Math.min(1, Math.abs(tear.v) * 0.42);
      if (!tearFrame || !tear.settled)
        tearFrame = geometry.frame(
          progress,
          direction,
          packElement?.offsetWidth ?? 250,
          coarsePointer ? 8 : 12,
          reducedMotion ? 0 : tear.v,
          clock,
        );
      audio?.setRip(Math.min(1, Math.abs(tear.v) * 0.3));
      if (progress > 0.985 && tear.to >= 1) void releaseCards();
    } else audio?.setRip(0);
    if (phase === 'releasing') {
      const previousElapsed = releaseElapsed;
      const duration = reducedMotion
        ? 0
        : immersive
          ? orbitBegins(cards.length, releaseOrigin.packHeight) +
            (cards.length - 1) * dealInterval +
            orbitDuration +
            landingDuration
          : 1.05;
      releaseElapsed = Math.min(duration, releaseElapsed + frameSeconds);
      if (immersive && !reducedMotion && !document.hidden && frameSeconds < 0.25) {
        const firstLanding = orbitBegins(cards.length, releaseOrigin.packHeight) + orbitDuration;
        for (let i = 0; i < cards.length; i++) {
          const landing = firstLanding + i * dealInterval;
          if (previousElapsed < landing && releaseElapsed >= landing) {
            audio?.land(i, cards.length);
            landingCues = [...landingCues, i];
          }
        }
      }
      if (releaseElapsed >= duration) {
        phase = 'spread';
        if (immersive && openedByKeyboard) void focusFirstCard();
      }
    }
    if (immersive && phase === 'spread' && !reducedMotion) {
      const target = touchCard?.index ?? focusedCard;
      for (let i = 0; i < hoverSprings.length; i++) hoverSprings[i].to = i === target ? 1 : 0;
      if (hoverSprings.some((spring) => !spring.settled)) {
        stepSprings(hoverSprings, dt);
        lifts = hoverSprings.map((spring) => spring.x);
      }
      if (flipSprings.some((spring) => !spring.settled)) {
        stepSprings(flipSprings, dt);
        kicks = flipSprings.map((spring) => spring.x);
      }
    }
    if (phase !== 'spread')
      packView = {
        x:
          pose.x.x +
          (immersive && opened && !reducedMotion
            ? direction * Math.min(1, releaseElapsed) * 110
            : 0),
        y:
          pose.y.x +
          (immersive && opened && !reducedMotion
            ? packHeight * (2.1 * releaseElapsed + 4.7 * releaseElapsed ** 2)
            : 0),
        rx: pose.rx.x,
        ry:
          pose.ry.x +
          (immersive && opened && !reducedMotion
            ? direction * 155 * Math.min(1, releaseElapsed / 0.37)
            : 0),
        rz:
          pose.rz.x + (immersive && opened && !reducedMotion ? direction * 68 * releaseElapsed : 0),
        squeeze: pose.squeeze.x,
        flapX: flapX.x,
        flapZ: flapZ.x,
      };
    if (
      !document.hidden &&
      (entering ||
        phase === 'releasing' ||
        springs.some((spring) => !spring.settled) ||
        (!reducedMotion &&
          (hoverSprings.some((spring) => !spring.settled) ||
            flipSprings.some((spring) => !spring.settled))))
    )
      raf = requestAnimationFrame(animate);
  }
  function catchPack(): void {
    if (!immersive || !floating || !packElement || reducedMotion) return;
    // Transfer the compositor's exact resting pose to the springs at the moment of contact.
    const current = getComputedStyle(packElement).transform;
    if (current !== 'none') {
      const matrix = new DOMMatrixReadOnly(current);
      pose.y.x += matrix.m42;
      pose.rz.x += Math.atan2(matrix.m12, matrix.m11) * (180 / Math.PI);
    }
    floating = false;
  }
  async function releaseCards(skipAnimation = false): Promise<void> {
    if (opened || committing || paused) return;
    committing = true;
    const id = openingId;
    const session = drag;
    drag = null;
    if (session && grabElement?.hasPointerCapture(session.id))
      grabElement.releasePointerCapture(session.id);
    audio?.setRip(0);
    try {
      await onopen?.(id);
    } catch {
      if (mounted && openingId === id) reset(id);
      return;
    }
    if (!mounted || openingId !== id) return;
    committing = false;
    tear.reset(1);
    progress = 1;
    tearFrame = geometry.frame(
      1,
      direction,
      packElement?.offsetWidth ?? 250,
      coarsePointer ? 8 : 12,
      0,
      clock,
    );
    releaseElapsed = 0;
    const seam = Math.max(...geometry.vertices.map((v) => v.y));
    releasePackY = pose.y.x;
    releaseTilt = { rx: pose.rx.x, ry: pose.ry.x, flapX: flapX.x, flapZ: flapZ.x };
    releaseOrigin = {
      x: pose.x.x,
      y: pose.y.x + packHeight * (seam / 100 - 0.11),
      rotation: pose.rz.x,
      packHeight,
    };
    if (immersive && !paused && !reducedMotion && !skipAnimation) {
      const pack = packElement.getBoundingClientRect();
      const stage = stageElement.getBoundingClientRect();
      burstOrigin = {
        x: pack.left - stage.left + pack.width / 2,
        y: pack.top - stage.top + pack.height * 0.13,
        width: pack.width,
      };
    }
    seenOnTable = cards.map((_, i) => facing[i] === 'front');
    phase = reducedMotion || skipAnimation ? 'spread' : 'releasing';
    if (immersive) {
      entering = false;
      if (phase === 'spread' && openedByKeyboard) void focusFirstCard();
    }
    peekVisible = false;
    audio?.setRip(0);
    if (!paused) audio?.burst();
    pose.y.to = immersive ? 0 : 145;
    pose.rx.to = pose.ry.to = 0;
    pose.rz.to = direction * 14;
    schedule();
  }
  function finishTear(): void {
    if (disabled || paused || committing || !cards.length || opened) return;
    audio?.unlock();
    catchPack();
    if (reducedMotion) {
      void releaseCards();
      return;
    }
    phase = 'tearing';
    tear.configure(immersive ? (tear.to ? 0.18 : 0.52) : 0.38, 0.03);
    tear.to = 1;
    flapX.to = -38;
    flapZ.to = 24;
    schedule();
  }
  function skip(): void {
    if (disabled || !cards.length || committing) return;
    if (phase === 'releasing') {
      releaseElapsed = 2;
      phase = 'spread';
      burstOrigin = null;
      entering = false;
      landingCues = [];
      audio?.setRip(0);
      if (openedByKeyboard) void focusFirstCard();
      return;
    }
    const session = drag;
    drag = null;
    if (session && grabElement?.hasPointerCapture(session.id))
      grabElement.releasePointerCapture(session.id);
    audio?.unlock();
    if (!opened) void releaseCards(true);
    audio?.setRip(0);
  }
  function shake(): void {
    const now = performance.now();
    if (disabled || !cards.length || opened || drag || tear.to > 0.05 || now - lastShake < 320)
      return;
    lastShake = now;
    audio?.unlock();
    audio?.shake();
    if (!reducedMotion) {
      pose.x.v += 410;
      pose.y.v -= 170;
      pose.rz.v -= 210;
      pose.squeeze.v += immersive ? 11 : 3.5;
      schedule();
    }
    peekVisible = true;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(
      () => {
        peekVisible = false;
      },
      immersive ? 1350 : 3200,
    );
  }
  function beginDrag(event: PointerEvent): void {
    if (event.button !== 0 || paused || disabled || committing || !cards.length || opened || drag)
      return;
    ignoreClick = false;
    audio?.unlock();
    audio?.grab();
    if (immersive) {
      entering = false;
      catchPack();
      // A pack caught on its way in settles under the pointer.
      pose.x.v = 0;
      pose.x.to = pose.x.x;
      pose.ry.v = 0;
    }
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: tear.to,
      moved: false,
      steer: 0,
      dy: 0,
      restingY: pose.y.x,
    };
    grabElement.setPointerCapture(event.pointerId);
    schedule();
  }
  function moveDrag(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id || opened) return;
    if (event.pointerType === 'mouse' && !event.buttons) {
      endDrag(event);
      return;
    }
    const dx = event.clientX - drag.x;
    let dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      tear.configure(0.085);
    }
    if (tear.to === 0) {
      drag.dy = dy;
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 0.5) {
        pose.squeeze.to = -Math.min(0.8, Math.abs(dy) / 120);
        schedule();
        return;
      }
      direction = dx < 0 ? -1 : 1;
      drag.y = event.clientY;
      dy = 0;
    }
    phase = 'tearing';
    const width = packElement?.offsetWidth ?? 250;
    const delta = (dx * direction) / (width * 0.85);
    tear.to = clamp(drag.start + delta, tear.to, 1);
    if (immersive)
      pose.x.to = direction * Math.min(19, width * 0.066) * Math.sin(tear.to * Math.PI);
    flapZ.to = 6 + tear.to * 14 + clamp(-dy * 0.16, -6, 22);
    flapX.to = -(8 + tear.to * 22) - clamp(-dy * 0.2, 0, 24);
    pose.ry.to = clamp(dx / 14, -15, 15);
    pose.rz.to = -direction * progress * 3;
    pose.squeeze.to = 0.28;
    const slope = clamp(dy / Math.max(60, Math.abs(dx)), -0.7, 0.7) * 0.69;
    drag.steer += (slope - drag.steer) * 0.3;
    geometry.steer(drag.steer, progress, direction);
    schedule();
  }
  function endDrag(event: PointerEvent, interrupted = false): void {
    if (!drag || event.pointerId !== drag.id) return;
    const session = drag;
    drag = null;
    // The wrapper can move while a finger is down. Commit a caught tap on
    // pointerup; browsers can retarget the synthesized click after capture ends.
    const tapped =
      !session.moved && Math.hypot(event.clientX - session.x, event.clientY - session.y) < 6;
    ignoreClick = true;
    if (grabElement?.hasPointerCapture(session.id)) grabElement.releasePointerCapture(session.id);
    pose.x.to = pose.ry.to = pose.squeeze.to = 0;
    if (!interrupted && (tapped || (session.moved && tear.to > 0.55))) {
      openedByKeyboard = false;
      finishTear();
    } else {
      flapZ.to = 3 + tear.to * 10;
      flapX.to = -tear.to * 14;
    }
    audio?.setRip(0);
    schedule();
  }
  function activateSeal(event: MouseEvent): void {
    if (ignoreClick && event.detail !== 0) {
      ignoreClick = false;
      return;
    }
    openedByKeyboard = event.detail === 0;
    finishTear();
  }
  async function focusFirstCard(): Promise<void> {
    await tick();
    if (!mounted || paused || document.activeElement !== document.body) return;
    stageElement
      .querySelector<HTMLButtonElement>('.fan-card:last-child > button')
      ?.focus({ preventScroll: true });
  }
  function turnCard(index: number): void {
    if (!opened || paused || (immersive && phase !== 'spread') || disabled) return;
    audio?.unlock();
    const toFront = facing[index] !== 'front';
    if (immersive) pendingEdges.set(index, toFront && facing[index] === 'unseen');
    else audio?.flip(index, cards.length);
    if (immersive && !reducedMotion) {
      flipSprings[index].v = Math.min(1050, flipSprings[index].v + (toFront ? 820 : 450));
      schedule();
    }
    if (onturn) onturn(openingId, index);
    else localFaces[index] = facing[index] === 'front' ? 'back' : 'front';
  }
  function revealEdge(index: number, front: boolean): void {
    if (front) seenOnTable[index] = true;
    if (!pendingEdges.has(index) || paused || phase !== 'spread') return;
    const first = pendingEdges.get(index);
    pendingEdges.delete(index);
    const card = cards[index];
    const run = card.instance?.serial?.printRun;
    const limited = (!!run && run <= 25) || (card.tier ?? 0) >= 3;
    const foil = card.material !== 'chrome' || !!run || !!card.tier;
    audio?.flip(index, cards.length, first && foil ? (limited ? 'limited' : 'foil') : 'paper');
    if (!first || !foil || reducedMotion || revealStyle === 'quiet') return;
    edgeLight[index] = (edgeLight[index] ?? 0) + 1;
    if ((run && run <= 5) || (card.tier ?? 0) >= 3 || revealStyle === 'flare') {
      const slot = slots[index];
      stageLight = { id: ++stageLightId, x: stageWidth / 2 + slot.x, y: stageHeight / 2 + slot.y };
    }
  }
  function revealAll(): void {
    if (!opened) return;
    audio?.unlock();
    localFaces = cards.map(() => 'front');
    audio?.flip(0, cards.length);
  }
  async function inspect(index: number, trigger?: HTMLElement): Promise<void> {
    if (facing[index] === 'unseen') {
      turnCard(index);
      return;
    }
    inspectionTrigger = trigger ?? null;
    inspectIndex = index;
    if (immersive) return;
    inspectBack = false;
    await tick();
    inspectionDialog?.showModal();
  }
  function closeInspection(): void {
    inspectionDialog?.close();
    inspectIndex = null;
    inspectBack = false;
    inspectionTrigger?.focus({ preventScroll: true });
    inspectionTrigger = null;
  }
  function measureFace(wrapper: HTMLElement, index: number) {
    const button = wrapper.querySelector('.holo-card');
    if (!immersive || !button) return;
    // ResizeObserver reports untransformed dimensions only when the visible face changes size.
    // Foil shimmer, tilt, and the physics loop do not invalidate these readings.
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) ratios[index] = width / height;
    });
    observer.observe(button);
    return { destroy: () => observer.disconnect() };
  }
  function projectShadow(index: number, angle: number): void {
    // A card viewed edge-on still casts a thin shadow from the oblique studio light.
    const projected = 0.085 + 0.915 * Math.abs(Math.cos((angle * Math.PI) / 180));
    castShadows[index]?.style.setProperty('--silhouette', projected.toFixed(4));
  }
  function fanStyle(index: number): string {
    if (immersive) {
      const slot = slots[index];
      const inFlight = phase === 'releasing' && !reducedMotion;
      const view = inFlight
        ? releasedCardPose(
            slot,
            index,
            cards.length,
            releaseElapsed,
            stageWidth,
            stageHeight,
            releaseOrigin,
            ratios[index] > 1,
          )
        : slot;
      const lift = reducedMotion ? 0 : (lifts[index] ?? 0);
      const kick = reducedMotion ? 0 : (kicks[index] ?? 0);
      const zIndex = inFlight
        ? Math.round(view.z * 10) + 4000
        : lift > 0.05 || kick > 1
          ? 20
          : cards.length - index;
      const altitude = Math.max(0, view.z + 72 * lift + kick);
      const shadowOpacity =
        (inFlight ? clamp((releaseElapsed - 0.32) * 1.8, 0, 1) : 1) *
        (0.25 - Math.min(0.17, altitude * 0.0011));
      return `--card-width:${cardWidth}px;
        --ratio:${ratios[index] ?? 5 / 7};
        --fan-x:${view.x}px;
        --fan-y:${view.y - 11 * lift - kick * 0.36}px;
        --fan-z:${view.z + 72 * lift + kick}px;
        --fan-r:${view.rotation * (1 - 0.7 * lift)}deg;
        --fan-pitch:${(view.pitch ?? 0) - kick * 0.08}deg;
        --fan-yaw:${view.yaw ?? 0}deg;
        --fan-scale:${view.scale};
        --shadow-y:${view.y + 3 + altitude * 0.16}px;
        --shadow-blur:${2 + Math.min(28, altitude * 0.16)}px;
        --shadow-alpha:${shadowOpacity};
        --reveal-delay:0ms;
        z-index:${zIndex}`;
    }
    const middle = index - (cards.length - 1) / 2;
    const spread = phase === 'spread' || releaseElapsed > 0.15;
    const spacing = Math.min(155, stageWidth / (cards.length + 1));
    const x = spread ? middle * spacing : middle * 2;
    const y = spread ? Math.abs(middle) * 15 - 18 : 76 + index * 2;
    const rotation = spread ? middle * 7 : middle;
    return `--fan-x:${x}px;--fan-y:${y}px;--fan-r:${rotation}deg;--reveal-delay:${reducedMotion ? 0 : index * 32}ms;z-index:${facing[index] === 'front' ? cards.length + index : cards.length - index}`;
  }

  function movePointer(event: PointerEvent): void {
    if (!immersive || paused || inspectIndex !== null || !stageElement) return;
    const bounds = stageElement.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    pointer.inside = x >= 0 && x <= bounds.width && y >= 0 && y <= bounds.height;
    pointer.x = x;
    pointer.y = y;
    // Keep the foil resting at its current height while reaching its inspection control.
    if (event.target instanceof Element && event.target.closest('.inspect-affordance')) return;
    if (phase === 'spread' && event.isPrimary) {
      clearTimeout(touchTimeout);
      // Hit-test the resting cards so lifting an edge away from the pointer
      // cannot repeatedly deactivate and reactivate the very same card.
      touchCard = null;
      for (let index = 0; index < slots.length; index++) {
        const slot = slots[index];
        const dx = x - stageWidth / 2 - slot.x,
          dy = y - stageHeight / 2 - slot.y;
        const r = (slot.rotation * Math.PI) / 180;
        const w = cardWidth * slot.scale;
        const h = w / (ratios[index] ?? 5 / 7);
        const u = 0.5 + (dx * Math.cos(r) + dy * Math.sin(r)) / w;
        const v = 0.5 + (-dx * Math.sin(r) + dy * Math.cos(r)) / h;
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
          touchCard = { index, x: u * 100, y: v * 100 };
          break;
        }
      }
    }
    schedule();
  }
  function releasePointer(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    clearTimeout(touchTimeout);
    touchTimeout = setTimeout(() => {
      touchCard = null;
      schedule();
    }, 1100);
  }
  function cancelPointer(): void {
    if (drag) endDrag({ pointerId: drag.id } as PointerEvent, true);
    pointer.inside = false;
    touchCard = null;
    audio?.setRip(0);
    schedule();
  }
  function keydown(event: KeyboardEvent): void {
    if (
      !immersive ||
      paused ||
      inspectIndex !== null ||
      phase !== 'spread' ||
      event.defaultPrevented ||
      !['ArrowLeft', 'ArrowRight'].includes(event.key)
    )
      return;
    const buttons = Array.from(
      stageElement.querySelectorAll<HTMLButtonElement>('.fan-card > button'),
    ).reverse();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const chosen =
      current < 0
        ? delta > 0
          ? 0
          : buttons.length - 1
        : clamp(current + delta, 0, buttons.length - 1);
    buttons[chosen]?.focus({ preventScroll: true });
    event.preventDefault();
  }

  onMount(() => {
    mounted = true;
    audio = createExperienceAudio();
    audio.setMuted(muted || !soundEnabled);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = window.matchMedia('(pointer: coarse)');
    const updatePreferences = () => {
      reducedMotion = motion.matches;
      coarsePointer = coarse.matches;
      schedule();
    };
    updatePreferences();
    motion.addEventListener('change', updatePreferences);
    coarse.addEventListener('change', updatePreferences);
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width || !entry.contentRect.height) return;
      stageWidth = entry.contentRect.width;
      stageHeight = entry.contentRect.height;
      packWidth = packElement?.offsetWidth || packWidth;
      packHeight = packElement?.offsetHeight || packHeight;
      if (!pointer.inside) {
        pointer.x = stageWidth / 2;
        pointer.y = stageHeight / 2;
      }
      schedule();
    });
    observer.observe(stageElement);
    const visibility = () => {
      if (document.hidden) audio?.setRip(0);
      else schedule();
    };
    document.addEventListener('visibilitychange', visibility);
    const leaveStage = () => {
      pointer.inside = false;
      touchCard = null;
      schedule();
    };
    document.documentElement.addEventListener('pointerleave', leaveStage);
    return () => {
      mounted = false;
      cancelAnimationFrame(raf);
      clearTimeout(peekTimer);
      clearTimeout(touchTimeout);
      if (drag && grabElement?.hasPointerCapture(drag.id))
        grabElement.releasePointerCapture(drag.id);
      observer.disconnect();
      motion.removeEventListener('change', updatePreferences);
      coarse.removeEventListener('change', updatePreferences);
      document.removeEventListener('visibilitychange', visibility);
      document.documentElement.removeEventListener('pointerleave', leaveStage);
      audio?.dispose();
    };
  });
</script>

<svelte:window
  onpointermove={movePointer}
  onpointerdown={movePointer}
  onpointerup={releasePointer}
  onpointercancel={cancelPointer}
  onblur={cancelPointer}
  onkeydown={keydown}
/>

{#snippet packPrint()}
  {#if wrapper}
    <span class="pack-print custom" style:--dye={wrapper.color}>
      {#if wrapper.cover}<img src={wrapper.cover} alt="" />{/if}
      <span class="pack-head"><strong>CardLab</strong><span>PRIVATE EDITION</span></span>
      <span class="pack-series">{packTitle}</span>
      <span class="pack-details"><b>{cards.length} CARDS</b><span>COLLECTOR SERIES</span></span>
    </span>
  {:else if !hobbyWrapper}
    <span class="pack-print">
      <span class="pack-head"><strong>CARDLAB</strong><span>THE COLLECTOR'S EXPERIMENT</span></span>
      <span class="pack-emblem">C<span>L</span><i></i></span>
      <span class="pack-series">CHROME<br /><em>HOBBY STUDY</em></span>
      <span class="pack-details">
        <b>{packTitle}</b><span>{cards.length} CARDS / ORIGINAL DEMO WRAPPER</span>
      </span>
    </span>
  {/if}
{/snippet}

{#snippet foilStrips()}
  {#each tearFrame?.slices ?? [] as slice, index (index)}
    {#if slice.visible}
      <div class="strip-segment" style:transform={slice.transform}>
        <div class="strip-face strip-front" style:clip-path={slice.clip}>
          {@render packPrint()}{#if !hobbyWrapper}<span class="crimp crimp-top"></span>{/if}
          <span class="curl-shade" style:opacity={slice.shade}></span>
        </div>
        <div class="strip-face strip-lining" style:clip-path={slice.liningClip}></div>
        <div class="strip-lip" style:clip-path={slice.lipClip}></div>
      </div>
    {/if}
  {/each}
{/snippet}

<section
  class="experience"
  data-entering={entering}
  class:reduced={reducedMotion}
  class:immersive
  class:opened
  class:releasing={phase === 'releasing'}
  bind:this={stageElement}
  inert={paused}
  aria-label="CardLab 交互开包实验"
>
  {#if immersive && phase === 'releasing' && !paused}
    <button class="skip-deal" onclick={skip}>跳过动画</button>
  {/if}
  {#if !immersive}<div class="stage-label">
      <span class="live-dot"></span> LIVE EXPERIMENT <span>01 / PACK OPENING</span>
    </div>{/if}
  {#if !immersive}
    <div class="studio-grid" aria-hidden="true"></div>
    <div class="stage-halo" aria-hidden="true"></div>
  {/if}
  {#if immersive && !reducedMotion && revealStyle !== 'quiet' && tearFrame && ((phase === 'tearing' && progress > 0.014) || (phase === 'releasing' && releaseElapsed < 0.75))}
    <TearRibbons
      width={stageWidth}
      height={stageHeight}
      {packWidth}
      {packHeight}
      x={opened ? releaseOrigin.x : packView.x}
      y={opened ? releasePackY : packView.y}
      rotation={opened ? releaseOrigin.rotation : packView.rz}
      {direction}
      {progress}
      time={clock}
      flight={opened ? releaseElapsed : 0}
      {geometry}
    />
  {/if}
  {#if burstOrigin && !reducedMotion && revealStyle !== 'quiet'}
    <FoilBurst origin={burstOrigin} onfinish={() => (burstOrigin = null)} />
  {/if}
  {#if stageLight && !reducedMotion}
    {#key stageLight.id}
      <div
        class="table-light"
        aria-hidden="true"
        style:--origin-x={stageLight.x + 'px'}
        style:--origin-y={stageLight.y + 'px'}
        onanimationend={() => (stageLight = null)}
      ></div>
    {/key}
  {/if}
  {#if immersive && opened}
    <div class="table-shadows" aria-hidden="true">
      {#each cards as _, index (index)}
        <i style={fanStyles[index]}><span bind:this={castShadows[index]}></span></i>
      {/each}
    </div>
    {#if !reducedMotion}
      <div class="landing-cues" aria-hidden="true">
        {#each landingCues as index (index)}
          {@const slot = slots[index]}
          {#if slot}
            <i style:--x={slot.x + 'px'} style:--y={slot.y + 'px'}></i>
          {/if}
        {/each}
      </div>
    {/if}
  {/if}
  <div
    class="stage-shadow"
    class:spread-shadow={opened}
    style={immersive
      ? `--shadow-x:${packView.x}px;--shadow-scale:${1 - Math.min(0.3, pose.y.x / 300)};--shadow-opacity:${phase === 'spread' ? 0 : opened ? Math.max(0, 1 - releaseElapsed * 9) : clamp(1 - Math.abs(packView.x) / 300, 0, 1)};`
      : ''}
    aria-hidden="true"
  ></div>

  <div
    class="pack-anchor"
    class:departed={opened}
    class:finished={phase === 'spread'}
    class:afloat={immersive && floating && !reducedMotion}
    style={`--release:${releaseElapsed};--pack-x:${packView.x}px;--pack-y:${packView.y}px;--pack-rx:${packView.rx}deg;--pack-ry:${packView.ry}deg;--pack-rz:${packView.rz}deg;--squeeze:${packView.squeeze};--glint-x:${clamp(-packView.ry * 0.12, -1.5, 3)};--shine-pos:${clamp(50 + packView.ry * 1.2, 20, 80)}%;`}
  >
    <div
      class="pack"
      class:photographed={hobbyWrapper}
      class:under-tension={phase === 'tearing' && !reducedMotion}
      bind:this={packElement}
      style:--seam-x={(tearFrame?.tipX ?? 0) + '%'}
      style:--seam-y={(tearFrame?.tipY ?? 12) + '%'}
      style:--strain={seamSpeed}
      style:--wrapper-folds={`url("${wrapperFolds}")`}
      style:--wrapper-front={hobbyWrapper ? wrapperFront : undefined}
      style:--wrapper-back={hobbyWrapper ? wrapperBack : undefined}
    >
      <div class="pouch-side side-left" aria-hidden="true"></div>
      <div class="pouch-side side-right" aria-hidden="true"></div>
      {#if immersive}<div
          class="pouch-reverse"
          style:clip-path={tearFrame?.bodyBack ?? 'none'}
          aria-hidden="true"
        >
          {#if !hobbyWrapper}
            <b>CardLab</b><span>{packTitle}</span>
            <i class="crimp crimp-top"></i><i class="crimp crimp-bottom"></i>
          {/if}
        </div>{/if}
      <div class="pouch-front" style:clip-path={tearFrame?.body ?? 'none'} aria-hidden="true">
        {@render packPrint()}
        {#if !hobbyWrapper}<span class="crimp crimp-top"></span><span class="crimp crimp-bottom"
          ></span>{/if}
      </div>
      {#if phase === 'tearing' && tearFrame && !reducedMotion}
        <i class="seam-glint" aria-hidden="true"></i>
        {#if immersive && progress > 0.035 && progress < 0.992}
          <SeamLight
            direction={-direction}
            tension={Math.min(1, 0.58 + seamSpeed * 1.02) * Math.min(1, progress * 7)}
          />
        {/if}
      {/if}
      {#if tearFrame}<div
          class="body-lip"
          style:clip-path={tearFrame.lip}
          aria-hidden="true"
        ></div>{/if}
      {#if immersive && tearFrame}
        <i class="foil-mouth" style:clip-path={tearFrame.mouth} aria-hidden="true"></i>
      {/if}
      {#if !immersive || !opened}
        <div
          class="tear-flap"
          style:transform-origin={`${tearFrame?.tipX ?? 0}% ${tearFrame?.tipY ?? 12}%`}
          style:transform={`rotateZ(${packView.flapZ * direction}deg) rotateX(${packView.flapX}deg)`}
          aria-hidden="true"
        >
          {@render foilStrips()}
        </div>
      {/if}
      {#if !opened}
        <button
          class="grab-zone"
          type="button"
          aria-label={immersive
            ? '向左或向右拖动撕开卡包，也可点击或按回车开包'
            : '向左或向右拖动撕开封条，也可点击或按回车开包'}
          disabled={disabled || !cards.length}
          bind:this={grabElement}
          onpointerdown={beginDrag}
          onpointermove={moveDrag}
          onpointerup={endDrag}
          onpointercancel={(event) => endDrag(event, true)}
          onlostpointercapture={(event) => endDrag(event, true)}
          onclick={activateSeal}
        >
          {#if !immersive}<span class="seal-guide">
              <span>←</span> DRAG TO TEAR <span>→</span>
            </span>{/if}
        </button>
      {/if}
    </div>
  </div>

  {#if immersive && phase === 'releasing' && !reducedMotion && releaseElapsed < 0.8}
    <div
      class="pack-anchor flying-strip"
      aria-hidden="true"
      style={`--pack-x:${releaseOrigin.x + direction * packWidth * 3.4 * releaseElapsed}px;--pack-y:${releasePackY + packHeight * (-1.52 * releaseElapsed + 1.85 * releaseElapsed ** 2)}px;--pack-rx:${releaseTilt.rx}deg;--pack-ry:${releaseTilt.ry}deg;--pack-rz:${releaseOrigin.rotation}deg;--squeeze:0;opacity:${clamp((0.8 - releaseElapsed) / 0.18, 0, 1)}`}
    >
      <div
        class="pack"
        class:photographed={hobbyWrapper}
        style:--wrapper-folds={`url("${wrapperFolds}")`}
        style:--wrapper-front={hobbyWrapper ? wrapperFront : undefined}
        style:--wrapper-back={hobbyWrapper ? wrapperBack : undefined}
      >
        <div
          class="tear-flap"
          style:transform-origin={`${tearFrame?.tipX ?? 0}% ${tearFrame?.tipY ?? 12}%`}
          style:transform={`rotateZ(${direction * (releaseTilt.flapZ + releaseElapsed * 390)}deg) rotateX(${releaseTilt.flapX - releaseElapsed * 430}deg)`}
        >
          {@render foilStrips()}
        </div>
      </div>
    </div>
  {/if}

  {#if opened}
    <div
      class="card-fan"
      class:has-arrived={phase === 'spread' || releaseElapsed > 0.15}
      class:ejecting={immersive &&
        phase === 'releasing' &&
        releaseElapsed < orbitBegins(cards.length, releaseOrigin.packHeight)}
      aria-label="本包卡片"
      role="group"
    >
      {#each cards as card, index (`${openingId}:${index}:${card.id}`)}
        <div
          class="fan-card"
          use:measureFace={index}
          onfocusin={(event) => {
            if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
              focusedCard = index;
              schedule();
            }
          }}
          onfocusout={() => {
            if (focusedCard === index) focusedCard = null;
            schedule();
          }}
          style={fanStyles[index]}
          data-card-index={index}
          data-tier={card.tier ?? 0}
          class:waiting={immersive &&
            phase === 'spread' &&
            facing[index] === 'unseen' &&
            !!card.tier}
          class:animate-tier={!reducedMotion && revealStyle !== 'quiet' && quality.level > 1}
          class:spotlight={!!edgeLight[index] && (card.tier ?? 0) > 1}
        >
          <HoloCard
            {card}
            tableSize
            foilEnabled={appState.foil}
            concealed={immersive && facing[index] === 'unseen'}
            revealed={facing[index] !== 'unseen'}
            showBack={facing[index] !== 'front'}
            interactive={!immersive || phase === 'spread'}
            stage={immersive && phase === 'releasing'}
            touchPosition={touchCard?.index === index ? touchCard : undefined}
            {reducedMotion}
            onedge={(front) => revealEdge(index, front)}
            onangle={immersive ? (angle) => projectShadow(index, angle) : undefined}
            activationLabel={facing[index] === 'unseen'
              ? `翻开第 ${index + 1} 张卡`
              : immersive
                ? `${card.name}，${card.number}${seenOnTable[index] && card.instance?.serial ? '，模拟印号 ' + card.instance.serial.label : ''}，${facing[index] === 'front' ? '翻到背面' : '翻回正面'}`
                : `查看 ${card.name}，${card.number}，${card.subtitle}`}
            onactivate={() => {
              if (immersive) turnCard(index);
              else void inspect(index);
            }}
          />
          {#if immersive && phase === 'spread' && facing[index] !== 'unseen' && seenOnTable[index]}
            <span class="inspect-affordance">
              <button
                type="button"
                aria-label={`放大查看 ${card.name}`}
                title="放大查看"
                onclick={(event) => void inspect(index, event.currentTarget)}
              >
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <circle cx="8.4" cy="8.4" r="5.3"></circle>
                  <path d="m12.4 12.4 4.1 4.1M6 8.4h4.8M8.4 6v4.8"></path>
                </svg>
              </button>
            </span>
            {#if card.instance?.serial}
              <small class="table-serial">模拟印号 <b>{card.instance.serial.label}</b></small>
            {/if}
          {/if}
          {#if card.stamp && seenOnTable[index] && facing[index] === 'front'}<small
              class="table-serial"
            >
              模拟印号 <b>{card.stamp}</b>
            </small>{/if}
          {#if edgeLight[index] && !reducedMotion}
            {#key edgeLight[index]}
              <span
                class="foil-flecks"
                class:prism-flecks={card.material === 'prism'}
                aria-hidden="true"
                onanimationend={(event) => {
                  if (event.target === event.currentTarget) delete edgeLight[index];
                }}
              >
                {#each [0, 1, 2, 3, 4, 5] as spark}<i style={`--a:${spark * 60 + 13}deg`}
                  ></i>{/each}
              </span>
            {/key}
          {/if}
          {#if !immersive}<span class="fan-card-index">
              {String(index + 1).padStart(2, '0')} / {String(cards.length).padStart(2, '0')}
            </span>{/if}
        </div>
      {/each}
    </div>
  {/if}

  {#if peekVisible && !immersive}<div class="peek-note" role="status">
      <span>摇包提示</span>{summary}
    </div>{/if}
  {#if immersive}<p class="sr-only" aria-live="polite">
      {!cards.length
        ? '等待父页面提交本包结果'
        : peekVisible
          ? '卡包轻轻响动，向左或向右拖动撕开。'
          : !opened
            ? '拖动卡包撕开封条。'
            : `${revealedCount} / ${cards.length} 张卡已揭晓。轻点翻面，拖动看光。可用左右方向键选卡，按回车或空格翻面。`}
    </p>{/if}
  {#if !immersive}
    <div class="stage-copy" aria-live="polite">
      {#if !cards.length}<p>等待父页面提交本包结果</p>
      {:else if !opened}<span class="eyebrow">FEEL THE ANTICIPATION</span>
        <p>从一道封口，开启收藏。</p>
        <small>
          {progress > 0
            ? `封条已撕开 ${Math.round(progress * 100)}% · 继续拖动`
            : '拖动封口撕袋 · 或直接点击开封'}
        </small>
      {:else}<span class="eyebrow">YOUR COMMITTED PACK</span>
        <p>
          {revealedCount === cards.length ? '每一道光，都值得细看。' : '翻开它，让光线告诉你。'}
        </p>
        <small>{revealedCount} / {cards.length} 已揭示 · 翻开后点击卡片检视</small>{/if}
    </div>
    <div class="experience-controls">
      <button
        class="utility-button"
        type="button"
        aria-pressed={effectiveMuted}
        disabled={!soundEnabled}
        onclick={() => {
          muted = !muted;
          audio?.setMuted(muted || !soundEnabled);
          audio?.unlock();
        }}
      >
        <span>{effectiveMuted ? '◌' : '◉'}</span>{!soundEnabled
          ? '全局音效已关'
          : muted
            ? '音效已关'
            : '音效开启'}
      </button>
      {#if !opened}<button
          class="primary-button"
          type="button"
          onclick={shake}
          disabled={disabled || !cards.length}
        >
          ↔ 摇一摇
        </button><button
          class="utility-button"
          type="button"
          onclick={skip}
          disabled={disabled || !cards.length}
        >
          跳过动画 ↗
        </button>
      {:else}<button
          class="primary-button"
          type="button"
          onclick={revealAll}
          disabled={revealedCount === cards.length}
        >
          全部翻开 ↗
        </button><span class="frozen-note">本包结果已确定</span>{/if}
    </div>
  {/if}
</section>

{#if immersive && inspectIndex !== null && inspectedCard}
  <CardInspector
    card={inspectedCard}
    initialBack={facing[inspectIndex] === 'back'}
    onclose={closeInspection}
  />
{:else if !immersive}
  <dialog
    class="inspection"
    bind:this={inspectionDialog}
    aria-label="卡片材质检视"
    onclose={() => {
      inspectIndex = null;
      inspectBack = false;
    }}
  >
    <div class="inspection-top">
      <span>LIGHT / MATERIAL STUDY</span><button
        type="button"
        onclick={closeInspection}
        aria-label="关闭卡片检视"
      >
        ✕
      </button>
    </div>
    {#if inspectedCard}
      <div class="inspection-card">
        <HoloCard card={inspectedCard} revealed={true} showBack={inspectBack} {reducedMotion} />
      </div>
      <div class="inspection-caption">
        <strong>{inspectedCard.name}</strong><span>{inspectedCard.subtitle}</span><small>
          拖动或移动指针检视光泽 · {inspectedCard.material.toUpperCase()}
        </small>
      </div>
      <button
        type="button"
        class="inspection-flip"
        onclick={() => {
          inspectBack = !inspectBack;
        }}
      >
        {inspectBack ? '查看正面' : inspectedCard.backUrl ? '查看卡背' : '查看通用背面'} ↻
      </button>
      {#if !inspectedCard.backUrl && inspectBack}<p class="back-disclosure">
          通用遮挡背面，不代表实体卡背。
        </p>{/if}
    {/if}
  </dialog>
{/if}

<style>
  .immersive .pack-print.custom {
    isolation: isolate;
    background: linear-gradient(124deg, #fff5, transparent 24%, #12152590 60%, #faf2), var(--dye);
    color: white;
    text-shadow: 0 2px 9px #0009;
  }
  .pack-print.custom img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0.68;
    z-index: -1;
  }
  .custom .pack-series {
    overflow-wrap: anywhere;
    max-width: 90%;
    text-align: center;
  }
  .fan-card {
    --aura: #79cafc;
  }
  .fan-card[data-tier='2'] {
    --aura: #b479ef;
  }
  .fan-card[data-tier='3'] {
    --aura: #f79858;
  }
  .fan-card[data-tier='4'] {
    --aura: #ffc53e;
  }
  .waiting:before,
  .spotlight:before {
    content: '';
    pointer-events: none;
    position: absolute;
    inset: -2px;
    border: 2px solid var(--aura);
    border-radius: 3%;
    box-shadow:
      0 0 16px var(--aura),
      0 0 49px color-mix(in srgb, var(--aura) 68%, transparent);
  }
  .waiting.animate-tier:before {
    animation: breathe 1.8s ease-in-out infinite alternate;
  }
  .waiting.animate-tier:after {
    content: '✦';
    position: absolute;
    top: -4%;
    left: 48%;
    color: white;
    text-shadow:
      0 0 5px var(--aura),
      0 0 12px var(--aura);
    font-size: 22px;
    pointer-events: none;
    animation: drift 3s ease-in-out alternate infinite;
  }
  .spotlight:before {
    animation: halo 0.79s ease-out both;
  }
  .spotlight:after {
    content: '';
    pointer-events: none;
    position: absolute;
    inset: 0;
    background: linear-gradient(
        105deg,
        transparent 30%,
        #fff9 44%,
        var(--aura) 48%,
        transparent 64%
      )
      0 0/300% 100%;
    mix-blend-mode: screen;
    animation: autograph 0.78s both;
  }
  @keyframes breathe {
    from {
      opacity: 0.64;
    }
    to {
      opacity: 1;
      transform: scale(1.016);
    }
  }
  @keyframes drift {
    from {
      transform: translateX(-45px) scale(0.6);
    }
    to {
      transform: translateX(45px) scale(1.1);
    }
  }
  @keyframes halo {
    to {
      opacity: 0;
      transform: scale(1.17);
    }
  }
  @keyframes autograph {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: 0 0;
    }
  }

  .experience {
    position: relative;
    min-height: 640px;
    height: min(740px, 84svh);
    isolation: isolate;
    overflow: hidden;
    border: 1px solid #d8e1de;
    border-radius: 24px;
    background: radial-gradient(ellipse at 50% 35%, #f2f6e8 0%, #edf1eb 36%, #e3eae6 100%);
    color: #1c3934;
    perspective: 1400px;
    --pack-width: clamp(190px, 25vw, 248px);
    --pack-height: calc(var(--pack-width)/0.69);
  }
  .skip-deal {
    position: absolute;
    z-index: 30;
    bottom: 5%;
    right: 4%;
    font-size: 12px;
    border: 0;
    border-radius: 22px;
    padding: 11px 18px;
    background: #fffd;
    color: #313540;
  }
  .stage-label {
    position: absolute;
    top: 24px;
    left: 26px;
    right: 26px;
    display: flex;
    align-items: center;
    gap: 8px;
    font: 600 10px/1.5 monospace;
    letter-spacing: 0.1em;
    color: #597168;
    z-index: 10;
  }
  .stage-label > span:last-child {
    margin-left: auto;
    opacity: 0.6;
  }
  .live-dot {
    width: 6px;
    height: 6px;
    background: #548c57;
    border-radius: 50%;
    box-shadow: 0 0 0 4px #548c5710;
  }
  .studio-grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(#49695f08 1px, transparent 1px),
      linear-gradient(90deg, #49695f08 1px, transparent 1px);
    background-size: 54px 54px;
    mask-image: radial-gradient(ellipse, #0009, transparent 70%);
    pointer-events: none;
  }
  .stage-halo {
    position: absolute;
    width: 450px;
    max-width: 90%;
    aspect-ratio: 1;
    left: 50%;
    top: 45%;
    transform: translate(-50%, -50%);
    border: 1px solid #789c8126;
    border-radius: 50%;
    box-shadow:
      0 0 0 36px #7c9f8206,
      0 0 0 72px #7c9f8204;
    pointer-events: none;
  }
  .stage-halo::before,
  .stage-halo::after {
    content: '';
    position: absolute;
    left: -10px;
    top: 50%;
    height: 1px;
    width: 20px;
    background: #73937c70;
  }
  .stage-halo::after {
    left: auto;
    right: -10px;
  }
  .stage-shadow {
    position: absolute;
    left: 50%;
    top: 66%;
    width: 235px;
    height: 35px;
    border-radius: 50%;
    background: #173d3245;
    filter: blur(15px);
    transform: translate(-50%, -50%);
    transition:
      width 0.8s,
      opacity 0.8s;
    pointer-events: none;
  }
  .spread-shadow {
    width: 64%;
    opacity: 0.4;
  }
  .pack-anchor {
    position: absolute;
    top: 43%;
    left: 50%;
    width: var(--pack-width);
    height: var(--pack-height);
    transform: translate(-50%, -50%) translate3d(var(--pack-x), var(--pack-y), 0)
      rotateX(var(--pack-rx)) rotateY(var(--pack-ry)) rotateZ(var(--pack-rz))
      scaleX(calc(1 + var(--squeeze) * 0.03)) scaleY(calc(1 - var(--squeeze) * 0.06));
    transform-style: preserve-3d;
    z-index: 4;
    transition: opacity 0.5s;
  }
  .pack-anchor.departed {
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.65s 0.3s;
  }
  .pack {
    width: 100%;
    height: 100%;
    position: relative;
    transform-style: preserve-3d;
    filter: drop-shadow(0 20px 18px #193e3025);
  }
  .pouch-front,
  .strip-face {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 8% 8% 7% 7% / 2% 2% 2% 2%;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
    background: linear-gradient(
      96deg,
      #74949c 0%,
      #bfd4d0 4%,
      #f1f6e5 7%,
      #73939a 10%,
      #e4eeda 13%,
      #bbcfc9 19%,
      #f5f6d9 27%,
      #9eb9b1 40%,
      #e0e9cb 52%,
      #7a9f99 69%,
      #d2ded1 87%,
      #6e8c92 94%,
      #f0f4df 97%,
      #92aeb0 100%
    );
    box-shadow:
      inset 0 0 2px #fff,
      inset 4px 0 8px #193c3c33,
      inset -4px 0 6px #0c454755;
  }
  .pouch-front {
    transform: translateZ(5px);
  }
  .pouch-side {
    position: absolute;
    top: 2%;
    bottom: 2%;
    width: 12px;
    left: -1px;
    transform: rotateY(-72deg);
    transform-origin: right;
    background: linear-gradient(90deg, #547f82, #c0d7cc, #3b6268);
    border-radius: 50%;
    backface-visibility: hidden;
  }
  .side-right {
    left: auto;
    right: -1px;
    transform: rotateY(72deg);
    transform-origin: left;
  }
  .pack-print {
    position: absolute;
    inset: 0;
    display: block;
    overflow: hidden;
    color: #123d3e;
    background: repeating-linear-gradient(0deg, transparent 0 2px, #fff1 2.5px 3px);
  }
  .pack-head {
    position: absolute;
    left: 12%;
    right: 12%;
    top: 19%;
    display: grid;
    gap: 5px;
  }
  .pack-head strong {
    font:
      900 clamp(25px, 4.1vw, 35px)/1 system-ui,
      sans-serif;
    letter-spacing: -0.08em;
  }
  .pack-head > span {
    font: 650 6px/1.3 monospace;
    letter-spacing: 0.16em;
    opacity: 0.7;
  }
  .pack-emblem {
    position: absolute;
    inset: 33% 14% 24%;
    display: flex;
    align-items: center;
    justify-content: center;
    font:
      900 128px/0.8 system-ui,
      sans-serif;
    letter-spacing: -0.2em;
    color: #174c4d;
    text-shadow: 1px 1px 0 #edf3d4;
    transform: skew(-8deg);
  }
  .pack-emblem > span {
    font-size: 0.76em;
    color: #81a48d;
    margin-left: -10%;
    margin-top: 16%;
  }
  .pack-emblem i {
    position: absolute;
    inset: -8% -12%;
    border: 1px solid #38695d66;
    border-radius: 50%;
    transform: rotate(-28deg) scaleY(0.56);
  }
  .pack-series {
    position: absolute;
    top: 68%;
    left: 12%;
    font:
      900 24px/0.95 system-ui,
      sans-serif;
    letter-spacing: -0.04em;
  }
  .pack-series em {
    font: 500 8px/1.4 monospace;
    letter-spacing: 0.28em;
    font-style: normal;
  }
  .pack-details {
    position: absolute;
    left: 12%;
    right: 12%;
    bottom: 10%;
    display: grid;
    gap: 6px;
    border-top: 1px solid #3e6b6266;
    padding-top: 9px;
  }
  .pack-details b {
    font: 650 9px/1.3 monospace;
    letter-spacing: 0.08em;
  }
  .pack-details > span {
    font: 500 5.5px/1.4 monospace;
    letter-spacing: 0.06em;
  }
  .crimp {
    position: absolute;
    left: 0;
    right: 0;
    height: 6.5%;
    z-index: 1;
    background:
      repeating-linear-gradient(90deg, #234d5c35 0 1px, #fff6 1.4px 2.1px, #496a611c 2.4px 3.2px),
      linear-gradient(#6f999a, #d7e4cf, #5e8588);
    border-top: 1px solid #e0edd7aa;
  }
  .crimp-top {
    top: 0;
  }
  .crimp-bottom {
    bottom: 0;
    transform: rotate(180deg);
  }
  .body-lip,
  .strip-lip {
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, #fff, #a2b9c2 25%, #fff 46%, #809da7 70%, #f4ffff);
    transform: translateZ(5.7px);
    pointer-events: none;
  }
  .tear-flap,
  .strip-segment {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
    pointer-events: none;
  }
  .tear-flap {
    z-index: 3;
  }
  .strip-segment {
    transform-origin: 0 0;
  }
  .strip-front {
    transform: translateZ(5.5px);
  }
  .strip-lining {
    transform: rotateY(180deg) translateZ(-4.5px);
    background: linear-gradient(
      97deg,
      #dce4ee,
      #fff 13%,
      #bdcdd8 27%,
      #fff 45%,
      #d5e1e7 59%,
      #fff 77%,
      #c9d4e6
    );
  }
  .curl-shade {
    position: absolute;
    inset: 0;
    background: #081b23;
    z-index: 3;
  }
  .grab-zone {
    position: absolute;
    inset: -18px -20px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    cursor: grab;
    touch-action: none;
    transform: translateZ(20px);
    -webkit-tap-highlight-color: transparent;
  }
  .grab-zone:active {
    cursor: grabbing;
  }
  .grab-zone:focus-visible {
    outline: 2px solid #416f4d;
    outline-offset: 8px;
  }
  .seal-guide {
    position: absolute;
    top: 4%;
    left: 10%;
    right: 10%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font: 650 8px/1 monospace;
    letter-spacing: 0.12em;
    color: #244c48;
    opacity: 0.8;
  }
  .seal-guide > span {
    font-size: 14px;
  }
  .card-fan {
    position: absolute;
    inset: 0;
    z-index: 5;
    perspective: 1400px;
    pointer-events: none;
  }
  .fan-card {
    position: absolute;
    left: 50%;
    top: 42%;
    width: clamp(128px, 18vw, 196px);
    transform: translate(-50%, -50%) translate3d(var(--fan-x), var(--fan-y), 0)
      rotateZ(var(--fan-r));
    transition: transform 1s cubic-bezier(0.2, 0.85, 0.22, 1.1);
    transition-delay: var(--reveal-delay);
    pointer-events: auto;
    transform-style: preserve-3d;
  }
  .experience:not(.immersive) .fan-card:hover,
  .experience:not(.immersive) .fan-card:focus-within {
    z-index: 30 !important;
  }
  .fan-card-index {
    display: block;
    text-align: center;
    font: 600 8px/1.5 monospace;
    letter-spacing: 0.12em;
    color: #536d60;
    margin-top: 15px;
    opacity: 0;
    transition: opacity 0.3s 0.7s;
  }
  .has-arrived .fan-card-index {
    opacity: 0.7;
  }
  .peek-note {
    position: absolute;
    left: 50%;
    top: 9%;
    transform: translateX(-50%);
    width: min(360px, 85%);
    padding: 10px 14px;
    z-index: 12;
    background: #153e38ee;
    color: #d9e8d8;
    border: 1px solid #93b68c55;
    border-radius: 10px;
    font:
      400 11px/1.65 system-ui,
      sans-serif;
    box-shadow: 0 10px 25px #244a3318;
  }
  .peek-note > span {
    display: block;
    color: #c6ef8e;
    font: 650 9px/1.6 monospace;
    letter-spacing: 0.14em;
  }
  .stage-copy {
    position: absolute;
    left: 20px;
    right: 20px;
    bottom: 94px;
    text-align: center;
    pointer-events: none;
    z-index: 8;
  }
  .eyebrow {
    font: 600 8px/1.5 monospace;
    letter-spacing: 0.18em;
    color: #718572;
  }
  .stage-copy p {
    margin: 8px 0 5px;
    font:
      550 clamp(16px, 2.5vw, 21px)/1.5 system-ui,
      sans-serif;
    letter-spacing: -0.03em;
  }
  .stage-copy small {
    font:
      400 10px/1.5 system-ui,
      sans-serif;
    color: #75877d;
  }
  .experience-controls {
    position: absolute;
    bottom: 25px;
    left: 20px;
    right: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    z-index: 9;
  }
  .experience-controls button {
    font:
      550 10px/1 system-ui,
      sans-serif;
    border-radius: 7px;
    padding: 12px 15px;
    cursor: pointer;
    display: flex;
    gap: 7px;
    align-items: center;
    white-space: nowrap;
    transition:
      background 0.15s,
      transform 0.15s;
  }
  .experience-controls button:active {
    transform: translateY(1px);
  }
  .utility-button {
    border: 1px solid #bfcfc3;
    background: #f4f8ed77;
    color: #496554;
  }
  .primary-button {
    border: 1px solid #274f3d;
    background: #294f3e;
    color: #edf5dc;
    box-shadow: 0 3px 6px #1f49361c;
  }
  .primary-button:hover {
    background: #173b2c;
  }
  .experience-controls button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .frozen-note {
    font:
      400 10px/1.5 system-ui,
      sans-serif;
    color: #708274;
  }
  .inspection {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(600px, 95vw);
    max-height: 94svh;
    border: 1px solid #657d7280;
    border-radius: 20px;
    padding: 22px 26px 24px;
    background: radial-gradient(ellipse at 50% 40%, #d7e4d6, #edf2e6);
    color: #254236;
    box-shadow: 0 30px 100px #061b2a66;
    overflow: auto;
  }
  .inspection::backdrop {
    background: #0e2626c9;
    backdrop-filter: blur(9px);
  }
  .inspection-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font: 550 9px/1 monospace;
    letter-spacing: 0.12em;
    color: #627c69;
  }
  .inspection-top button {
    border: 1px solid #a8bcae;
    background: transparent;
    color: #304d3a;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    cursor: pointer;
  }
  .inspection-card {
    width: min(296px, 66vw);
    margin: 15px auto 24px;
    perspective: 1200px;
  }
  .inspection-caption {
    display: grid;
    text-align: center;
    gap: 5px;
  }
  .inspection-caption strong {
    font:
      650 19px/1.3 system-ui,
      sans-serif;
    letter-spacing: -0.03em;
  }
  .inspection-caption span {
    font:
      400 11px/1.5 system-ui,
      sans-serif;
    color: #687c6d;
  }
  .inspection-caption small {
    font:
      400 9px/1.5 system-ui,
      sans-serif;
    color: #728b78;
    margin-top: 7px;
  }
  .inspection-flip {
    display: block;
    margin: 17px auto 0;
    border: 1px solid #9eb2a1;
    color: #345640;
    background: #f3f7e5;
    padding: 9px 20px;
    border-radius: 7px;
    font:
      550 11px/1.3 system-ui,
      sans-serif;
    cursor: pointer;
  }
  .back-disclosure {
    text-align: center;
    font:
      400 10px/1.5 system-ui,
      sans-serif;
    color: #6b7b70;
  }
  .reduced .pack-anchor,
  .reduced .fan-card,
  .reduced .fan-card-index {
    transition: none;
  }
  .reduced .pack-anchor.departed {
    /* Preserve pack metrics on restore and on viewport changes. */
    visibility: hidden;
    pointer-events: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Full-screen pointer, tear and orbit composition. */
  .experience.immersive {
    width: 100%;
    height: 100svh;
    min-height: 0;
    max-height: none;
    border: 0;
    border-radius: 0;
    background:
      radial-gradient(ellipse 68% 48% at 48% 39%, #faf8f1c9, #f1eee44f 70%, transparent),
      radial-gradient(140% 95% at 50% 35%, #eeeae0 10%, #e6e0d5 57%, #cdc6b9);
    perspective-origin: 50% 40%;
    --pack-height: min(420px, 59svh, 110vw);
    --pack-width: calc(var(--pack-height) * 0.6125);
    --crimp-height: calc(var(--pack-height) * 0.068);
  }
  .immersive .pack-anchor {
    top: 50%;
    will-change: transform;
  }
  .immersive .pack-anchor.departed {
    opacity: 1;
    transition: none;
  }
  .immersive .pack {
    filter: none;
    --pack-color: #475161;
    --pack-ink: #f5f7f8;
    --pack-highlight: color-mix(in srgb, var(--pack-color), white 24%);
    --pack-shadow: color-mix(in srgb, var(--pack-color), #080a18 23%);
  }
  .immersive .afloat .pack {
    animation: idle-wrapper 4.6s ease-in-out infinite alternate;
  }
  .immersive[inert] .afloat .pack {
    animation-play-state: paused;
  }
  @keyframes idle-wrapper {
    from {
      transform: translateY(-4px) rotateZ(-0.8deg);
    }
    to {
      transform: translateY(4px) rotateZ(0.8deg);
    }
  }
  .immersive .pack-anchor.finished {
    visibility: hidden;
  }
  .immersive .flying-strip {
    z-index: 6;
    pointer-events: none;
  }
  .pouch-reverse {
    position: absolute;
    inset: 0;
  }
  .pouch-reverse {
    transform: rotateY(180deg) translateZ(3px);
    backface-visibility: hidden;
    display: grid;
    align-content: center;
    gap: 8px;
    padding: 10%;
    text-align: center;
    color: var(--pack-ink);
  }
  .pouch-reverse b {
    font-size: calc(var(--pack-width) * 0.13);
    letter-spacing: -0.055em;
  }
  .pouch-reverse span {
    font-size: calc(var(--pack-width) * 0.039);
  }
  .immersive .pouch-front,
  .immersive .strip-face,
  .immersive .pouch-reverse {
    border-radius: 0;
    box-shadow: none;
    background:
      var(--wrapper-folds) center / 100% 100% no-repeat,
      linear-gradient(
          90deg,
          #0004 2%,
          #ffffff2c 3.4%,
          #ffffff0b 5.5%,
          transparent 8% 90%,
          #ffffff0a 94.5%,
          #080d1c45 97.5%
        )
        0 50% / 100% calc(100% - 2 * var(--crimp-height)) no-repeat,
      radial-gradient(
        110% 110% at calc(44% + var(--glint-x, 0) * 3%) 44%,
        color-mix(in srgb, var(--pack-color), var(--pack-highlight) 7%) 0%,
        var(--pack-color) 64%,
        var(--pack-shadow)
      );
    mask:
      conic-gradient(from 135deg at 50% 0, transparent, #000 1deg 89deg, transparent 90deg) 0 0 /
        calc(var(--pack-width) / 28) calc(var(--pack-width) / 56) repeat-x,
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M0 0H100V6C100 8 97.6 7.6 97.6 10V10.9L96.8 11.4L97.6 11.9V90C97.6 92.4 100 92 100 94.4V100H0V94.4C0 92 2.4 92.4 2.4 90V11.9L3.2 11.4L2.4 10.9V10C2.4 7.6 0 8 0 6Z'/%3E%3C/svg%3E")
        0 50% / 100% calc(100% - var(--pack-width) / 28 + 1px) no-repeat,
      conic-gradient(from -45deg at 50% 100%, transparent, #000 1deg 89deg, transparent 90deg) 0
        100% / calc(var(--pack-width) / 28) calc(var(--pack-width) / 56) repeat-x;
  }
  .immersive .pouch-front::after,
  .immersive .strip-front::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      108deg,
      transparent 16%,
      #ffffff14 28%,
      #ffffff57 36%,
      #ffffff14 44%,
      transparent 56%
    );
    transform: translateX(calc(var(--glint-x, 0) * 6%));
    mask: linear-gradient(transparent 6%, #000 13% 87%, transparent 94%);
    opacity: 0.24;
    mix-blend-mode: soft-light;
  }
  .immersive .pack-print {
    color: #f1f5ff;
    background: repeating-linear-gradient(0deg, transparent 0 2px, #ffffff08 2.5px 3px);
  }
  .immersive .pack-head {
    top: 20%;
    gap: 7px;
  }
  .immersive .pack-head strong {
    font-size: calc(var(--pack-width) * 0.15);
    text-shadow: 0 1px 1px #12265b99;
  }
  .immersive .pack-head > span {
    color: #d7e3ff;
    opacity: 0.9;
    font-size: calc(var(--pack-width) * 0.023);
  }
  .immersive .pack-emblem {
    font-size: calc(var(--pack-width) * 0.56);
    color: #eaf3ff;
    text-shadow: 1px 2px 0 #12317b;
  }
  .immersive .pack-emblem > span {
    color: #b4c8ed;
  }
  .immersive .pack-emblem i {
    border-color: #dce8ff80;
  }
  .immersive .pack-series {
    font-size: calc(var(--pack-width) * 0.1);
  }
  .immersive .pack-details {
    border-color: #d9e6ff66;
  }
  .immersive .crimp {
    height: 6.8%;
    background:
      repeating-linear-gradient(
        90deg,
        #0b0d1f40 0 1px,
        #ffffff1c 1.2px 1.9px,
        transparent 2.4px 5.2px
      ),
      linear-gradient(180deg, var(--pack-color), var(--pack-shadow));
    border: 0;
  }
  .immersive .pouch-side {
    top: 9%;
    bottom: 9%;
    left: 2%;
    background: linear-gradient(90deg, var(--pack-shadow), var(--pack-highlight));
  }
  .immersive .side-right {
    left: auto;
    right: 2%;
  }
  .immersive .strip-lining {
    background: linear-gradient(
      97deg,
      #dce4ee,
      #fff 13%,
      #bdcdd8 27%,
      #fff 45%,
      #d5e1e7 59%,
      #fff 77%,
      #c9d4e6
    );
  }
  /* The tear mesh clips full-size planes. Body and curled strips therefore sample
     exactly the same points of the print and keep the photographed crimp. */
  .immersive .photographed .pouch-front,
  .immersive .photographed .strip-front,
  .immersive .photographed .strip-lining,
  .immersive .photographed .pouch-reverse {
    --face-print: var(--wrapper-front);
    padding: 0;
    background: var(--face-print) center / 100% 100% no-repeat;
    mask: var(--face-print) center / 100% 100% no-repeat;
  }
  .immersive .photographed .strip-lining,
  .immersive .photographed .pouch-reverse {
    --face-print: var(--wrapper-back);
  }
  .immersive .photographed .pouch-side {
    width: 7px;
    background: linear-gradient(90deg, #4c4d51, #a3a4a5 40%, #ededee 65%, #727373);
  }
  .under-tension .pouch-front::before {
    content: '';
    position: absolute;
    inset: 0;
    background: repeating-conic-gradient(
      from 80deg at var(--seam-x) var(--seam-y),
      #fff9 0deg,
      transparent 3deg 11deg,
      #10151c80 14deg,
      transparent 17deg 25deg
    );
    mask-image: radial-gradient(ellipse 75% 57% at var(--seam-x) var(--seam-y), #000, transparent);
    mix-blend-mode: soft-light;
    opacity: calc(0.15 + var(--strain) * 0.55);
    pointer-events: none;
  }
  .seam-glint {
    position: absolute;
    left: var(--seam-x);
    top: var(--seam-y);
    width: 12%;
    height: 2px;
    transform: translate3d(-50%, -50%, 7px) rotate(-15deg);
    background: linear-gradient(90deg, transparent, #fffce4, transparent);
    opacity: var(--strain);
    pointer-events: none;
  }
  .foil-mouth {
    position: absolute;
    inset: 0;
    transform: translateZ(3px);
    background: linear-gradient(
      103deg,
      #747b83,
      #1c2027 13%,
      #50555c 28%,
      #282c31 59%,
      #8c9399 88%,
      #242831
    );
    backface-visibility: hidden;
    pointer-events: none;
  }
  .immersive .stage-shadow {
    top: calc(50% + var(--pack-height) / 2 + 26px);
    width: calc(var(--pack-width) * 1.02);
    height: calc(var(--pack-width) * 0.2);
    transform: translate(-50%, -50%) translateX(var(--shadow-x, 0px)) scale(var(--shadow-scale, 1));
    background: radial-gradient(closest-side, #141a1652, #141a161a 58%, transparent);
    opacity: var(--shadow-opacity, 1);
    filter: blur(8px);
    transition: none;
  }
  .immersive .fan-card {
    width: var(--card-width);
    top: 50%;
    transform: translate(-50%, -50%) translate3d(var(--fan-x), var(--fan-y), var(--fan-z))
      rotateZ(var(--fan-r)) rotateX(var(--fan-pitch)) rotateY(var(--fan-yaw))
      scale(var(--fan-scale));
    transition: none;
    touch-action: none;
  }
  /* The table receives the cast shadow; keep only the paper edge attached to the card. */
  .immersive .fan-card :global(.edge-three) {
    box-shadow: 0 1px 2px #25201642;
  }
  .immersive .card-fan {
    perspective-origin: 50% 40%;
  }
  .table-shadows,
  .table-light,
  .landing-cues {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .table-shadows {
    z-index: 2;
  }
  .landing-cues {
    z-index: 3;
  }
  .landing-cues i {
    position: absolute;
    left: calc(50% + var(--x));
    top: calc(50% + var(--y));
    width: min(41vw, 310px);
    height: min(28vw, 168px);
    border: 1px solid #fff1c5bb;
    border-inline-color: #82cbd8b8;
    border-radius: 50%;
    background: radial-gradient(ellipse, #fff4c476, #c1edf633 48%, transparent 72%);
    box-shadow: 0 0 14px #a7eaff67;
    animation: landing-light 520ms cubic-bezier(0.16, 0.59, 0.36, 1) both;
  }
  @keyframes landing-light {
    0% {
      opacity: 0.92;
      transform: translate(-50%, -50%) scale(0.65, 0.45);
    }
    100% {
      opacity: 0;
      transform: translate(-50%, -50%) scale(1.35, 1.2);
    }
  }
  .table-shadows i {
    position: absolute;
    top: 50%;
    left: 50%;
    width: var(--card-width);
    aspect-ratio: var(--ratio);
    filter: blur(var(--shadow-blur));
    opacity: var(--shadow-alpha);
    transform: translate(-50%, -50%) translate(var(--fan-x), var(--shadow-y)) rotate(var(--fan-r))
      scale(var(--fan-scale));
  }
  .table-shadows i span {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 3%;
    background: #332e24;
    transform: scaleX(var(--silhouette, 1));
  }
  .table-light {
    z-index: 1;
    background: radial-gradient(
      ellipse 48% 48% at var(--origin-x) var(--origin-y),
      #fff8db 0%,
      #faf3d68a 38%,
      transparent 100%
    );
    animation: table-light 580ms ease-out both;
  }
  @keyframes table-light {
    0% {
      opacity: 0;
    }
    18% {
      opacity: 0.82;
    }
    100% {
      opacity: 0;
    }
  }
  .inspect-affordance {
    position: absolute;
    right: 0;
    top: 100%;
    z-index: 2;
    transform: translateZ(4px);
    opacity: 0;
    pointer-events: none;
    transition: opacity 150ms ease;
  }
  .table-serial {
    position: absolute;
    top: calc(100% + 12px / var(--fan-scale, 1));
    left: calc(2px / var(--fan-scale, 1));
    text-align: left;
    color: #39372f;
    font:
      550 calc(12px / var(--fan-scale, 1))/1.25 system-ui,
      sans-serif;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .table-serial b {
    margin-left: 2px;
    font-weight: 700;
  }
  .fan-card:hover .inspect-affordance,
  .fan-card:focus-within .inspect-affordance {
    opacity: 1;
    pointer-events: auto;
  }
  .inspect-affordance button {
    display: grid;
    width: calc(38px / var(--fan-scale, 1));
    height: calc(38px / var(--fan-scale, 1));
    padding: 0;
    place-items: center;
    border-radius: 50%;
    border: 0;
    background: transparent;
    color: #5a564f;
    cursor: zoom-in;
  }
  .inspect-affordance svg {
    width: calc(17px / var(--fan-scale, 1));
    height: calc(17px / var(--fan-scale, 1));
  }
  .inspect-affordance button:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -4px;
  }
  @media (hover: none) {
    .inspect-affordance {
      opacity: 1;
      pointer-events: auto;
    }
    .inspect-affordance button {
      width: calc(44px / var(--fan-scale, 1));
      height: calc(44px / var(--fan-scale, 1));
    }
  }
  .foil-flecks {
    position: absolute;
    inset: 0;
    pointer-events: none;
    transform: translateZ(5px);
    animation: foil-burst 480ms ease-out both;
  }
  .foil-flecks::before {
    content: '';
    position: absolute;
    inset: -2px;
    border: 1px solid #fff5dfc7;
    border-radius: 1.4%;
    box-shadow: 0 0 12px #ffefad62;
  }
  .prism-flecks::before {
    border-color: #e9fcfc;
    box-shadow:
      -1px 0 14px #9fcedb94,
      2px 0 12px #e9cbaa65;
  }
  .foil-flecks i {
    position: absolute;
    left: 50%;
    top: 50%;
    height: 2px;
    width: 6%;
    background: linear-gradient(90deg, transparent, #fffbde 77%, #fff);
    box-shadow: 0 0 3px #ffe6a3;
    transform-origin: 0 50%;
    animation: foil-streak 460ms cubic-bezier(0.18, 0.65, 0.28, 1) both;
  }
  @keyframes foil-burst {
    0%,
    100% {
      opacity: 0;
    }
    19%,
    53% {
      opacity: 1;
    }
  }
  @keyframes foil-streak {
    from {
      transform: rotate(var(--a)) translateX(calc(var(--card-width) * 0.38)) scaleX(0.3);
    }
    to {
      transform: rotate(var(--a)) translateX(calc(var(--card-width) * 0.6)) scaleX(1.1);
    }
  }
  .immersive .card-fan.ejecting {
    z-index: 3;
  }
  .immersive.releasing .fan-card {
    pointer-events: none;
  }
  @media (max-width: 600px) {
    .experience {
      min-height: 590px;
      height: 690px;
      max-height: 90svh;
      --pack-width: 205px;
      border-radius: 18px;
    }
    .experience.immersive {
      min-height: 0;
      height: 100svh;
      max-height: none;
      border-radius: 0;
      --pack-height: min(420px, 59svh, 110vw);
      --pack-width: calc(var(--pack-height) * 0.6125);
    }
    .skip-deal {
      position: absolute;
      z-index: 30;
      bottom: 5%;
      right: 4%;
      font-size: 12px;
      border: 0;
      border-radius: 22px;
      padding: 11px 18px;
      background: #fffd;
      color: #313540;
    }
    .stage-label {
      top: 20px;
      left: 18px;
      right: 18px;
      font-size: 8px;
    }
    .stage-label > span:last-child {
      font-size: 7px;
    }
    .pack-anchor {
      top: 42%;
    }
    .fan-card {
      width: clamp(113px, 28vw, 170px);
      top: 40%;
    }
    .stage-copy {
      bottom: 100px;
    }
    .experience-controls {
      gap: 7px;
      bottom: 27px;
      left: 10px;
      right: 10px;
    }
    .experience-controls button {
      font-size: 9px;
      padding: 11px;
    }
    .stage-halo {
      width: 360px;
    }
    .inspection {
      padding: 16px 18px 22px;
    }
    .inspection-card {
      width: min(265px, 62vw);
      margin-top: 10px;
    }
    .inspection-caption strong {
      font-size: 17px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pack-anchor,
    .fan-card,
    .fan-card-index {
      transition: none;
    }
  }
</style>
