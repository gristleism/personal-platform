import { useEffect, useRef } from "react";
import { bindMediaElement } from "./clock";
import type { VideoSurfaceProps } from "./types";

/**
 * The picture of a video on web: a plain HTML <video> (no native controls; the player draws its own),
 * inline, metadata preloaded, filling its parent (position it in a sized frame) and letting taps through.
 * Its events drive the clock through `bindMediaElement`. A <video> element cannot send headers: a source
 * that needs them fails to load and the clock reports the error.
 */
export function VideoSurface({ source, clock, testID }: VideoSurfaceProps) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return bindMediaElement(el, clock);
  }, [clock]);
  return (
    <video
      ref={ref}
      data-testid={testID}
      src={typeof source === "string" ? source : source.uri}
      playsInline
      preload="metadata"
      controls={false}
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" }}
    />
  );
}
