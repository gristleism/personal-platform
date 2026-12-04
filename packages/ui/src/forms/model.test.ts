import { firstBadField, formReducer, initialFormState, nextField, shownError, type FormAction, type FormState, type Validators } from "./model";

type V = { name: string; minutes: string };
const validate: Validators<V> = {
  name: (v) => (v.trim() ? null : "Give it a name"),
  minutes: (v) => (/^\d+$/.test(v) && +v >= 5 && +v <= 30 ? null : "5 to 30 minutes"),
};
const start = () => initialFormState<V>({ name: "", minutes: "15" }, validate);
const step = (s: FormState<V>, ...actions: FormAction<V>[]) => actions.reduce((acc, a) => formReducer(acc, a, validate), s);

test("errors are computed at once but shown only after a blur or a submit attempt", () => {
  const s = start();
  expect(s.errors).toEqual({ name: "Give it a name" });
  expect(shownError(s, "name")).toBeUndefined();
  const typing = step(s, { type: "change", name: "minutes", value: "3" });
  expect(shownError(typing, "minutes")).toBeUndefined();
  const left = step(typing, { type: "blur", name: "minutes" });
  expect(shownError(left, "minutes")).toBe("5 to 30 minutes");
  expect(shownError(left, "name")).toBeUndefined();
  const tried = step(left, { type: "attempt" });
  expect(shownError(tried, "name")).toBe("Give it a name");
});

test("a fixed field clears its error as you type", () => {
  const s = step(start(), { type: "blur", name: "name" });
  expect(shownError(s, "name")).toBe("Give it a name");
  expect(shownError(step(s, { type: "change", name: "name", value: "Ikebana" }), "name")).toBeUndefined();
});

test("validators see every value", () => {
  type P = { a: string; b: string };
  const s = initialFormState<P>({ a: "x", b: "y" }, { b: (v, all) => (v === all.a ? null : "Must match") });
  expect(s.errors).toEqual({ b: "Must match" });
});

test("submit lifecycle: busy, failed with a message and server field errors, fixed on change", () => {
  let s = step(start(), { type: "change", name: "name", value: "Japan" }, { type: "submitStart" });
  expect(s.status).toBe("submitting");
  expect(s.attempted).toBe(true);
  s = step(s, { type: "submitFailed", formError: "Pick a narrower topic", fieldErrors: { name: "Too broad" } });
  expect(s.status).toBe("failed");
  expect(s.formError).toBe("Pick a narrower topic");
  expect(shownError(s, "name")).toBe("Too broad");
  s = step(s, { type: "change", name: "name", value: "Japanese tea" });
  expect(shownError(s, "name")).toBeUndefined();
  expect(s.formError).toBeNull();
  expect(s.status).toBe("idle");
  s = step(s, { type: "submitStart" }, { type: "submitDone" });
  expect(s.status).toBe("done");
});

test("reset starts over with new values", () => {
  const s = step(start(), { type: "blur", name: "name" }, { type: "attempt" }, { type: "reset", values: { name: "Tea", minutes: "10" } });
  expect(s).toEqual(initialFormState({ name: "Tea", minutes: "10" }, validate));
});

test("blur of a touched field keeps the same state object", () => {
  const s = step(start(), { type: "blur", name: "name" });
  expect(formReducer(s, { type: "blur", name: "name" }, validate)).toBe(s);
});

test("next field and first bad field follow the order and skip fields without an input", () => {
  const order = ["a", "b", "c"] as const;
  expect(nextField(order, "a")).toBe("b");
  expect(nextField(order, "a", (k) => k !== "b")).toBe("c");
  expect(nextField(order, "c")).toBeNull();
  expect(firstBadField<{ a: string; b: string; c: string }>([...order], { c: "x", b: "y" })).toBe("b");
  expect(firstBadField<{ a: string; b: string; c: string }>([...order], { c: "x", b: "y" }, (k) => k !== "b")).toBe("c");
  expect(firstBadField<{ a: string }>(["a"], {})).toBeNull();
});
