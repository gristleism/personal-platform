import { Text } from "react-native";
import { snapshotLooks } from "../testing/render";
import { TextTabBar, TopBar } from "./index";

const noop = () => {};

test("top bar and tab bar", () =>
  snapshotLooks(() => (
    <>
      <TopBar title="Today" onBack={noop} right={<Text>R</Text>} testID="bar" />
      <TextTabBar tabs={[{ key: "a", label: "Today" }, { key: "b", label: "Stack" }]} active="a" onSelect={noop} />
    </>
  )));
