/**
 * Form state as a pure reducer (DESIGN.md §5). `useForm` (index.tsx) holds it with `useReducer` and adds
 * the focus and submit wiring; everything that decides what a form shows is here and unit tested.
 */

export type FormValues = Record<string, unknown>;
/** A field's check: the words to show when the value is wrong, else null. */
export type Validator<V extends FormValues, K extends keyof V = keyof V> = (value: V[K], values: V) => string | null | undefined;
export type Validators<V extends FormValues> = { [K in keyof V]?: Validator<V, K> };
export type FieldErrors<V extends FormValues> = { [K in keyof V]?: string };
export type FormStatus = "idle" | "submitting" | "failed" | "done";

export type FormState<V extends FormValues> = {
  values: V;
  /** Fields the person has left at least once: their errors show from then on. */
  touched: { [K in keyof V]?: boolean };
  /** Errors from the validators, for every field, shown or not. */
  errors: FieldErrors<V>;
  /** Errors the server gave a field; cleared when that field changes. */
  serverErrors: FieldErrors<V>;
  /** A submit was tried: every field's error shows. */
  attempted: boolean;
  status: FormStatus;
  /** The message over the submit button after a failed submit. */
  formError: string | null;
};

export type FormAction<V extends FormValues> =
  | { type: "change"; name: keyof V; value: unknown }
  | { type: "blur"; name: keyof V }
  | { type: "attempt" }
  | { type: "submitStart" }
  | { type: "submitFailed"; formError: string | null; fieldErrors?: FieldErrors<V> }
  | { type: "submitDone" }
  | { type: "reset"; values: V };

/** Runs every validator. */
export function validateAll<V extends FormValues>(values: V, validate: Validators<V> = {}): FieldErrors<V> {
  const out: FieldErrors<V> = {};
  for (const name of Object.keys(validate) as (keyof V)[]) {
    const check = validate[name] as Validator<V> | undefined;
    const msg = check?.(values[name], values);
    if (msg) out[name] = msg;
  }
  return out;
}

export const hasErrors = <V extends FormValues>(errors: FieldErrors<V>) => Object.values(errors).some(Boolean);

export function initialFormState<V extends FormValues>(values: V, validate?: Validators<V>): FormState<V> {
  return { values, touched: {}, errors: validateAll(values, validate), serverErrors: {}, attempted: false, status: "idle", formError: null };
}

export function formReducer<V extends FormValues>(state: FormState<V>, action: FormAction<V>, validate?: Validators<V>): FormState<V> {
  switch (action.type) {
    case "change": {
      const values = { ...state.values, [action.name]: action.value } as V;
      const serverErrors = { ...state.serverErrors };
      delete serverErrors[action.name];
      // A finished or failed form becomes editable again; the old form message goes once something changes.
      const status = state.status === "submitting" ? "submitting" : "idle";
      return { ...state, values, errors: validateAll(values, validate), serverErrors, status, formError: status === "idle" ? null : state.formError };
    }
    case "blur":
      return state.touched[action.name] ? state : { ...state, touched: { ...state.touched, [action.name]: true } };
    case "attempt":
      return { ...state, attempted: true, errors: validateAll(state.values, validate) };
    case "submitStart":
      return { ...state, attempted: true, status: "submitting", formError: null };
    case "submitFailed":
      return { ...state, status: "failed", formError: action.formError, serverErrors: { ...action.fieldErrors } as FieldErrors<V> };
    case "submitDone":
      return { ...state, status: "done", formError: null, serverErrors: {} };
    case "reset":
      return initialFormState(action.values, validate);
  }
}

/** The error a field shows now: the server's, else its validator's once it was left or a submit was tried. */
export function shownError<V extends FormValues>(state: FormState<V>, name: keyof V): string | undefined {
  const server = state.serverErrors[name];
  if (server) return server;
  if (!state.touched[name] && !state.attempted) return undefined;
  return state.errors[name] ?? undefined;
}

/** The field after `name` in `order` that can take focus, or null when `name` is the last (return submits). */
export function nextField<K>(order: readonly K[], name: K, focusable: (k: K) => boolean = () => true): K | null {
  const i = order.indexOf(name);
  for (let j = i + 1; j < order.length; j++) if (focusable(order[j]!)) return order[j]!;
  return null;
}

/** The first field in `order` with an error (and that can take focus), to move to after a refused submit. */
export function firstBadField<V extends FormValues>(order: readonly (keyof V)[], errors: FieldErrors<V>, focusable: (k: keyof V) => boolean = () => true): keyof V | null {
  return order.find((k) => errors[k] && focusable(k)) ?? null;
}
