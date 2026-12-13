<script lang="ts">
  let {
    name,
    size = 20,
    stroke = 1.7,
    ...rest
  }: { name: string; size?: number; stroke?: number; [key: string]: unknown } = $props();
  const paths: Record<string, string> = {
    arrow: 'M5 12h14m-6-6 6 6-6 6',
    chevron: 'm9 5 7 7-7 7',
    close: 'm6 6 12 12M6 18 18 6',
    cards: 'M8 3h11v15H8zM5 6H3v15h11v-2',
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    spark: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z',
    sound: 'm11 5-6 4H2v6h3l6 4V5zm4 3c3 2 3 6 0 8m3-11c5 4 5 10 0 14',
    mute: 'm11 5-6 4H2v6h3l6 4V5zm5 4 6 6m-6 0 6-6',
    check: 'm5 12 4 4L19 6',
    shield: 'M12 3 3 6v6c0 5 9 9 9 9s9-4 9-9V6l-9-3zm-4 9 3 3 5-6',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    upload: 'M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5',
    search: 'M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zm5.5-2 5 5',
    external: 'M14 3h7v7m0-7L10 14M10 4H3v17h17v-7',
    info: 'M12 11v6m0-10v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    box: 'm3 7 9-4 9 4-9 4-9-4zm0 0v10l9 4 9-4V7M12 11v10',
    basketball:
      'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3v18M5.5 5.5c8 2 5 11 13 13M18.5 5.5c-8 2-5 11-13 13',
    flask: 'M9 3h6M10 3v6L4 19c-.6 1 .1 2 1 2h14c.9 0 1.6-1 1-2L14 9V3M7 15h10',
    rotate: 'M3 10a9 9 0 1 1 1 7M3 3v7h7',
    lock: 'M6 10h12v11H6zM8 10V7a4 4 0 0 1 8 0v3',
    leaf: 'M20 3C8 2 3 7 5 15c8 2 13-3 15-12zM4 21l10-12',
    menu: 'M4 6h16M4 12h16M4 18h16',
    settings: 'M4 7h16M4 17h16M9 4v6m6 4v6',
    heart: 'M12 20S2 14 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 6-10 12-10 12z',
  };
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  {...rest}
>
  <path d={paths[name] || paths.spark} />
</svg>
