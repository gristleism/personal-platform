import { press, render, snapshotLooks } from "../testing/render";
import { PlayerDock, Transport } from "./player";

const noop = () => {};

test("transport: full and compact, finished, error", () =>
  snapshotLooks(() => (
    <>
      <Transport position={252} duration={1500} playing={false} playLabel="Resume" scrubberLabel="Position in Episode" onToggle={noop} onSeek={noop} onSkip={noop} testID="t" />
      <Transport position={1500} duration={1500} playing={false} finished playLabel="Play again" scrubberLabel="Position" compact left={null} right={null} error="Could not play this." onToggle={noop} onSeek={noop} onSkip={noop} testID="c" />
    </>
  )));

test("dock", () => snapshotLooks(() => <PlayerDock title="Episode" subtitle="Show" status="4:12 / 25:00" fraction={0.17} playing playLabel="Pause Episode" onOpen={noop} onToggle={noop} onForward={noop} />));

test("transport buttons skip and toggle; the dock opens", () => {
  const onSkip = jest.fn();
  const onToggle = jest.fn();
  const onOpen = jest.fn();
  const r = render(
    <>
      <Transport position={10} duration={100} playing playLabel="Pause" scrubberLabel="Position" onToggle={onToggle} onSeek={noop} onSkip={onSkip} testID="t" />
      <PlayerDock title="E" status="0:10" fraction={0.1} playing={false} playLabel="Play E" onOpen={onOpen} onToggle={noop} onForward={noop} />
    </>,
  );
  press(r.byTestId("t-back"));
  press(r.byTestId("t-forward"));
  press(r.byTestId("t-play"));
  press(r.byTestId("mini-player-open"));
  expect(onSkip.mock.calls).toEqual([[-15], [30]]);
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(r.byTestId("mini-player-open").props.accessibilityLabel).toBe("E, 0:10. Open the player");
});
