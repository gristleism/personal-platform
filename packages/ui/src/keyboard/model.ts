/**
 * Where a scrolling view must move so the focused field, and the buttons under it, sit above the keyboard
 * (pure; `index.ts` measures and scrolls). React Native's own `automaticallyAdjustKeyboardInsets` makes room
 * for the keyboard but only brings the caret into view, right at the keyboard's edge: a fresh multiline field
 * kept its lower half and its Send button under the keyboard.
 */

export type Box = { x: number; y: number; width: number; height: number };

/** Room kept under the field for its button row (a 44 pt button and the gap above it). */
export const ROOM_BELOW = 56;
/** Space between what must show and the keyboard, and kept above the field. */
export const GAP = 12;

/** True when `field` lies inside `view` (so the field is this view's): a hidden view measures as nothing. */
export function contains(view: Box, field: Box): boolean {
  if (view.width <= 0 || view.height <= 0) return false;
  const cx = field.x + field.width / 2;
  const cy = field.y + Math.min(field.height, 1) / 2;
  return cx >= view.x && cx <= view.x + view.width && cy >= view.y && cy <= view.y + view.height;
}

/**
 * How far to scroll down (content moves up) so the field's bottom plus `below` is `GAP` above the keyboard's top
 * (or above the view's own bottom, whichever is higher), without pushing the field's top out of the view.
 * 0 when it already shows, when the field is not in this view, or when the keyboard is hidden.
 */
export function keyboardScroll({ field, view, keyboardTop, below = ROOM_BELOW }: { field: Box; view: Box; keyboardTop: number; below?: number }): number {
  if (!(keyboardTop > 0) || !contains(view, field)) return 0;
  const limit = Math.min(keyboardTop, view.y + view.height) - GAP;
  const need = field.y + field.height + below - limit;
  if (need <= 0) return 0;
  const room = field.y - (view.y + GAP);
  return Math.max(0, Math.min(need, room));
}
