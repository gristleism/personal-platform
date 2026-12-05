import { act, useState, type ComponentType } from "react";
import { Platform, Text } from "react-native";
import { press, render, snapshotLooks } from "../testing/render";
import {
  CalendarMonth,
  ChoiceMenu,
  configureDatePicker,
  DateField,
  DateRow,
  FormRow,
  FormSection,
  menuPlacement,
  moveItem,
  NumberField,
  ReorderableList,
  SegmentedControl,
  SelectRow,
  Stepper,
  Switch,
  SwitchRow,
  TimeRow,
  UnitMenu,
  useForm,
  WeekdayPicker,
  cleanNumber,
  clampNumberText,
  type NativeDatePickerProps,
} from "./index";

// A fixed "today" (Sat 5 Dec 2026, 10:00 local) for the calendar's today mark; timers stay real.
beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 11, 5, 10), doNotFake: ["nextTick", "setImmediate", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask"] }));
afterAll(() => jest.useRealTimers());

const noop = () => {};
const KINDS = [
  { value: "peptide", label: "Peptide" },
  { value: "supplement", label: "Supplement" },
  { value: "medication", label: "Medication" },
  { value: "skincare", label: "Skincare" },
] as const;
const ROUTES = [
  { value: "oral", label: "Oral" },
  { value: "subq", label: "Subcutaneous", hint: "Under the skin" },
  { value: "im", label: "Intramuscular" },
];
const UNITS = [
  { value: "mg", label: "mg" },
  { value: "mcg", label: "mcg" },
  { value: "iu", label: "IU" },
];

type Host = ReturnType<ReturnType<typeof render>["byTestId"]>;
const has = (r: ReturnType<typeof render>, id: string) => r.root.container.queryAll((n) => n.props.testID === id).length > 0;
const textOf = (n: Host): string => {
  const c = n.props.children as unknown;
  return Array.isArray(c) ? c.join("") : String(c);
};

test("sections and rows", () =>
  snapshotLooks(() => (
    <FormSection label="Dose" right="2 of 3" testID="dose">
      <FormRow label="Name" value="Retatrutide" testID="name" />
      <FormRow label="Route" value="Subcutaneous" chevron onPress={noop} testID="route" />
      <FormRow label="Amount">
        <NumberField value="2" onChangeText={noop} unit={<UnitMenu options={UNITS} value="mg" onChange={noop} accessibilityLabel="Amount unit" testID="unit" />} accessibilityLabel="Amount" testID="amount" />
      </FormRow>
      <FormRow label="Powder">
        <NumberField value="10" onChangeText={noop} unit="mg" accessibilityLabel="Powder" testID="powder" />
      </FormRow>
    </FormSection>
  )));

test("a pressable row is one button that says its value", () => {
  const onPress = jest.fn();
  const r = render(<FormRow label="Route" value="Subcutaneous" chevron onPress={onPress} testID="route" />);
  const row = r.byTestId("route");
  expect(row.props.accessibilityRole).toBe("button");
  // Its visible label and value name it (an aria-label would differ from the text on the web).
  expect(row.props.accessibilityLabel).toBeUndefined();
  press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("segmented control, switch, switch row, stepper and weekdays", () =>
  snapshotLooks(() => (
    <>
      <SegmentedControl options={KINDS} value="peptide" onChange={noop} accessibilityLabel="Kind" testID="kind" />
      <Switch value={false} onChange={noop} accessibilityLabel="Ends" testID="sw-off" />
      <Switch value onChange={noop} accessibilityLabel="Ends" testID="sw-on" />
      <SwitchRow label="Ends" value onChange={noop} testID="ends" />
      <FormRow label="Every">
        <Stepper value={7} onChange={noop} min={1} max={30} unit="days" accessibilityLabel="Every" testID="every" />
      </FormRow>
      <WeekdayPicker value={[1, 3, 5]} onChange={noop} testID="days" />
    </>
  )));

test("segmented control: one choice, radio roles", () => {
  function Demo() {
    const [v, setV] = useState<string>("peptide");
    return <SegmentedControl options={KINDS} value={v} onChange={setV} accessibilityLabel="Kind" testID="kind" />;
  }
  const r = render(<Demo />);
  expect(r.byTestId("kind").props.accessibilityRole).toBe("radiogroup");
  expect(r.byTestId("kind-peptide").props.accessibilityState.checked).toBe(true);
  press(r.byTestId("kind-skincare"));
  expect(r.byTestId("kind-skincare").props.accessibilityRole).toBe("radio");
  expect(r.byTestId("kind-skincare").props.accessibilityState.checked).toBe(true);
  expect(r.byTestId("kind-peptide").props.accessibilityState.checked).toBe(false);
});

test("switch and switch row toggle and report checked", () => {
  function Demo() {
    const [a, setA] = useState(false);
    const [b, setB] = useState(false);
    return (
      <>
        <Switch value={a} onChange={setA} accessibilityLabel="Reminders" testID="a" />
        <SwitchRow label="Ends" value={b} onChange={setB} testID="b" />
      </>
    );
  }
  const r = render(<Demo />);
  expect(r.byTestId("a").props.accessibilityRole).toBe("switch");
  expect(r.byTestId("a").props.accessibilityState.checked).toBe(false);
  press(r.byTestId("a"));
  expect(r.byTestId("a").props.accessibilityState.checked).toBe(true);
  press(r.byTestId("b"));
  expect(r.byTestId("b").props.accessibilityState.checked).toBe(true);
  expect(r.byTestId("b").props.accessibilityLabel).toBe("Ends");
  press(r.byTestId("b"));
  expect(r.byTestId("b").props.accessibilityState.checked).toBe(false);
});

test("stepper: buttons and accessibility actions, disabled at the bounds", () => {
  function Demo() {
    const [n, setN] = useState(2);
    return <Stepper value={n} onChange={setN} min={1} max={3} accessibilityLabel="Every" unit="days" testID="every" />;
  }
  const r = render(<Demo />);
  const value = () => textOf(r.byTestId("every-value"));
  expect(r.byTestId("every").props.accessibilityRole).toBe("adjustable");
  expect(r.byTestId("every").props.accessibilityValue).toMatchObject({ min: 1, max: 3, now: 2, text: "2 days" });
  press(r.byTestId("every-increment"));
  expect(value()).toBe("3");
  expect(r.byTestId("every-increment").props.accessibilityState.disabled).toBe(true);
  act(() => (r.byTestId("every").props.onAccessibilityAction as (e: unknown) => void)({ nativeEvent: { actionName: "increment" } }));
  expect(value()).toBe("3");
  act(() => (r.byTestId("every").props.onAccessibilityAction as (e: unknown) => void)({ nativeEvent: { actionName: "decrement" } }));
  press(r.byTestId("every-decrement"));
  expect(value()).toBe("1");
  expect(r.byTestId("every-decrement").props.accessibilityState.disabled).toBe(true);
  expect(r.byTestId("every-increment").props.accessibilityState.disabled).toBe(false);
});

test("weekday picker toggles days, sorted, Monday first by default", () => {
  function Demo() {
    const [days, setDays] = useState<number[]>([3]);
    return (
      <>
        <WeekdayPicker value={days} onChange={setDays} testID="days" />
        <Text testID="out">{days.join(",")}</Text>
      </>
    );
  }
  const r = render(<Demo />);
  const order = r.root.container.queryAll((n) => /^days-\d$/.test(String(n.props.testID)) && n.props.accessibilityRole === "checkbox").map((n) => n.props.testID);
  expect(order).toEqual(["days-1", "days-2", "days-3", "days-4", "days-5", "days-6", "days-0"]);
  press(r.byTestId("days-0"));
  press(r.byTestId("days-1"));
  expect(textOf(r.byTestId("out"))).toBe("0,1,3");
  press(r.byTestId("days-3"));
  expect(textOf(r.byTestId("out"))).toBe("0,1");
  expect(r.byTestId("days-1").props.accessibilityState.checked).toBe(true);
  expect(r.byTestId("days-1").props.accessibilityLabel).toBe("Monday");
});

test("number field keeps a number's characters and clamps on blur", () => {
  expect(cleanNumber("1,5 mg")).toBe("1.5");
  expect(cleanNumber("1.2.3")).toBe("1.23");
  expect(cleanNumber("12.5", { decimal: false })).toBe("125");
  expect(cleanNumber("-3", { negative: true })).toBe("-3");
  expect(cleanNumber("-3")).toBe("3");
  expect(clampNumberText("50", 0, 10)).toBe("10");
  expect(clampNumberText("", 1, 10)).toBe("");
  const seen: string[] = [];
  function Demo() {
    const [v, setV] = useState("");
    return (
      <NumberField
        value={v}
        onChangeText={(t) => {
          seen.push(t);
          setV(t);
        }}
        max={10}
        accessibilityLabel="Amount"
        unit="mg"
        testID="amount"
      />
    );
  }
  const r = render(<Demo />);
  act(() => (r.byTestId("amount").props.onChangeText as (t: string) => void)("25,5x"));
  expect(r.byTestId("amount").props.value).toBe("25.5");
  expect(r.byTestId("amount").props.accessibilityLabel).toBe("Amount, mg");
  act(() => (r.byTestId("amount").props.onBlur as () => void)());
  expect(r.byTestId("amount").props.value).toBe("10");
  expect(seen).toEqual(["25.5", "10"]);
});

test("select row: open, choose, dismiss", () => {
  const changes: string[] = [];
  function Demo() {
    const [v, setV] = useState<string>("subq");
    return (
      <SelectRow
        label="Route"
        options={ROUTES}
        value={v}
        onChange={(n) => {
          changes.push(n);
          setV(n);
        }}
        testID="route"
      />
    );
  }
  const r = render(<Demo />);
  expect(textOf(r.byTestId("route-value"))).toBe("Subcutaneous");
  expect(has(r, "route-menu")).toBe(false);
  press(r.byTestId("route"));
  expect(has(r, "route-menu")).toBe(true);
  expect(r.byTestId("route").props.accessibilityState.expanded).toBe(true);
  expect(r.byTestId("route-menu-option-subq").props.accessibilityState.selected).toBe(true);
  expect(r.byTestId("route-menu-option-subq").props.accessibilityLabel).toBeUndefined();
  expect(r.json()).toMatchSnapshot("open");
  // The current choice closes without a change.
  press(r.byTestId("route-menu-option-subq"));
  expect(has(r, "route-menu")).toBe(false);
  expect(changes).toEqual([]);
  press(r.byTestId("route"));
  press(r.byTestId("route-menu-option-oral"));
  expect(changes).toEqual(["oral"]);
  expect(has(r, "route-menu")).toBe(false);
  expect(textOf(r.byTestId("route-value"))).toBe("Oral");
  press(r.byTestId("route"));
  press(r.byTestId("route-menu-backdrop"));
  expect(has(r, "route-menu")).toBe(false);
  expect(changes).toEqual(["oral"]);
});

test("unit menu: the trigger says the unit and opens the same menu", () => {
  function Demo() {
    const [u, setU] = useState("mg");
    return <UnitMenu options={UNITS} value={u} onChange={setU} accessibilityLabel="Amount unit" testID="unit" />;
  }
  const r = render(<Demo />);
  expect(r.byTestId("unit").props.accessibilityLabel).toBe("Amount unit, mg");
  press(r.byTestId("unit"));
  press(r.byTestId("unit-menu-option-iu"));
  expect(r.byTestId("unit").props.accessibilityLabel).toBe("Amount unit, IU");
  expect(has(r, "unit-menu")).toBe(false);
});

test("menu placement: under the row, right-aligned; above when there is no room", () => {
  const win = { width: 390, height: 844 };
  expect(menuPlacement({ x: 20, y: 100, width: 350, height: 48 }, win, 20, 200)).toEqual({ top: 148, left: 90, width: 280, maxHeight: 676 });
  const up = menuPlacement({ x: 20, y: 700, width: 350, height: 48 }, win, 20, 300);
  expect(up.top).toBe(400);
  expect(menuPlacement(null, win, 20, 0).left).toBe(55);
});

test("choice menu with hints", () =>
  snapshotLooks(() => <ChoiceMenu open anchor={null} options={ROUTES} value="subq" onChoose={noop} onClose={noop} accessibilityLabel="Route" testID="menu" />));

test("date and time rows, closed and open (the library's calendar and steppers)", () =>
  snapshotLooks(() => (
    <>
      <DateRow label="Starts" value="2026-12-05" onChange={noop} testID="starts" />
      <DateRow label="Mixed on" value="2026-12-03" onChange={noop} defaultOpen minimumDate="2026-12-02" testID="mixed" />
      <TimeRow label="Morning" value="07:30" onChange={noop} defaultOpen testID="morning" />
    </>
  )));

test("date row opens the calendar; picking a day changes the value", () => {
  function Demo() {
    const [d, setD] = useState<string | null>(null);
    return <DateRow label="Starts" value={d} onChange={setD} placeholder="Not set" maximumDate="2027-01-10" testID="starts" />;
  }
  const r = render(<Demo />);
  expect(textOf(r.byTestId("starts-value"))).toBe("Not set");
  expect(has(r, "starts-picker-calendar")).toBe(false);
  press(r.byTestId("starts"));
  expect(r.byTestId("starts").props.accessibilityState.expanded).toBe(true);
  expect(textOf(r.byTestId("starts-picker-calendar-title"))).toBe("December 2026");
  press(r.byTestId("starts-picker-calendar-next"));
  expect(textOf(r.byTestId("starts-picker-calendar-title"))).toBe("January 2027");
  expect(r.byTestId("starts-picker-calendar-next").props.accessibilityState.disabled).toBe(true);
  expect(r.byTestId("starts-picker-calendar-day-2027-01-11").props.accessibilityState.disabled).toBe(true);
  press(r.byTestId("starts-picker-calendar-day-2027-01-04"));
  expect(textOf(r.byTestId("starts-value"))).toBe("Mon 4 Jan 2027");
  expect(r.byTestId("starts").props.accessibilityLabel).toBeUndefined();
  press(r.byTestId("starts"));
  expect(has(r, "starts-picker-calendar")).toBe(false);
});

test("calendar starts on the given weekday", () => {
  const r = render(<CalendarMonth value="2026-12-05" onChange={noop} firstDay={0} testID="cal" />);
  expect(r.byTestId("cal-day-2026-12-05").props.accessibilityState.selected).toBe(true);
  expect(r.byTestId("cal-day-2026-12-05").props.accessibilityLabel).toBe("Sat 5 Dec 2026");
});

test("time row steppers and a datetime row keep their halves", () => {
  function Demo() {
    const [t, setT] = useState("07:30");
    const [at, setAt] = useState<string | null>(null);
    return (
      <>
        <TimeRow label="Morning" value={t} onChange={setT} defaultOpen testID="morning" />
        <DateRow label="Mixed" mode="datetime" value={at} onChange={setAt} defaultOpen testID="mixed" />
        <Text testID="at">{at ?? ""}</Text>
      </>
    );
  }
  const r = render(<Demo />);
  press(r.byTestId("morning-picker-time-hour-increment"));
  press(r.byTestId("morning-picker-time-minute-increment"));
  expect(textOf(r.byTestId("morning-value"))).toBe("8:35 AM");
  press(r.byTestId("mixed-picker-calendar-day-2026-12-07"));
  expect(textOf(r.byTestId("mixed-value"))).toBe("Mon 7 Dec 2026, 9:00 AM");
  press(r.byTestId("mixed-picker-time-hour-decrement"));
  expect(textOf(r.byTestId("mixed-value"))).toBe("Mon 7 Dec 2026, 8:00 AM");
  expect(new Date(textOf(r.byTestId("at"))).getHours()).toBe(8);
});

test("on iOS a configured native picker is used, inline for dates", () => {
  const seen: NativeDatePickerProps[] = [];
  const Fake: ComponentType<NativeDatePickerProps> = (p) => {
    seen.push(p);
    return <Text testID={p.testID}>native</Text>;
  };
  configureDatePicker({ picker: Fake });
  try {
    const onChange = jest.fn();
    render(<DateField mode="date" value="2026-12-05" onChange={onChange} accessibilityLabel="Starts" testID="f" />);
    const p = seen.at(-1)!;
    expect(p.display).toBe("inline");
    expect(p.value.getDate()).toBe(5);
    act(() => p.onChange({ type: "set" }, new Date(2026, 11, 24, 15)));
    expect(onChange).toHaveBeenCalledWith("2026-12-24");
    act(() => p.onChange({ type: "dismissed" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const t = jest.fn();
    render(<DateField mode="time" value="07:30" onChange={t} accessibilityLabel="Morning" />);
    expect(seen.at(-1)!.display).toBe("spinner");
    act(() => seen.at(-1)!.onChange({ type: "set" }, new Date(2026, 11, 5, 6, 45)));
    expect(t).toHaveBeenCalledWith("06:45");
  } finally {
    configureDatePicker({ picker: null });
  }
});

test("on web the row holds the browser's input", () => {
  const replaced = jest.replaceProperty(Platform, "OS", "web");
  try {
    const onChange = jest.fn();
    const r = render(<DateRow label="Starts" value="2026-12-05" onChange={onChange} minimumDate="2026-12-01" testID="starts" />);
    const input = r.root.container.queryAll((n) => n.type === "input")[0]!;
    expect(input.props.type).toBe("date");
    expect(input.props.value).toBe("2026-12-05");
    expect(input.props.min).toBe("2026-12-01");
    expect(input.props["aria-label"]).toBe("Starts");
    expect(input.props["data-testid"]).toBe("starts-picker");
    act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: "2026-12-09" } }));
    expect(onChange).toHaveBeenCalledWith("2026-12-09");
    act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: "" } }));
    expect(onChange).toHaveBeenCalledTimes(1);
    r.unmount();
    const t = jest.fn();
    const r2 = render(<TimeRow label="Morning" value="07:30" onChange={t} testID="morning" />);
    const time = r2.root.container.queryAll((n) => n.type === "input")[0]!;
    expect(time.props.type).toBe("time");
    act(() => (time.props.onChange as (e: unknown) => void)({ target: { value: "06:15" } }));
    expect(t).toHaveBeenCalledWith("06:15");
  } finally {
    replaced.restore();
  }
});

test("reorderable list", () =>
  snapshotLooks(() => <ReorderableList items={["Abdomen", "Thigh", "Arm"]} keyOf={(s) => s} render={(s) => <Text>{s}</Text>} onChange={noop} testID="sites" />));

test("reorderable list: move up / down, actions, remove", () => {
  expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  expect(moveItem(["a", "b", "c"], 2, -5)).toEqual(["c", "a", "b"]);
  function Demo() {
    const [items, setItems] = useState(["Abdomen", "Thigh", "Arm"]);
    return (
      <>
        <ReorderableList items={items} keyOf={(s) => s} render={(s) => <Text>{s}</Text>} onChange={setItems} testID="sites" />
        <Text testID="out">{items.join(",")}</Text>
      </>
    );
  }
  const r = render(<Demo />);
  const out = () => textOf(r.byTestId("out"));
  expect(r.byTestId("sites-Abdomen-up").props.accessibilityState.disabled).toBe(true);
  expect(r.byTestId("sites-Arm-down").props.accessibilityState.disabled).toBe(true);
  press(r.byTestId("sites-Arm-up"));
  expect(out()).toBe("Abdomen,Arm,Thigh");
  press(r.byTestId("sites-Abdomen-down"));
  expect(out()).toBe("Arm,Abdomen,Thigh");
  const row = r.byTestId("sites-Thigh");
  expect((row.props.accessibilityActions as { name: string }[]).map((a) => a.name)).toEqual(["moveUp", "remove"]);
  act(() => (row.props.onAccessibilityAction as (e: unknown) => void)({ nativeEvent: { actionName: "moveUp" } }));
  expect(out()).toBe("Arm,Thigh,Abdomen");
  expect(r.byTestId("sites-Arm-remove").props.accessibilityLabel).toBe("Remove, Arm");
  press(r.byTestId("sites-Arm-remove"));
  expect(out()).toBe("Thigh,Abdomen");
});

test("inputs bind to a form with values[name] and set", () => {
  const box: { values?: unknown } = {};
  function Demo() {
    const form = useForm({ initial: { kind: "peptide", route: "oral", every: 7, ends: false, days: [1] as number[], starts: "2026-12-05" }, submit: noop });
    box.values = form.values;
    return (
      <>
        <SegmentedControl options={KINDS} value={form.values.kind} onChange={(v) => form.set("kind", v)} accessibilityLabel="Kind" testID="kind" />
        <SelectRow label="Route" options={ROUTES} value={form.values.route} onChange={(v) => form.set("route", v)} testID="route" />
        <Stepper value={form.values.every} onChange={(v) => form.set("every", v)} min={1} max={30} accessibilityLabel="Every" testID="every" />
        <SwitchRow label="Ends" value={form.values.ends} onChange={(v) => form.set("ends", v)} testID="ends" />
        <WeekdayPicker value={form.values.days} onChange={(v) => form.set("days", v)} testID="days" />
      </>
    );
  }
  const r = render(<Demo />);
  press(r.byTestId("kind-medication"));
  press(r.byTestId("route"));
  press(r.byTestId("route-menu-option-im"));
  press(r.byTestId("every-increment"));
  press(r.byTestId("ends"));
  press(r.byTestId("days-5"));
  expect(box.values).toEqual({ kind: "medication", route: "im", every: 8, ends: true, days: [1, 5], starts: "2026-12-05" });
});
