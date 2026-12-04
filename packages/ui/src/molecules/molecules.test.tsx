import { View } from "react-native";
import { render, snapshotLooks } from "../testing/render";
import { Block, BlockCaption, BlockGauge, BlockGrid, BlockStrip, Card, KeyValues, ListRow, Note, Rows, SectionLabel, SegmentBar, Stacked, TextTabs, Tile, TileStrip } from "./index";

const noop = () => {};

test("section label, card, segment bar and tiles", () =>
  snapshotLooks(() => (
    <>
      <SectionLabel label="Peptides" count={3} />
      <Card title="Ikebana" status="Day 4" subtitle="Foundations" footer="12 min left" action={{ label: "Open", onPress: noop }}>
        <SegmentBar segments={["done", "current", "todo"]} accessibilityLabel="Day 2 of 3" />
        <TileStrip columns={4}>
          <Tile lines={["Text"]} />
          <Tile lines={["Media"]} variant="media" />
          <Tile lines={["On"]} variant="on" onPress={noop} />
        </TileStrip>
      </Card>
    </>
  )));

test("blocks, grids and strips", () =>
  snapshotLooks(() => (
    <>
      <BlockGrid density="spacious">
        <Block text="A text tile" meta="Reading" />
        <Block text="With a picture" picture={<View testID="pic" />} />
        <BlockGauge fraction={0.4} />
      </BlockGrid>
      <BlockGrid density="dense">
        <Block text="Small" small />
      </BlockGrid>
      <BlockCaption title="Title" lines={["one", "", "two"]} />
      <BlockStrip items={[{ key: "a", label: "Tokonoma" }, { key: "b", label: "Shoin", picture: <View /> }]} dim />
    </>
  )));

test("rows, table, note and text tabs", () =>
  snapshotLooks(() => (
    <>
      <Rows>
        <ListRow title="Ikebana" meta={["Day 2", "16 minutes"]} side="Current" current onPress={noop} />
        <ListRow title="Fermentation" meta={["Paused"]} side="Open" muted onPress={noop} />
      </Rows>
      <KeyValues rows={[["Reviews", "12"], ["Recall", "84%"]]} />
      <Stacked title="Account" meta="Signed in" />
      <Note>Nothing here yet.</Note>
      <TextTabs tabs={[{ id: "p", label: "Podcasts", count: 3 }, { id: "v", label: "Videos" }]} current="p" onChange={noop} testID="tabs" />
    </>
  )));

test("a grid fills its last row with empty cells and an empty strip draws nothing", () => {
  const r = render(
    <BlockGrid density="dense" testID="g">
      <Block text="a" />
      <Block text="b" />
    </BlockGrid>,
  );
  const rows = r.byTestId("g").children as { children: unknown[] }[];
  expect(rows).toHaveLength(1);
  expect(rows[0]!.children).toHaveLength(3);
  expect(render(<BlockStrip items={[]} testID="s" />).json()?.children ?? []).toHaveLength(0);
});
