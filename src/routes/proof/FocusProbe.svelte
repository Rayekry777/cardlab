<script lang="ts">
  import HoloCard from '../../lib/experience/HoloCard.svelte';
  import type { ExperienceCard } from '../../lib/experience/types';

  const { card }: { card: ExperienceCard } = $props();
  let focused = $state(false);
  export function setFocus(value: boolean) {
    focused = value;
  }
</script>

<HoloCard {card} preview interactive={false} focusPoint={focused ? { x: 0, y: 0 } : undefined} />
