import { useCallback, useEffect, useRef } from "react";
import { Keyboard, Platform, TextInput, type KeyboardEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { keyboardScroll, type Box } from "./model";

export * from "./model";

/**
 * Keeps the focused text field and its buttons above the iOS keyboard in a scrolling view (the feed, a sheet,
 * a review session). The view keeps `automaticallyAdjustKeyboardInsets` (it makes the room); this scrolls
 * further once the keyboard is up, when the field grows as the learner types (`followFocused`), and when a
 * field is focused while the keyboard is already up.
 *
 * Only the views of the top layer act (a sheet or the review session above the feed), so the feed under a
 * sheet never moves for the sheet's field.
 */

export type Measurable = { measureInWindow(cb: (x: number, y: number, width: number, height: number) => void): void };
type Follower = { layer: number; adjust: () => void };

const followers = new Set<Follower>();
let keyboardTop = 0;
let started = false;

const topLayer = () => Math.max(-1, ...[...followers].map((f) => f.layer));
const adjustAll = () => {
  const top = topLayer();
  for (const f of followers) if (f.layer === top) f.adjust();
};

function start() {
  if (started || Platform.OS !== "ios") return;
  started = true;
  const shown = (e: KeyboardEvent) => {
    keyboardTop = e.endCoordinates.screenY;
    adjustAll();
  };
  Keyboard.addListener("keyboardDidShow", shown);
  Keyboard.addListener("keyboardDidChangeFrame", shown);
  Keyboard.addListener("keyboardDidHide", () => {
    keyboardTop = 0;
  });
}

const measure = (m: Measurable | null | undefined): Promise<Box | null> =>
  new Promise((resolve) => {
    if (!m?.measureInWindow) return resolve(null);
    try {
      m.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
    } catch {
      resolve(null);
    }
  });

/** Call after the focused field's text changes: a multiline field that grew is brought back above the keyboard. */
export function followFocused(): void {
  if (Platform.OS !== "ios" || !keyboardTop) return;
  setTimeout(adjustAll, 50);
}

/**
 * For a scrolling view: `view()` returns something to measure (the FlatList's native scroll ref, the
 * ScrollView), `scrollTo(y)` moves it. Pass the returned `onScroll` to the view (or call it from yours).
 */
export function useKeyboardFollow({ view, scrollTo, layer = 0 }: { view: () => Measurable | null | undefined; scrollTo: (y: number) => void; layer?: number }) {
  const offset = useRef(0);
  const args = useRef({ view, scrollTo });
  useEffect(() => {
    args.current = { view, scrollTo };
  });
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    start();
    const self: Follower = {
      layer,
      adjust: () => {
        const input = TextInput.State.currentlyFocusedInput() as unknown as Measurable | null;
        if (!input || !keyboardTop) return;
        void Promise.all([measure(input), measure(args.current.view())]).then(([field, box]) => {
          if (!field || !box) return;
          const dy = keyboardScroll({ field, view: box, keyboardTop });
          if (dy > 0) args.current.scrollTo(offset.current + dy);
        });
      },
    };
    followers.add(self);
    // A field focused as this view appears (a sheet opening with the keyboard already up).
    if (keyboardTop) setTimeout(adjustAll, 50);
    return () => {
      followers.delete(self);
    };
  }, [layer]);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  }, []);
  return { onScroll };
}
