import { press, render, snapshotLooks } from "../testing/render";
import { createPersistedStore } from "../storage";
import { DisplaySwitch, nextDisplay, type DisplayMode } from "./index";

const noop = () => {};

test("each mode's icon", () =>
  snapshotLooks(() => (
    <>
      {(["spacious", "dense", "list", "cards"] as const).map((m) => (
        <DisplaySwitch key={m} value={m} modes={["spacious", "dense", "list", "cards"]} onChange={noop} testID={`d-${m}`} />
      ))}
    </>
  )));

test("a tap moves to the next mode and says both", () => {
  const seen: DisplayMode[] = [];
  const r = render(<DisplaySwitch value="list" modes={["spacious", "dense", "list"]} onChange={(m) => seen.push(m)} testID="d" />);
  const b = r.byTestId("d");
  expect(b.props.accessibilityLabel).toBe("Display: List. Show as Spacious");
  press(b);
  expect(seen).toEqual(["spacious"]);
  expect(nextDisplay(["cards", "list"], "cards")).toBe("list");
});

test("a persisted store loads leniently, changes and saves", async () => {
  let saved: string | null = '"dense"';
  const parse = (raw: string): DisplayMode => {
    try {
      const v: unknown = JSON.parse(raw);
      return v === "dense" || v === "list" ? v : "spacious";
    } catch {
      return "spacious";
    }
  };
  const store = createPersistedStore<DisplayMode>({ key: "k", initial: "spacious", parse, storage: { load: async () => saved, save: async (v) => void (saved = v) } });
  const seen: DisplayMode[] = [];
  store.subscribe(() => seen.push(store.get()));
  await store.load();
  expect(store.get()).toBe("dense");
  store.set((m) => nextDisplay(["spacious", "dense", "list"], m));
  expect(saved).toBe('"list"');
  expect(seen).toEqual(["dense", "list"]);
  saved = "not json";
  const broken = createPersistedStore<DisplayMode>({ key: "k", initial: "spacious", parse, storage: { load: async () => saved, save: async () => {} } });
  await broken.load();
  expect(broken.get()).toBe("spacious");
});
