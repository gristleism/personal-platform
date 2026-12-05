import { useCallback, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { Platform, ScrollView, Text, View, type ScrollViewInstance, type TextInputInstance, type TextInputProps } from "react-native";
import { Button } from "../atoms/buttons";
import { TextField } from "../atoms/textField";
import { useKeyboardFollow } from "../keyboard";
import { useStyles, type UnitTheme } from "../theme";
import { firstBadField, formReducer, hasErrors, initialFormState, nextField, shownError, validateAll, type FieldErrors, type FormAction, type FormState, type FormValues, type Validators } from "./model";

export * from "./model";

/**
 * Forms (DESIGN.md §5): one pattern for field state, validation, the keyboard and submit.
 *
 *   const form = useForm({ initial, validate, submit });
 *   <FormScroll>
 *     <Field form={form} name="name" label="Name" />
 *     <FormError form={form} />
 *     <SubmitButton form={form} label="Create" />
 *   </FormScroll>
 *
 * Inside a `Sheet` put the fields straight in: the sheet's body already scrolls and follows the keyboard.
 *
 * Other inputs (README "Choosing an input"): FormSection / FormRow, SegmentedControl, SelectRow, NumberField +
 * UnitMenu, Stepper, Switch / SwitchRow, DateRow / TimeRow, WeekdayPicker, ReorderableList; each binds with
 * `form.values[name]` and `form.set(name, value)`.
 */

/** Throw from `submit` to show `message` over the button and `fields` under their fields. */
export class SubmitError<V extends FormValues = FormValues> extends Error {
  constructor(
    message: string | null,
    readonly fields: FieldErrors<V> = {},
  ) {
    super(message ?? "");
    this.name = "SubmitError";
  }
}

/** Shown when `submit` throws something that is not a `SubmitError` (override with `failedMessage`). */
export const DEFAULT_FAILED_MESSAGE = "That did not work. Try again.";

export type Form<V extends FormValues> = {
  state: FormState<V>;
  values: V;
  busy: boolean;
  /** Sets a value (a toggle, an option group, a picker). */
  set: <K extends keyof V>(name: K, value: V[K]) => void;
  /** Marks a field as left: its error shows from now on. */
  blur: (name: keyof V) => void;
  error: (name: keyof V) => string | undefined;
  /** Validates, then calls `submit` once (taps while one runs are ignored). True when it went through. */
  submit: () => Promise<boolean>;
  reset: (values?: V) => void;
  /** Bindings for a `TextField` (what `Field` uses). */
  text: (name: keyof V) => {
    value: string;
    onChangeText: (text: string) => void;
    onBlur: () => void;
    onSubmit: () => void;
    returnKeyType: TextInputProps["returnKeyType"];
    inputRef: (el: TextInputInstance | null) => void;
  };
};

export function useForm<V extends FormValues>({
  initial,
  validate,
  submit,
  failedMessage = DEFAULT_FAILED_MESSAGE,
}: {
  initial: V;
  validate?: Validators<V>;
  /** Saves the values. Throw `SubmitError` for an answer the person can act on. */
  submit: (values: V) => Promise<void> | void;
  failedMessage?: string;
}): Form<V> {
  const [state, dispatch] = useReducer(
    (s: FormState<V>, a: FormAction<V>) => formReducer(s, a, validate),
    undefined,
    () => initialFormState(initial, validate),
  );
  // Read by `submit`, which runs from events after the render they belong to.
  const rules = useRef(validate);
  const send = useRef(submit);
  const latest = useRef(state);
  useEffect(() => {
    rules.current = validate;
    send.current = submit;
    latest.current = state;
  });
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Fields in the order of `initial`; only those with a mounted input take focus.
  const order = useMemo(() => Object.keys(initial) as (keyof V)[], [initial]);
  const inputs = useRef(new Map<keyof V, TextInputInstance>());
  const focusable = useCallback((k: keyof V) => inputs.current.has(k), []);

  const run = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) return false;
    const errors = validateAll(latest.current.values, rules.current);
    if (hasErrors(errors)) {
      dispatch({ type: "attempt" });
      const bad = firstBadField(order, errors, focusable);
      if (bad != null) inputs.current.get(bad)?.focus();
      return false;
    }
    inFlight.current = true;
    dispatch({ type: "submitStart" });
    try {
      await send.current(latest.current.values);
      if (alive.current) dispatch({ type: "submitDone" });
      return true;
    } catch (e) {
      if (alive.current) {
        const known = e instanceof SubmitError;
        const fields = known ? (e.fields as FieldErrors<V>) : {};
        dispatch({ type: "submitFailed", formError: known ? e.message || null : failedMessage, fieldErrors: fields });
        const bad = firstBadField(order, fields, focusable);
        if (bad != null) inputs.current.get(bad)?.focus();
      }
      return false;
    } finally {
      inFlight.current = false;
    }
  }, [order, focusable, failedMessage]);

  const set = useCallback(<K extends keyof V>(name: K, value: V[K]) => dispatch({ type: "change", name, value }), []);
  const blur = useCallback((name: keyof V) => dispatch({ type: "blur", name }), []);

  return {
    state,
    values: state.values,
    busy: state.status === "submitting",
    set,
    blur,
    error: (name) => shownError(state, name),
    submit: run,
    reset: (values = initial) => dispatch({ type: "reset", values }),
    text: (name) => {
      // Inputs register after the first render, so the key's word is decided by which values are text.
      const next = nextField(order, name, (k) => typeof state.values[k] === "string");
      return {
        value: String(state.values[name] ?? ""),
        onChangeText: (t: string) => set(name, t as V[keyof V]),
        onBlur: () => blur(name),
        onSubmit: () => {
          const to = nextField(order, name, focusable);
          if (to != null) inputs.current.get(to)?.focus();
          else void run();
        },
        returnKeyType: next != null ? "next" : "done",
        inputRef: (el: TextInputInstance | null) => {
          if (el) inputs.current.set(name, el);
          else inputs.current.delete(name);
        },
      };
    },
  };
}

const makeStyles = (u: UnitTheme) => ({
  field: { gap: u.space.xs },
  label: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  help: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  error: { ...u.fonts.regular, ...u.type.sm, color: u.bad },
  scroll: { flex: 1 },
  body: { paddingHorizontal: u.gutter, paddingVertical: u.space.xl, gap: u.space.lg },
});

/**
 * A labelled text field bound to a form: label above (13, muted), the input, then the error (13, `bad`)
 * or the help line. Ids: the input is `testID` (default `field-<name>`), the error `<testID>-error`.
 */
export function Field<V extends FormValues>({
  form,
  name,
  label,
  help,
  placeholder,
  testID,
  multiline,
  autoFocus,
  autoCapitalize,
  autoCorrect,
  keyboardType,
  secureTextEntry,
  textContentType,
  autoComplete,
}: {
  form: Form<V>;
  name: keyof V & string;
  label: string;
  help?: string;
  placeholder?: string;
  testID?: string;
  multiline?: boolean;
  autoFocus?: boolean;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoCorrect?: boolean;
  keyboardType?: TextInputProps["keyboardType"];
  secureTextEntry?: boolean;
  textContentType?: TextInputProps["textContentType"];
  autoComplete?: TextInputProps["autoComplete"];
}) {
  const s = useStyles(makeStyles);
  const id = testID ?? `field-${name}`;
  const bind = form.text(name);
  const error = form.error(name);
  return (
    <View style={s.field}>
      <Text style={s.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {label}
      </Text>
      <TextField
        {...bind}
        testID={id}
        placeholder={placeholder}
        accessibilityLabel={label}
        multiline={multiline}
        autoFocus={autoFocus}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
        textContentType={textContentType}
        autoComplete={autoComplete}
        editable={!form.busy}
        returnKeyType={multiline ? undefined : bind.returnKeyType}
        onSubmit={multiline ? undefined : bind.onSubmit}
      />
      {error ? (
        <Text style={s.error} testID={`${id}-error`} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : help ? (
        <Text style={s.help}>{help}</Text>
      ) : null}
    </View>
  );
}

/** The message of a failed submit, over the button. Nothing while there is none. */
export function FormError<V extends FormValues>({ form, testID = "form-error" }: { form: Form<V>; testID?: string }) {
  const s = useStyles(makeStyles);
  if (!form.state.formError) return null;
  return (
    <Text style={s.error} testID={testID} accessibilityRole="alert" accessibilityLiveRegion="polite">
      {form.state.formError}
    </Text>
  );
}

/** The form's one primary button: submits, and is disabled with `busyLabel` while the submit runs. */
export function SubmitButton<V extends FormValues>({ form, label, busyLabel, testID = "form-submit" }: { form: Form<V>; label: string; busyLabel?: string; testID?: string }) {
  return <Button variant="primary" label={form.busy && busyLabel ? busyLabel : label} onPress={() => void form.submit()} disabled={form.busy} testID={testID} />;
}

/**
 * The scrolling page a form sits in: keeps taps while the keyboard is up, makes room for the iOS keyboard
 * and keeps the focused field and the button under it above the keyboard (the keyboard follower; `layer` 1
 * when it sits above another following view).
 */
export function FormScroll({ children, testID, layer = 0 }: { children: ReactNode; testID?: string; layer?: number }) {
  const s = useStyles(makeStyles);
  const scroll = useRef<ScrollViewInstance>(null);
  const keyboard = useKeyboardFollow({ view: () => scroll.current, scrollTo: (y) => scroll.current?.scrollTo({ y, animated: true }), layer });
  return (
    <ScrollView
      ref={scroll}
      testID={testID}
      style={s.scroll}
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      automaticallyAdjustKeyboardInsets
      onScroll={keyboard.onScroll}
      scrollEventThrottle={32}
    >
      {children}
    </ScrollView>
  );
}

// Inputs for Settings-like forms (DESIGN.md §5 "Choosing an input").
export { Chevron, FormRow, FormRowPanel, FormSection, type FormRowProps } from "./rows";
export { cleanNumber, clampNumberText, NumberField, SegmentedControl, Stepper, stepValue, Switch, SwitchRow, toggleDay, WeekdayPicker, type SegmentOption } from "./controls";
export { ChoiceMenu, measureAnchor, menuPlacement, SelectRow, UnitMenu, type Anchor, type ChoiceOption } from "./select";
export { CalendarMonth, DateField, DateRow, TimeRow, type DateFieldProps, type DateMode } from "./dateRow";
export { configureDatePicker, nativeDatePicker, type NativeDatePickerProps } from "./datePicker";
export { moveItem, ReorderableList } from "./reorder";
export * from "./dates";
