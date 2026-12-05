/**
 * Only one video player plays at a time (YouTube units and video units with a
 * source): a card that starts playing claims playback, which pauses the card
 * that had it.
 */

type Holder = { id: string; pause: () => void };
let holder: Holder | undefined;

export function claimPlayback(id: string, pause: () => void): void {
  if (holder && holder.id !== id) {
    const prev = holder;
    holder = undefined;
    prev.pause();
  }
  holder = { id, pause };
}

export function releasePlayback(id: string): void {
  if (holder?.id === id) holder = undefined;
}

/** Test helper. */
export const _playbackHolder = () => holder?.id ?? null;
