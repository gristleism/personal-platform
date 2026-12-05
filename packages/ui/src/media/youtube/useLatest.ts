import { useLayoutEffect, useRef } from "react";

/** A ref that always holds the latest value (updated after render), for callbacks used from timers and players. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
