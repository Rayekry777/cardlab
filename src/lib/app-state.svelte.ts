export const appState = $state({
  sound: true,
  foil: true,
  collectionOpen: false,
});

export function toggleFoil(): void {
  appState.foil = !appState.foil;
  try {
    localStorage.setItem('cardlab:foil', appState.foil ? 'on' : 'off');
  } catch {
    // In a private session the preference still applies to this table and album.
  }
}
