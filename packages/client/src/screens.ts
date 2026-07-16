const SCREENS = ['menu', 'lobby', 'game', 'rematch'] as const;
export type ScreenName = (typeof SCREENS)[number];

export function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e;
}

export function showScreen(name: ScreenName): void {
  for (const s of SCREENS) el(s).classList.toggle('hidden', s !== name);
}
