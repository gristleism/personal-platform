# @platform/ui: design

The component library every personal app builds its screens from. Marginalia (Better Everyday,
`apps/mobile`) is the reference design; the are.na look is the design system in `src/theme/tokens.ts`.
This note covers what exists today, the layers, naming, the theming API and the forms pattern, and the
phases it is built in. Product logic (feeds, learning, topics, workouts...) never goes in here.

## 1. What Marginalia has, and what is generic

Already in the platform (`@platform/app/theme`, `@platform/app/primitives`, PRs 1 and 5): tokens,
`ThemeProvider` / `useUnitTheme` / `useStyles` / `UnitSurface`, the light/dark/system preference, `Body`,
`Title`, `Meta`, `Excerpt`, `Button` (plain, primary, outline, solid, link), `IconButton`, `Row`, `Stack`,
`TextField`, and the block layout (`TopBar`, `SectionLabel`, `Card`, `TextAction`, `SegmentBar`, `TileStrip`
/ `Tile`, `Chip` / `Chips`, `TextTabBar`). Marginalia pins `6615e0b` and does not use the block layout yet;
the health app uses all of it.

Still inside Marginalia (`apps/mobile/src`):

| Where | What | Generic? | Goes to |
|---|---|---|---|
| `blocks/Blocks.tsx` | `Block`, `PictureBlock`, `TextTile`, `BlockGrid`, `BlockGauge`, `BlockCaption` | yes (takes plain props; `BlockStrip` takes `PostBlock`, the strip itself is generic) | molecules |
| `blocks/DisplayButton.tsx`, `display/` | List / Spacious / Dense / Cards icon button and its saved choice | the switch, the icon and a persisted store are; the page names (library, topics) are not | `@platform/ui/display` (`DisplaySwitch`), storage (`createPersistedStore`) |
| `nav/parts.tsx` | `Page`, `Section`, `Rows`, `FilledRow`, `KeyValues`, `TextLink`, `Note`, `Tabs` (text tabs with counts), `Segments`, `Stacked`, `Headline` | yes | molecules (rows, table, text tabs) and layout (page, section) |
| `nav/Sheet.tsx` | bottom sheet: scrim, title, Close, Escape, pinned area, follow-end, keyboard | yes | layout |
| `nav/Shell.tsx` | header with breadcrumb ("Topics / Ikebana"), back link, brand, collapsing header, bottom text tab bar with counts, toast | the pieces are (`Header`, `Breadcrumb`, `BackLink`, `TabBar`, `Collapsible`, `Toast`); the shell's own wiring is product | layout |
| `keyboard/` | `useKeyboardFollow`, `followFocused`, pure `keyboardScroll` | yes | forms |
| `feed/primitives/icons.tsx` | drawn SVG icons (play, pause, back 15, forward 30, close, podcast) | yes (mark "podcast" stays generic as an icon) | atoms (`Icon`) |
| `feed/primitives/choice.tsx` | answer option with right / wrong marks | yes as a selectable option | atoms (`Option`) |
| `feed/primitives/progress.tsx` | `ProgressBar`, `Scrubber`, `Gauge` | yes | atoms (phase 2) |
| `feed/primitives/media.tsx`, `podcast/`, `reading/`, `youtube/`, `video/`, `feed/cards/*`, `FeedCard`, `review/`, `topics/`, `habit/` | units, players, reader, flows | no: product | stay |

From the health app (`apps/mobile/src/ui`): `Screen` (top bar over a scrolling column), `ListRow` (hairline
row with chevron or check), `Loading`, `PlusButton`, plus hand-rolled `useState` forms in Settings and the
plan editor. These confirm the shapes above; `Screen`, `ListRow`, `Loading` and a plus icon move up.

No app has a toggle, a badge, a form state hook, an empty state or a full-screen modal as a component yet.
Toggles today are filled rows with "On" / "Off" at the side (Marginalia's Reminders); that is the look the
`Toggle` atom keeps.

## 2. Package and layers

`packages/ui` is `@platform/ui`. It depends on nothing of ours; `@platform/app` depends on it (its sign-in
screen uses the atoms). The theme moves here from `@platform/app`; the old paths `@platform/app/theme`,
`/theme/tokens`, `/theme/preference`, `/primitives` and `/eslint` stay as re-exports, so an app can take a
new platform without touching its imports, then move its imports when it likes.

```
src/theme      tokens.ts (the only file with visual values), ThemeProvider, hooks, preference, lint rules
src/atoms      Text (Body, Title, Meta, Excerpt), Button, IconButton, Icon, Chip, Badge, TextField, Toggle, Option, Row, Stack
src/molecules  Card, Block family, BlockGrid, BlockStrip, ListRow / Rows, KeyValues (table), Stacked, Note, SectionLabel, SegmentBar, TileStrip, TextTabs, Combobox
src/display    DisplaySwitch (separate entry: icons need react-native-svg)
src/layout     Page, Section, Headline, Header + Breadcrumb + HeaderTitle + BackLink + HeaderAction + Brand, TabBar, TextTabBar, TopBar,
               Collapsible, KeepMounted, Sheet, ModalScreen, Toast, EmptyState, Loading
src/keyboard   the iOS keyboard follower (Sheet and forms use it)
src/forms      useForm, Field, FormScroll (keyboard), SubmitButton, FormError, SubmitError; the Settings-like inputs
               (FormSection, FormRow, SegmentedControl, SelectRow + ChoiceMenu, NumberField + UnitMenu, Stepper,
               Switch / SwitchRow, DateRow / TimeRow / DateField / CalendarMonth, WeekdayPicker, ReorderableList)
               and the pure date helpers (dates.ts)
```

Imports: `@platform/ui` (everything), or a layer: `@platform/ui/theme`, `/atoms`, `/molecules`, `/layout`,
`/forms`. A layer only imports from layers above it in that list.

## 3. Naming

- Components are plain nouns in PascalCase with no prefix (`Card`, `Sheet`, `Toggle`); hooks `useX`; pure
  helpers are verbs (`nextChoice`, `validate`). No product words ("unit", "post", "topic") in public names.
- Variants are one string prop named for what changes: `variant` for look, `size` never (three type sizes
  are fixed), `tone` for meaning (`"fg" | "good" | "bad"`), `state` for a fixed state machine.
- Props: `label` for the words a control shows, `accessibilityLabel` only when the spoken text differs,
  `onPress` / `onChange(value)`, `testID`. A composite gives its parts `${testID}-<part>` ids
  (`${testID}-back`, `${testID}-close`, `${testID}-error`).
- Words on screen come from the app (props), never from the library, except the few generic words a
  control needs ("Back", "Close", "On", "Off"), each overridable by a prop.

## 4. Theming API

Unchanged in shape; renamed where the name was Marginalia's.

- `tokens.ts` holds every visual value: palettes `light` / `dark` (ground, surface, ink, muted, line,
  raise, good, bad, scrim, onMedia, and the inverted `turn` surface), three type sizes, weights, font family,
  spacing scale, gutter, radius 0, hairline, touch, option height, opacities, widths. Apps cannot change
  colours: one look across apps is the point. App-only sizes stay in the app's `src/theme/appTokens.ts`.
- `ThemeProvider` resolves the scheme: `scheme` prop, then `?theme=` (web tests), then the saved choice
  (`getThemePreference()`: system / light / dark, storage key set by `configureThemePreference`), then the
  system. It builds the theme once per scheme.
- `useTheme()` is the app-level palette; `useSurfaceTheme()` (alias of today's `useUnitTheme()`) is the
  colours of the surface a component sits on (`bg fg muted line raise accent good bad`) plus all shared
  tokens. `<SurfaceProvider kind="turn">` (alias of `UnitSurface`) flips a subtree to the inverted surface,
  so every component works on both without knowing which. `SurfaceTheme` aliases `UnitTheme`.
- Styles: `const makeStyles = (u: SurfaceTheme) => ({...})` at module level and `useStyles(makeStyles)`:
  one StyleSheet per theme and surface. `themeRules` (eslint) forbids literal colours, type values, radii,
  shadows and spacing numbers outside the token files.

## 5. Forms

One pattern for every form, from field state to the keyboard to the submit.

```ts
const form = useForm({
  initial: { name: "", minutes: "15" },
  validate: { name: (v) => (v.trim() ? null : "Give it a name"), minutes: (v) => (isInt(v, 5, 30) ? null : "5 to 30 minutes") },
  submit: async (values) => { await api.create(values); },        // throw SubmitError(message, fieldErrors?) for server errors
});
<FormScroll>                                                       // keyboard: keeps the focused field and the submit above it
  <Field form={form} name="name" label="Name" help="Two or three words" autoFocus />
  <Field form={form} name="minutes" label="Minutes a day" keyboardType="number-pad" />
  <FormError form={form} />
  <SubmitButton form={form} label="Create" />
</FormScroll>
```

- State is a pure reducer (`formReducer` in `src/forms/model.ts`, unit tested): values, touched, errors,
  server errors, `attempted`, `status` (`idle | submitting | failed | done`), `formError`. Field errors show after the field is blurred or after a
  submit attempt, never while typing the first time; a fixed field clears its error as you type.
- Validation: per-field functions `(value, values) => string | null`, run on change, on blur and before
  submit. Submit with errors focuses the first bad field and does not call `submit`.
- Submit: one in flight (double taps ignored), the button disabled and labelled by the app while busy,
  `FormError` shows the message of a `SubmitError` thrown by `submit` (any other throw shows the generic
  `failedMessage`) above the button; a `SubmitError`'s field errors go on their fields until they change.
  Return on a field moves to the next text field in the order of `initial`; on the last one it submits.
- Keyboard: `FormScroll` is a ScrollView with `keyboardShouldPersistTaps`, iOS keyboard insets, and the
  keyboard follower moved from Marginalia (`useKeyboardFollow`: measures the focused input and scrolls it,
  plus its button row, above the keyboard; layered so a sheet's form does not move the page under it).
  `Sheet` uses the same follower, so a form in a sheet puts its fields straight in the sheet (no `FormScroll`).
- Fields render through `TextField` (`form.text(name)` gives the bindings `Field` uses); a `Toggle` or an
  `Option` group binds with `form.values[name]` and `form.set(name, value)`. So a form's look is the atoms' look; label 13 muted above, help or error 13 under (error in `bad` with words).
- Inputs other than text (README "Choosing an input"): one control per kind of choice, in rows like iOS
  Settings: a `FormSection` (13 muted label over a hairline) of `FormRow`s (48pt, label left, value muted
  right or a trailing control, hairline under). Each binds the same way:
  `<SegmentedControl value={form.values.kind} onChange={(v) => form.set("kind", v)} ... />`, likewise
  `SelectRow`, `Stepper`, `SwitchRow`, `WeekdayPicker`, `DateRow` / `TimeRow` (strings: `"YYYY-MM-DD"`,
  `"HH:MM"`), `ReorderableList` (the array). A `NumberField` keeps a string (`form.values.amount` /
  `(t) => form.set("amount", t)`), so a validator checks it like any text field; it clamps to `min` / `max` on
  blur. Selected states are inverted (ink fill, paper text), boxes are 1px outlines, radius 0; the choice
  menu is a raised box with a hairline over the scrim, no shadow. Dates are never typed: the browser's input
  on web, the native picker on iOS when installed (`@platform/ui/forms/native-date-picker`), else the
  library's calendar and steppers.

## 6. Phases

Each phase: components with snapshot tests (light, dark, inverted surface) in `packages/ui`, a platform PR,
then a Marginalia `platform:update` PR pinned to the merge commit that moves its copies onto the library with
no visual change (web screenshots before and after, pixel compared, plus its e2e style audit), then Ian tags
`vX.Y.Z`.

1. Package, theme moved, atoms (incl. `Icon`, `Toggle`, `Badge`, `Option`). Old `@platform/app` paths
   re-export.
2. Molecules: blocks and grids, rows and tables, text tabs, `DisplaySwitch` with `createPersistedStore`.
3. Global layout: page, header and breadcrumb, tab bar, sheet, modal, empty / loading, toast.
4. Forms: `useForm`, fields, `FormScroll` with the keyboard follower.
5. Media (Ian, 2026-12-04: the players are generic enough), in two steps: 5a the progress parts, player
   tokens, the media clock and `VideoSurface`; 5b the audio engine (`AudioEngine`, fake, expo-audio engine);
   5c the transport, dock and YouTube embed (`/media/player`, `/media/youtube`). a separate entry `@platform/ui/media` with
   optional peers `expo-audio`, `expo-video`, `react-native-webview`. Generic: the progress parts
   (`ProgressBar`, `Scrubber`, `Gauge`), the player look's tokens (track, round head, play button, drawn
   icons), `AudioPlayer` (transport: play/pause, back 15, forward 30, scrubber, times, speed) and
   `MiniPlayer` dock driven by a player state, the audio engine (`AudioEngine` over expo-audio with
   lock-screen metadata, plus a fake for tests), `VideoPlayer` (poster, tap to play, controls) over
   `VideoSurface` (expo-video / HTML video), the player clock (`playerClock`, element and expo bindings,
   play / pause / completed events) and the YouTube embed. Stays in Marginalia: the podcast shelf, store,
   downloads and progress events, episode notes, YouTube lesson segments and questions, the player sheet's
   module link.
6. Copier template (its dependency on `@platform/ui` lands in phase 1): new apps start from a `Page` with a header, tab bar and one
   form.
