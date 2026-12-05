import { act } from "react";
import { render, snapshotLooks } from "../testing/render";
import { Gauge, ProgressBar, Scrubber } from "./progress";

test("progress line, media track, scrubbers and gauge", () =>
  snapshotLooks(() => (
    <>
      <ProgressBar fraction={0.4} label="Read" testID="line" />
      <ProgressBar fraction={2} media label="Played" />
      <Scrubber fraction={0.25} onSeek={() => {}} label="Position" valueText="1:00 of 4:00" testID="thin" />
      <Scrubber fraction={0.5} media onSeek={() => {}} label="Position" testID="media" />
      <Gauge fraction={0.3} time="4:12 / 25:00" label="Progress" testID="gauge" />
    </>
  )));

test("scrubber: a tap seeks to the fraction under the finger; screen readers step", () => {
  const onSeek = jest.fn();
  const onStep = jest.fn();
  const r = render(<Scrubber fraction={0} onSeek={onSeek} onStep={onStep} label="Position" testID="s" />);
  const area = r.byTestId("s");
  act(() => area.props.onLayout({ nativeEvent: { layout: { width: 200, height: 44, x: 0, y: 0 } } }));
  act(() => area.props.onResponderGrant({ nativeEvent: { locationX: 50 } }));
  act(() => area.props.onResponderRelease({ nativeEvent: { locationX: 150 } }));
  expect(onSeek).toHaveBeenCalledWith(0.75);
  act(() => area.props.onAccessibilityAction({ nativeEvent: { actionName: "decrement" } }));
  expect(onStep).toHaveBeenCalledWith(-1);
});
