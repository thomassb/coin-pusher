/** A touch counts as a tap-to-drop only under these tolerances. */
export const TAP_MAX_MOVE_PX = 12;
export const TAP_MAX_MS = 700;

export interface TapStart {
  x: number;
  y: number;
  atMs: number;
}

/** True when the pointer barely moved and was released quickly. */
export function isTap(start: TapStart, x: number, y: number, atMs: number): boolean {
  const dx = x - start.x;
  const dy = y - start.y;
  return (
    atMs - start.atMs <= TAP_MAX_MS &&
    dx * dx + dy * dy <= TAP_MAX_MOVE_PX * TAP_MAX_MOVE_PX
  );
}
