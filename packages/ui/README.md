# @platform/ui

The component library of the personal apps: the are.na design system's tokens and theme, and the
components every app builds its screens from. Marginalia (Better Everyday) is the reference design.
No product code. Design, naming, theming and the forms pattern: [DESIGN.md](DESIGN.md).

| import | what |
| --- | --- |
| `@platform/ui` | everything below except icons |
| `@platform/ui/theme` | `ThemeProvider`, `useTheme`, `useSurfaceTheme` (= `useUnitTheme`), `useStyles(makeStyles)`, `stylesFor`, `SurfaceProvider kind="paper"\|"turn"` (= `UnitSurface`), `makeTheme` |
| `@platform/ui/theme/tokens` | the tokens: the ONLY file with visual values (palette light/dark + inverted surface, type scale, weights, spacing, gutter, radius 0, hairline, touch, opacities, icon grid) |
| `@platform/ui/theme/preference` | light/dark/system choice (`useThemeChoice`, `getThemePreference().choose`, `THEME_CHOICES`, labels, `configureThemePreference({storageKey})`) |
| `@platform/ui/atoms` | `Body`, `Title`, `Meta`, `Excerpt`, `Button` (plain/primary/outline/solid/link), `IconButton`, `TextAction`, `TextLink`, `Chip`/`Chips`, `Badge`, `TextField`, `Toggle`, `Option`, `Row`, `Stack` |
| `@platform/ui/molecules` | `SectionLabel`, `Card`, `SegmentBar`, `TileStrip` + `Tile`; are.na blocks: `Block` (picture or `TextTile`), `PictureBlock`, `BlockGauge`, `BlockCaption`, `BlockGrid` (`density` spacious/dense), `BlockStrip`; lists and tables: `Rows` + `ListRow`, `KeyValues`, `Stacked`, `Note`; `TextTabs` (with counts); `Combobox` (a filterable choice from a long list: chosen pills, a filter field, option rows; `single` for one; pure `matchOptions` / `visibleOptions`) |
| `@platform/ui/display` | the List / Spacious / Dense (/ Cards) switch: `DisplaySwitch value modes onChange`, `nextDisplay`, `DISPLAY_LABEL`. Needs `react-native-svg` |
| `@platform/ui/layout` | `Page`, `Section`, `Headline`; the header: `Header`, `Breadcrumb`, `HeaderTitle`, `BackLink`, `HeaderAction`, `Brand`; `TabBar` (the app's bottom bar, Marginalia's look, counts), `TextTabBar` (lighter, underline), `TopBar`; `Collapsible`, `KeepMounted`; `Sheet`, `ModalScreen`; `Toast` + `useToast`; `EmptyState`, `Loading`; `useReduceMotion` |
| `@platform/ui/forms` | `useForm({initial, validate, submit})` (pure `formReducer`, `shownError`), `Field form name label help?`, `FormScroll`, `FormError`, `SubmitButton form label busyLabel?`, `SubmitError(message, fieldErrors)`; see DESIGN.md §5 |
| `@platform/ui/media` | the players' generic parts: `ProgressBar` (`media` track), `Scrubber`, `Gauge`; the media clock `playerClock` (`Clock`, `ClockState`) with `bindMediaElement` (web) and `bindExpoPlayer` (expo-video), `trackPlayback` (play / pause / completed); `VideoSurface source clock` (HTML video / expo-video, optional peer `expo-video`); test doubles `FakeMediaElement`, `FakeExpoPlayer`; the audio engine interface `AudioEngine` (`EngineStatus`, `NowPlaying`, `LoadOptions`) with `createFakeEngine` for tests. timecodes `formatClock`, `remainingClock`, `clockPair`, `fractionOf` |
| `@platform/ui/media/player` | the audio player's look from plain props: `Transport` (scrubber, times, back 15 / play / forward 30; `compact` with side slots), `PlayerDock` (the mini player over the tab bar), `PlayerButton`, `PLAYER_WORDS`. Needs `react-native-svg` |
| `@platform/ui/media/youtube` | `YouTubePlayer` (YouTube's own player: iframe on web, react-native-webview page on native, a fake under Jest or when `fake()` says so), `configureYouTube({origin, fake?, endToleranceSec?, testGlobal?})`, `claimPlayback` (one video at a time), `embedUrl`, `playerHtml`. Optional peer `react-native-webview` |
| `@platform/ui/media/expo-audio` | `createExpoAudioEngine({skip?})`: the real `AudioEngine` over expo-audio (background audio, lock-screen controls with skip buttons). Optional peer `expo-audio` |
| `@platform/ui/keyboard` | the iOS keyboard follower: `useKeyboardFollow({view, scrollTo, layer})`, `followFocused()`, pure `keyboardScroll` (Sheet uses it; forms build on it) |
| `@platform/ui/icons` | `Icon name size? color?` (drawn SVG: play, pause, back15, forward30, close, podcast, plus, check, chevrons, spacious, dense, cards, list). Needs `react-native-svg` in the app |
| `@platform/ui/storage` | `keyStorage(key)`: one persisted string per key (file on native, localStorage on web); `createPersistedStore({key, initial, parse})` + `usePersisted(store)` for a UI preference kept as JSON |
| `@platform/ui/web` | `webQueryParam`, `forcedScheme` (`?theme=dark\|light`) |
| `@platform/ui/eslint` | `themeRules({files, tokenFiles})` (CommonJS): no literal colours, type values, radii, shadows or spacing numbers outside the token files |

`@platform/app/theme`, `/theme/tokens`, `/theme/preference`, `/primitives`, `/storage` and `/eslint` re-export
these with the same names, so an app can take a new platform without changing imports.

## Rules for components

- Every value comes from the theme: `const makeStyles = (u: SurfaceTheme) => ({...})` at module level,
  `useStyles(makeStyles)`. Components work on both surfaces in light and dark without knowing which.
- Words come from the app as props; the few the library owns ("Back", "On", "Off") can be overridden.
- Composite parts get `${testID}-<part>` test ids.
- Each component has a snapshot test in light, dark and the inverted surface
  (`snapshotLooks(() => <X />)` from `src/testing/render.tsx`, one file per layer). A changed snapshot is a
  visual change for every app: say so in the PR.

Checks: `pnpm --filter @platform/ui typecheck`, `lint`, `test`.
