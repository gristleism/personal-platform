import type { Ref } from "react";
import type { YouTubePlayerHandle, YouTubePlayerProps } from "./types";

/**
 * Types for `./YouTubePlayer`: the bundler picks YouTubePlayer.web.tsx or
 * YouTubePlayer.native.tsx by platform; TypeScript reads this declaration.
 */
export declare function YouTubePlayer(props: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }): React.JSX.Element;
