import type { VideoSurfaceProps } from "./types";

/**
 * Types for `./VideoSurface`: the bundler picks VideoSurface.web.tsx (HTML <video>) or
 * VideoSurface.native.tsx (expo-video) by platform; TypeScript reads this declaration.
 */
export declare function VideoSurface(props: VideoSurfaceProps): React.JSX.Element;
