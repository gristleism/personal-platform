import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { RootErrorBoundary } from "./RootError";
import * as errors from "./errors";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("shows the message, reports the error once and retries", () => {
  const report = jest.spyOn(errors, "reportError").mockImplementation(() => undefined);
  const retry = jest.fn();
  const error = new Error("boom");
  let root!: Root;
  act(() => {
    root = createRoot();
    root.render(<RootErrorBoundary error={error} retry={retry} message="Something went wrong. Saved." />);
  });
  const all = root.container.queryAll(() => true);
  const text = JSON.stringify(root.container.toJSON());
  expect(text).toContain("Something went wrong. Saved.");
  expect(all.some((n) => n.props.testID === "root-error")).toBe(true);
  const button = all.find((n) => n.props.testID === "root-error-retry")!;
  act(() => (button.props.onPress ?? button.props.onClick)({ nativeEvent: {}, persist() {} }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith(error, "root");
  expect(report).toHaveBeenCalledTimes(1);
  report.mockRestore();
});
