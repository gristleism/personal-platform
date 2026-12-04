import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Platform, StyleSheet, useColorScheme, type TextStyle } from "react-native";
import { forcedScheme } from "../testHooks";
import { getThemePreference, schemeOf, useThemeChoice } from "./preference";
import * as T from "./tokens";

/**
 * Theme: built from ./tokens (the only file with visual values).
 *
 * - `ThemeProvider` follows the system colour scheme unless the user chose
 *   light or dark in Settings (./preference); on web `?theme=dark|light`
 *   overrides both (for screenshots).
 * - `useTheme()` gives the app-level palette (ground, surface, ink, timeDot...).
 * - `useUnitTheme()` gives the colours of the surface a unit sits on
 *   (`bg fg muted line raise accent good bad`) plus type, spacing and fonts.
 *   `UnitSurface kind="turn"` flips its subtree to the inverted practice
 *   palette, so units never need to know which surface they are on.
 * - `useStyles(makeStyles)` builds a StyleSheet from the unit theme, memoised
 *   per theme and surface (one StyleSheet per makeStyles function, not per card).
 *   Define `makeStyles` at module level so its identity is stable.
 */

export type Scheme = T.Scheme;
export type Surface = "paper" | "turn";
export type FontStyle = Pick<TextStyle, "fontFamily" | "fontWeight">;
/** Ready-made font styles: spread one into a text style. Never set fontWeight yourself. `head` is the 20px headline (regular weight); `strong` (700) is only for the source name in a header and a primary button label. */
export type Fonts = { regular: FontStyle; head: FontStyle; strong: FontStyle };
export type FontsState = "loaded" | "failed";

type Shared = {
  scheme: Scheme;
  fonts: Fonts;
  type: typeof T.typeScale;
  space: typeof T.space;
  gutter: number;
  radius: number;
  hairline: number;
  touch: number;
  optionHeight: number;
  markSize: number;
  artSize: number;
  barHeight: number;
  navBarHeight: number;
  segmentHeight: number;
  player: typeof T.player;
  dotSize: number;
  disabledOpacity: number;
  pressedOpacity: number;
  underlineOffset: number;
  maxContentWidth: number;
  /** Long read reader sizes and page box (the reader's fourth text size lives here). */
  reader: typeof T.reader;
  mediaMaxHeight: number;
  mediaAspect: typeof T.mediaAspect;
  chatTranscript: typeof T.chatTranscript;
};

export type Theme = Shared & { palette: T.Palette; paper: UnitTheme; turn: UnitTheme };

/** What a unit reads: the colours of its surface plus shared tokens. */
export type UnitTheme = Shared &
  T.SurfaceColors & {
    surface: Surface;
    /** Behind text over media, and the text on it. Same on both surfaces. */
    scrim: string;
    onMedia: string;
  };

function makeFonts(): Fonts {
  const family = Platform.select<string | undefined>({ ios: T.fontFamily.ios, web: T.fontFamily.web, default: undefined });
  const of = (w: T.Weight): FontStyle => ({ ...(family ? { fontFamily: family } : {}), fontWeight: T.weights[w] });
  return { regular: of("regular"), head: of("head"), strong: of("strong") };
}

const themeCache = new Map<string, Theme>();

/** Builds (once per scheme and font state) the full theme. */
export function makeTheme(scheme: Scheme, fontsState: FontsState = "loaded"): Theme {
  const key = `${scheme}:${fontsState}`;
  const hit = themeCache.get(key);
  if (hit) return hit;
  const p = T.palettes[scheme];
  const shared: Shared = {
    scheme,
    fonts: makeFonts(),
    type: T.typeScale,
    space: T.space,
    gutter: T.gutter,
    radius: T.radius,
    hairline: T.hairline,
    touch: T.touch,
    optionHeight: T.optionHeight,
    markSize: T.markSize,
    artSize: T.artSize,
    barHeight: T.barHeight,
    navBarHeight: T.navBarHeight,
    segmentHeight: T.segmentHeight,
    player: T.player,
    dotSize: T.dotSize,
    disabledOpacity: T.disabledOpacity,
    pressedOpacity: T.pressedOpacity,
    underlineOffset: T.underlineOffset,
    maxContentWidth: T.maxContentWidth,
    reader: T.reader,
    mediaMaxHeight: T.mediaMaxHeight,
    mediaAspect: T.mediaAspect,
    chatTranscript: T.chatTranscript,
  };
  const media = { scrim: p.scrim, onMedia: p.onMedia };
  const paper: UnitTheme = {
    ...shared,
    ...media,
    surface: "paper",
    bg: p.surface,
    fg: p.ink,
    muted: p.muted,
    line: p.line,
    raise: p.raise,
    accent: p.ink,
    good: p.good,
    bad: p.bad,
  };
  const turn: UnitTheme = { ...shared, ...media, surface: "turn", ...p.turn };
  const theme: Theme = { ...shared, palette: p, paper, turn };
  themeCache.set(key, theme);
  return theme;
}

const ThemeContext = createContext<Theme>(makeTheme("light"));
const SurfaceContext = createContext<Surface>("paper");

/** Follows the system scheme (or `?theme=` on web). `fonts` says whether the bundled fonts loaded. */
export function ThemeProvider({ children, fonts = "loaded", scheme }: { children: ReactNode; fonts?: FontsState; scheme?: Scheme }) {
  const system = useColorScheme();
  const choice = useThemeChoice();
  useEffect(() => void getThemePreference().load(), []);
  const resolved: Scheme = scheme ?? forcedScheme() ?? schemeOf(choice) ?? (system === "dark" ? "dark" : "light");
  const theme = makeTheme(resolved, fonts);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const doc = (globalThis as unknown as { document?: Document }).document;
    if (doc?.body) doc.body.style.backgroundColor = theme.palette.ground;
    if (doc?.documentElement) {
      doc.documentElement.style.colorScheme = resolved;
      doc.documentElement.dataset.theme = resolved;
    }
  }, [theme, resolved]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** App-level theme: palette (ground, surface, ink, timeDot...) and shared tokens. */
export const useTheme = (): Theme => useContext(ThemeContext);

/** Theme of the surface this component sits on (paper, or the inverted practice surface). */
export function useUnitTheme(): UnitTheme {
  const theme = useContext(ThemeContext);
  return theme[useContext(SurfaceContext)];
}

/** Renders children on the paper or the inverted "your turn" surface. Does not draw anything itself. */
export function UnitSurface({ kind, children }: { kind: Surface; children: ReactNode }) {
  return <SurfaceContext.Provider value={kind}>{children}</SurfaceContext.Provider>;
}

type NamedStyles<S> = { [K in keyof S]: S[K] };
const styleCache = new WeakMap<UnitTheme, Map<unknown, unknown>>();

/**
 * `const s = useStyles(makeStyles)` with `const makeStyles = (u: UnitTheme) => ({ ... })`
 * at module level. Returns a StyleSheet created once per theme and surface.
 */
export function useStyles<S extends NamedStyles<S>>(makeStyles: (u: UnitTheme) => S): S {
  const u = useUnitTheme();
  return useMemo(() => stylesFor(u, makeStyles), [u, makeStyles]);
}

export function stylesFor<S extends NamedStyles<S>>(u: UnitTheme, makeStyles: (u: UnitTheme) => S): S {
  let m = styleCache.get(u);
  if (!m) styleCache.set(u, (m = new Map()));
  let s = m.get(makeStyles) as S | undefined;
  if (!s) {
    s = StyleSheet.create(makeStyles(u) as Parameters<typeof StyleSheet.create>[0]) as unknown as S;
    m.set(makeStyles, s);
  }
  return s;
}
