import { act, useEffect } from "react";
import { createRoot, type Root } from "test-renderer";
import { createChangeBus, useLoad, usePoll, type Loaded } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => act(async () => void (await Promise.resolve()));

describe("createChangeBus", () => {
  it("delivers to subscribers until they leave", () => {
    const bus = createChangeBus<string>();
    const seen: string[] = [];
    const off = bus.on((c) => seen.push(c));
    bus.emit("items");
    off();
    bus.emit("plan");
    expect(seen).toEqual(["items"]);
  });
});

describe("useLoad", () => {
  function mount(load: () => Promise<number>, key: string, bus: ReturnType<typeof createChangeBus<void>>) {
    const out: { current?: Loaded<number> } = {};
    function Probe({ k }: { k: string }) {
      const r = useLoad(load, k, bus.on);
      useEffect(() => {
        out.current = r;
      });
      return null;
    }
    let root!: Root;
    act(() => {
      root = createRoot();
      root.render(<Probe k={key} />);
    });
    return { out, root, rerender: (k: string) => act(() => root.render(<Probe k={k} />)) };
  }

  it("loads, reloads on a notice and a new key, keeps data on errors", async () => {
    let n = 0;
    let fail = false;
    const load = jest.fn(async () => {
      if (fail) throw new Error("offline");
      return ++n;
    });
    const bus = createChangeBus<void>();
    const { out, rerender, root } = mount(load, "a", bus);
    await flush();
    expect(out.current?.data).toBe(1);
    act(() => bus.emit());
    await flush();
    expect(out.current?.data).toBe(2);
    rerender("b");
    await flush();
    expect(out.current?.data).toBe(3);
    fail = true;
    act(() => out.current!.reload());
    await flush();
    expect(out.current).toMatchObject({ data: 3, error: "offline" });
    act(() => root.unmount());
    act(() => bus.emit());
    expect(load).toHaveBeenCalledTimes(4);
  });
});

describe("usePoll", () => {
  it("polls only while active", () => {
    jest.useFakeTimers();
    try {
      const reload = jest.fn();
      function Probe({ active }: { active: boolean }) {
        usePoll(active, reload, 1000);
        return null;
      }
      let root!: Root;
      act(() => {
        root = createRoot();
        root.render(<Probe active />);
      });
      act(() => void jest.advanceTimersByTime(3000));
      expect(reload).toHaveBeenCalledTimes(3);
      act(() => root.render(<Probe active={false} />));
      act(() => void jest.advanceTimersByTime(3000));
      expect(reload).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
});
