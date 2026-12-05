/**
 * The design system's visual values live in this file: colours, type, fonts,
 * weights, spacing, radius, hairline, touch target, media scrim, opacity.
 * Nothing else in the platform may contain a literal colour, font size, font
 * weight or radius; read them through `useUnitTheme()` / `useTheme()`
 * (src/theme). An app keeps its own sizes (players, readers, bars...) in one
 * app tokens file of its own, exempted by its `themeRules({ tokenFiles })`;
 * nothing app-specific belongs here.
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
  /** The page: headers, read and look units. */
  surface: string;
  ink: string;
  muted: string;
  line: string;
  raise: string;
  good: string;
  bad: string;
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
/** Disabled controls. */
export const disabledOpacity = 0.5;
/** Pressed feedback on plain controls. */
export const pressedOpacity = 0.6;
/** Text underline offset for links (web only). */
export const underlineOffset = 3;
/** Content width cap on wide screens (web / tablet). */
export const maxContentWidth = 560;
/** Height of one segment of a SegmentBar (progress through steps, days, exercises). */
export const segmentHeight = 6;
/** Thickness of the underline under the active tab of a TextTabBar. */
export const tabIndicator = 3;

/**
 * Drawn icons (@platform/ui/icons): a 24-unit grid, square-ended strokes of `iconStroke` units, the number
 * inside back / forward icons at `iconNumber` units, and the default drawn size in pt.
 */
export const iconStroke = 2;
export const iconNumber = 7.5;
export const iconSize = 24;
/**
 * Blocks (after are.na): the border of a text tile (a block with no picture, its words centred in a
 * square; 1px hairline in a small strip), the gap of the dense edge-to-edge grid, and the track under a
 * block that shows progress.
 */
export const tileBorder = 2;
export const denseGap = 2;
export const gaugeHeight = 3;
/** The line under the current tab of a row of text tabs (TextTabs), and a thin progress track. */
export const lineIndicator = 2;
/** Drawn size of the display switch's icon. */
export const displayIcon = 20;
/** The app's bottom tab bar (TabBar): its height and the thick bar along the foot of the current tab. */
export const tabBarHeight = 52;
export const tabMark = 4;
/**
 * Players (@platform/ui/media: progress parts, the audio transport and dock, video). A thin progress line is
 * `progressLine` high. The players' own language (Marginalia, 2026-12-04): a thicker track with a visible
 * unplayed part (`trackOpacity` of the text colour), a round playhead (the one round thing: it grows while
 * dragged), the upright scrub thumb of the thin bar, drawn icons at three sizes, the play button square, and
 * square artwork in the dock and on the player sheet. `glyph` / `pauseBarWidth`: a drawn play triangle and
 * pause bars without an icon font.
 */
export const progressLine = 2;
export const player = {
  thumbWidth: 4,
  thumbHeight: 20,
  glyph: 14,
  pauseBarWidth: 4,
  trackHeight: 3,
  trackOpacity: 0.25,
  head: 12,
  headActive: 20,
  headRadius: 10,
  icon: { sm: 24, md: 30, lg: 44 },
  dockArt: 40,
  sheetArt: 56,
  playButton: 56,
  playButtonCompact: 48,
} as const;
/**
 * Form inputs (@platform/ui/forms, the iOS Settings-like rows): the boxed number field and unit menu, the
 * square switch (outline and knob), the value cell of a stepper, the anchored choice menu's width, and how
 * far a segment's label may shrink to fit.
 */
export const formControl = {
  numberWidth: 88,
  unitWidth: 64,
  switchWidth: 44,
  switchHeight: 26,
  switchKnob: 18,
  stepperValue: 48,
  menuWidth: 280,
  minFontScale: 0.75,
} as const;
