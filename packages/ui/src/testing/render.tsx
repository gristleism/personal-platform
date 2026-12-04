import { act, type ReactElement } from "react";
import { createRoot, type JsonElement, type Root, type TestInstance } from "test-renderer";
import { SurfaceProvider, ThemeProvider, type Scheme, type Surface } from "../theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The three looks every component is snapshotted in: paper light, paper dark, and the inverted surface. */
export const LOOKS: readonly { name: string; scheme: Scheme; surface: Surface }[] = [
  { name: "light", scheme: "light", surface: "paper" },
  { name: "dark", scheme: "dark", surface: "paper" },
  { name: "turn (light)", scheme: "light", surface: "turn" },
];

/** Renders `el` inside a theme (scheme forced) and surface. */
export function render(el: ReactElement, look: { scheme: Scheme; surface: Surface } = LOOKS[0]!) {
  let root!: Root;
  act(() => {
    root = createRoot();
    root.render(
      <ThemeProvider scheme={look.scheme}>
        <SurfaceProvider kind={look.surface}>{el}</SurfaceProvider>
      </ThemeProvider>,
    );
  });
  const all = (): TestInstance[] => root.container.queryAll(() => true);
  return {
    root,
    json: (): JsonElement | null => root.container.toJSON(),
    byTestId: (id: string) => {
      const hit = all().find((n) => n.props.testID === id);
      if (!hit) throw new Error(`no element with testID ${id}`);
      return hit;
    },
    unmount: () => act(() => root.unmount()),
  };
}

/** Snapshots `el` in each look (one snapshot per look, named after it). */
export function snapshotLooks(el: () => ReactElement) {
  for (const look of LOOKS) {
    const r = render(el(), look);
    expect(r.json()).toMatchSnapshot(look.name);
    r.unmount();
  }
}

/** Presses a host element: Pressability puts `onClick` (which calls onPress) on the host view. */
export const press = (n: TestInstance) =>
  act(() => {
    const fn = (n.props.onPress ?? n.props.onClick) as ((e: unknown) => void) | undefined;
    if (!fn) throw new Error("not pressable");
    fn({ nativeEvent: {}, persist() {} });
  });
