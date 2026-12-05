/**
 * @platform/ui: the component library of the personal apps (design: DESIGN.md).
 *
 *   theme      tokens, ThemeProvider, useTheme / useSurfaceTheme / useStyles, SurfaceProvider, preference
 *   atoms      text, buttons, chips, badge, text field, toggle, option, Row / Stack
 *   molecules  cards and blocks, section label, segment bar, tiles
 *   layout     page, header, tab bars, sheet, modal screen, toast, empty and loading states
 *   forms      useForm, Field, FormScroll, FormError, SubmitButton, SubmitError (DESIGN.md §5)
 *              and the Settings-like inputs: rows, segmented control, select, number, stepper, switch, dates
 *   storage    keyStorage (one persisted string per key; UI preferences use it)
 *
 * Icons are a separate entry, `@platform/ui/icons` (needs react-native-svg).
 */
export * from "./theme";
export * from "./theme/preference";
export * from "./atoms";
export * from "./molecules";
export * from "./layout";
export * from "./forms";
export * from "./storage";
