import { snapshotLooks } from "../testing/render";
import { Card, SectionLabel, SegmentBar, Tile, TileStrip } from "./index";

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
