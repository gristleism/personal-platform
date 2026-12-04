/**
 * Every visual value in the app lives in this file: colours, type, fonts,
 * weights, spacing, radius, hairline, touch target, media scrim, opacity.
 * Nothing else may contain a literal colour, font size, font weight or radius;
 * read them through `useUnitTheme()` / `useTheme()` (src/theme). The design is
 * being revised, so swapping this file should restyle the whole app.
 *
 * Source: the design prototype's `:root` and its two dark blocks
 * (design/feed-proto/index.html) and CONTRACT.md "Quiet system" and "Matched to
 * the are.na reference": one system family, regular weight with 700 for two
 * small things, three sizes, one 4px-based spacing scale, square
 * corners, 1px hairlines, no shadows, no accent lines, monochrome with colour
 * only for right / wrong.
 */

export type Scheme = "light" | "dark";

/** Colours of one unit surface (paper or the inverted "your turn" practice surface). */
export type SurfaceColors = {
  bg: string;
  fg: string;
  muted: string;
  line: string;
  raise: string;
  /** Emphasis on this surface. Monochrome: the ink of the surface, never a hue. */
  accent: string;
  good: string;
  bad: string;
};

export type Palette = {
  /** Behind the feed (and around it on wide screens). */
  ground: string;
  /** The page: app bar, read and look units. */
  surface: string;
  ink: string;
  muted: string;
  line: string;
  raise: string;
  good: string;
  bad: string;
  /** The square mark next to "N min left today" (text-coloured). */
  timeDot: string;
  /** Behind text laid over media. */
  scrim: string;
  /** Text and controls laid over media. */
  onMedia: string;
  /** Inverted practice surface (prototype `--turn-*`). */
  turn: SurfaceColors;
};

export const palettes: Record<Scheme, Palette> = {
  light: {
    ground: "#FFFFFF",
    surface: "#FFFFFF",
    ink: "#333333",
    muted: "#696969",
    line: "#DEDEDE",
    raise: "#F7F7F7",
    good: "#1F7A4D",
    bad: "#B3402E",
    timeDot: "#333333",
    scrim: "rgba(12, 12, 11, 0.55)",
    onMedia: "#F6F6F3",
    turn: {
      bg: "#1A1A1A",
      fg: "#E5E5E5",
      muted: "#B2B2B2",
      line: "#3A3A3A",
      raise: "#2B2B2B",
      accent: "#E5E5E5",
      good: "#7EDDA8",
      bad: "#FF9C8A",
    },
  },
  dark: {
    ground: "#000000",
    surface: "#000000",
    ink: "#E5E5E5",
    muted: "#B2B2B2",
    line: "#333333",
    raise: "#1A1A1A",
    good: "#5FCB93",
    bad: "#EE8572",
    timeDot: "#E5E5E5",
    scrim: "rgba(12, 12, 11, 0.55)",
    onMedia: "#F6F6F3",
    turn: {
      bg: "#E5E5E5",
      fg: "#1A1A1A",
      muted: "#5E5E5E",
      line: "#CFCFCF",
      raise: "#D6D6D6",
      accent: "#1A1A1A",
      good: "#1F7A4D",
      bad: "#B3402E",
    },
  },
};

/**
 * Type: three sizes, each with its line height (prototype --t-sm/--lh-sm etc.).
 * sm 13: meta, captions, counters, secondary links. md 16: body, options,
 * inputs, buttons. lg 20: the one headline of a practice unit (and the topic
 * name in the app bar), nothing else. No other sizes, no letter-spacing,
 * no uppercase, no italics.
 */
export const lineHeightRatio = { sm: 1.35, md: 1.5, lg: 1.3 } as const;
export const typeScale = {
  sm: { fontSize: 13, lineHeight: 13 * lineHeightRatio.sm },
  md: { fontSize: 16, lineHeight: 16 * lineHeightRatio.md },
  lg: { fontSize: 20, lineHeight: 20 * lineHeightRatio.lg },
} as const;
export type TypeSize = keyof typeof typeScale;

/**
 * Weights, matched to the are.na reference: everything is regular, including
 * headlines (`head`: the large size alone marks a headline). `strong` (700) is
 * for two small things only: the source name in a unit header and the label
 * of a primary button. Nothing else in the app sets a weight.
 */
export const weights = { regular: "400", head: "400", strong: "700" } as const;
export type Weight = keyof typeof weights;

/**
 * One family: the system Helvetica Neue (iOS has it; no font files to load).
 * Web uses the stack below; Android falls back to its system sans.
 */
export const fontFamily = { ios: "Helvetica Neue", web: '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif' } as const;

/**
 * Spacing scale in px (prototype --s1..--s7). Use these steps only.
 * xs: between two lines that read as one (label + value, title + meta).
 * sm: between sibling controls (options, chips, buttons in a row).
 * md: inside controls (vertical), between a picture and its caption.
 * lg: between the blocks of a unit; inside controls (horizontal).
 * xl: above and below a unit. xxl: above a practice unit; larger regions. xxxl: largest regions.
 */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export type Space = keyof typeof space;

/** Side padding of the feed (--gut). */
export const gutter = 20;
/** Square corners everywhere: marks, dots, chips, buttons, inputs, media. */
export const radius = 0;
/** Hairline rules and outlines (the only line width). */
export const hairline = 1;
/** Minimum height of anything tappable (pt). */
export const touch = 44;
/** Minimum height of answer options and primary buttons. */
export const optionHeight = 48;
/** Size of the square source mark in the unit header. */
export const markSize = 36;
/** Square podcast artwork in a unit and in the player. */
export const artSize = 64;
/** Height of the two bottom bars (Today, Path, Library, Review / Topics, You, Settings). */
export const navBarHeight = 52;
/** Height of the segmented module line (one segment per module). */
export const segmentHeight = 6;
/** Track of a progress or scrub bar (the played part is drawn in the text colour). */
export const barHeight = 2;
/**
 * Players (dock, player sheet, podcast and video units). The play head is a
 * thin upright bar so it can never read as a tab underline or a module
 * segment; progress is always a gauge (track plus fill) next to a timecode,
 * never a lone line at an edge. `glyph` is the size of the drawn play
 * triangle and pause bars (no icon font).
 */
export const player = {
  thumbWidth: 4,
  thumbHeight: 20,
  glyph: 14,
  pauseBarWidth: 4,
} as const;
/** The square time-left mark in the app bar. */
export const dotSize = 7;
/** Disabled controls. */
export const disabledOpacity = 0.5;
/** Pressed feedback on plain controls. */
export const pressedOpacity = 0.6;
/** Text underline offset for links (web only). */
export const underlineOffset = 3;
/** Content width cap on wide screens (web / tablet). */
export const maxContentWidth = 560;

/**
 * The long read's paged reader (CONTRACT.md "Long read unit"): the one place
 * allowed a fourth text size. The learner steps through `sizes` with the
 * reader's two "A" controls; the default is 17 at line height 1.6. The bars
 * have fixed heights so the feed card can count pages for the same page box.
 */
export const reader = {
  sizes: [15, 17, 19],
  defaultSizeIndex: 1,
  lineHeightRatio: 1.6,
  /** Page box: side, top and bottom padding around the text column. */
  padX: space.xl,
  padTop: space.xl,
  padBottom: space.lg,
  /** Top bar (close, title, text size). */
  topBarHeight: 56,
  /** Bottom bar: progress rule, then previous / position / next, then a little air. */
  bottomRowHeight: 64,
  bottomPad: space.sm,
  /** The progress bar on the feed card. */
  cardBarHeight: 2,
} as const;
/** Tallest a single picture in a post is drawn (pt); taller ones are cropped to cover. */
export const mediaMaxHeight = 440;
/** Aspect ratio range kept for a single picture in a post (width / height); outside it the picture is cropped. */
export const mediaAspect = { min: 0.8, max: 1.8 } as const;
/**
 * Chat transcript caps (CONTRACT.md "Quiet system": a conversation never grows
 * the feed). The transcript scrolls inside min(frac x window height, max):
 * socratic 46% / 380, ask 36% / 300. `stickSlop` is how close to the bottom
 * still counts as "at the newest message".
 */
export const chatTranscript = { socratic: { frac: 0.46, max: 380 }, ask: { frac: 0.36, max: 300 }, stickSlop: 32 } as const;
