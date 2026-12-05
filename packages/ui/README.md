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
| `@platform/ui/forms` | `useForm({initial, validate, submit})` (pure `formReducer`, `shownError`), `Field form name label help?`, `FormScroll`, `FormError`, `SubmitButton form label busyLabel?`, `SubmitError(message, fieldErrors)`; see DESIGN.md §5; Settings-like inputs (see "Choosing an input" below): `FormSection label right?`, `FormRow label value? onPress? chevron? children?`, `SegmentedControl options value onChange accessibilityLabel`, `SelectRow label options value onChange placeholder?` (+ `ChoiceMenu`), `NumberField value onChangeText unit? min? max? accessibilityLabel` with `UnitMenu options value onChange accessibilityLabel`, `Stepper value onChange min max step? unit? accessibilityLabel`, `Switch` / `SwitchRow`, `DateRow` / `TimeRow` / `DateField` / `CalendarMonth`, `WeekdayPicker value onChange labels? firstDay?`, `ReorderableList items keyOf render onChange labelOf? removeLabel?`; pure date helpers (`formatDate`, `addDays`, `monthGrid`, `formatTime`, ... in `src/forms/dates.ts`) |
| `@platform/ui/forms/native-date-picker` | `installNativeDatePicker()`: the iOS picker for `DateRow` / `TimeRow` (inline calendar, time wheels). Optional peer `@react-native-community/datetimepicker` (`9.2.1` on Expo SDK 58) |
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

## Choosing an input

One control per kind of choice (iOS Settings forms, Base UI's input set). Rows sit in a `FormSection`;
each binds to a form with `form.values[name]` and `form.set(name, value)` (DESIGN.md §5).

| the choice | use |
| --- | --- |
| one of 2-5 options, always visible ("Morning / Midday / Evening / Bedtime") | `SegmentedControl` |
| one of 6+ options, or one rarely changed ("Route") | `SelectRow` (menu under the row; `hint` per option) |
| a number ("Amount 2 mg") | `NumberField` in a `FormRow`, with a text `unit` or a `UnitMenu` |
| a small whole number in a range ("Every 7 days") | `Stepper` |
| on / off ("Ends") | `SwitchRow` (`Switch` alone where a row does not fit; `Toggle` is the older filled-row look) |
| a date, a date and time, a time of day | `DateRow` (`mode` "date" / "datetime"), `TimeRow`: never typed text |
| days of the week | `WeekdayPicker` (0 = Sunday, Monday first) |
| an ordered list the person arranges | `ReorderableList` (up / down and Remove; screen-reader actions) |
| free text | `Field` (a `TextField`) |
| many of a long, filterable list | `Combobox` |

Dates: values are local days `"YYYY-MM-DD"`, local times `"HH:MM"`, and for `mode="datetime"` an ISO instant.
On web the rows hold the browser's own `date` / `time` / `datetime-local` input. On iOS they open the native
picker under the row when the app called `installNativeDatePicker()` from
`@platform/ui/forms/native-date-picker` once at startup (the app installs the optional peer:
`npx expo install @react-native-community/datetimepicker`, 9.2.1 on SDK 58, then a new native build); without
it, and on Android, they open the library's own calendar (`CalendarMonth`) and hour / minute steppers. Apps
that never import that entry need nothing installed.

## Rules for components

- Every value comes from the theme: `const makeStyles = (u: SurfaceTheme) => ({...})` at module level,
  `useStyles(makeStyles)`. Components work on both surfaces in light and dark without knowing which.
- Words come from the app as props; the few the library owns ("Back", "On", "Off") can be overridden.
- Composite parts get `${testID}-<part>` test ids.
- Each component has a snapshot test in light, dark and the inverted surface
  (`snapshotLooks(() => <X />)` from `src/testing/render.tsx`, one file per layer). A changed snapshot is a
  visual change for every app: say so in the PR.

Checks: `pnpm --filter @platform/ui typecheck`, `lint`, `test`.
