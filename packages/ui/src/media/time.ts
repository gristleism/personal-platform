/** Timecodes the players show. */

/** Share played, 0..1 (0 when the length is unknown). */
export function fractionOf(positionSec: number, durationSec: number): number {
  if (!(durationSec > 0)) return 0;
  return Math.max(0, Math.min(1, positionSec / durationSec));
}

/** "4:05", "1:02:09" */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** Time left, with a minus sign: "−20:48". */
export function remainingClock(positionSec: number, durationSec: number): string {
  return `−${formatClock(Math.max(0, durationSec - positionSec))}`;
}

/** Position over length: "4:12 / 25:00" (just "4:12" when the length is unknown). */
export function clockPair(positionSec: number, durationSec: number): string {
  return durationSec > 0 ? `${formatClock(Math.min(positionSec, durationSec))} / ${formatClock(durationSec)}` : formatClock(positionSec);
}
