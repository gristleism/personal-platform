import { act, useState } from "react";
import { press, render, snapshotLooks } from "../testing/render";
import { Combobox, matchOptions, visibleOptions, type ComboboxOption } from "./index";

const SERVICES: ComboboxOption[] = [
  { value: "netflix", label: "Netflix" },
  { value: "max", label: "Max", keywords: ["HBO"] },
  { value: "prime", label: "Amazon Prime Video" },
  { value: "criterion", label: "Criterion Channel" },
  { value: "mubi", label: "MUBI" },
  { value: "amelie", label: "Amélie TV", detail: "Free with ads" },
  { value: "tubi", label: "Tubi TV", detail: "Free with ads" },
  { value: "paramount", label: "Paramount+" },
  { value: "peacock", label: "Peacock" },
  { value: "kanopy", label: "Kanopy" },
];
const labels = (os: ComboboxOption[]) => os.map((o) => o.label);

test("matching: label start, then word or keyword start, then anywhere; accents and case ignored", () => {
  expect(labels(matchOptions(SERVICES, "tv"))).toEqual(["Amélie TV", "Tubi TV"]);
  expect(labels(matchOptions(SERVICES, "am"))).toEqual(["Amazon Prime Video", "Amélie TV", "Paramount+"]);
  expect(labels(matchOptions(SERVICES, "hbo"))).toEqual(["Max"]);
  expect(labels(matchOptions(SERVICES, "prime vid"))).toEqual(["Amazon Prime Video"]);
  expect(labels(matchOptions(SERVICES, "ubi"))).toEqual(["MUBI", "Tubi TV"]);
  expect(labels(matchOptions(SERVICES, "p"))).toEqual(["Paramount+", "Peacock", "Amazon Prime Video"]);
  expect(matchOptions(SERVICES, "  ")).toHaveLength(SERVICES.length);
  expect(matchOptions(SERVICES, "zzz")).toEqual([]);
});

test("visible rows: chosen first, then up to the limit, the rest counted; a query shows every match", () => {
  const v = visibleOptions(SERVICES, ["kanopy"], "", 3, false);
  expect(labels(v.rows)).toEqual(["Kanopy", "Netflix", "Max"]);
  expect(v.hidden).toBe(7);
  expect(visibleOptions(SERVICES, [], "", 3, true).hidden).toBe(0);
  expect(labels(visibleOptions(SERVICES, [], "tv", 1, false).rows)).toEqual(["Amélie TV", "Tubi TV"]);
});

test("looks: chosen pills, field, rows with a chosen one, show all", () =>
  snapshotLooks(() => <Combobox options={SERVICES} selected={["max", "criterion"]} onChange={() => {}} label="Filter services" limit={4} testID="c" />));

function Harness({ single, onChange }: { single?: boolean; onChange: (v: string[]) => void }) {
  const [sel, setSel] = useState<string[]>([]);
  return (
    <Combobox
      options={SERVICES}
      selected={sel}
      onChange={(v) => (setSel(v), onChange(v))}
      label="Filter services"
      single={single}
      limit={3}
      testID="c"
    />
  );
}

test("choosing, removing, filtering and showing all", () => {
  const seen: string[][] = [];
  const r = render(<Harness onChange={(v) => seen.push(v)} />);
  press(r.byTestId("c-option-netflix"));
  press(r.byTestId("c-option-max"));
  expect(seen.at(-1)).toEqual(["netflix", "max"]);
  const max = r.byTestId("c-option-max").props;
  expect(max["aria-checked"] ?? max.accessibilityState?.checked).toBe(true);
  press(r.byTestId("c-chosen-netflix"));
  expect(seen.at(-1)).toEqual(["max"]);
  act(() => r.byTestId("c-input").props.onChangeText("tubi"));
  press(r.byTestId("c-option-tubi"));
  expect(seen.at(-1)).toEqual(["max", "tubi"]);
  act(() => r.byTestId("c-input").props.onChangeText("zzz"));
  expect(r.byTestId("c-none")).toBeTruthy();
  act(() => r.byTestId("c-input").props.onChangeText(""));
  press(r.byTestId("c-more"));
  expect(r.byTestId("c-option-kanopy")).toBeTruthy();
});

test("single: a choice replaces the last one", () => {
  const seen: string[][] = [];
  const r = render(<Harness single onChange={(v) => seen.push(v)} />);
  press(r.byTestId("c-option-netflix"));
  press(r.byTestId("c-option-max"));
  expect(seen).toEqual([["netflix"], ["max"]]);
  const max = r.byTestId("c-option-max").props;
  expect(max.role ?? max.accessibilityRole).toBe("radio");
});
