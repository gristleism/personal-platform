/**
 * Molecules: atoms put together into one thing on a page.
 *
 *   SectionLabel label count?                    small muted label over a hairline
 *   Card        title status? subtitle? footer? action? children   one raised block per thing
 *   SegmentBar  segments=("done"|"current"|"todo")[] accessibilityLabel
 *   TileStrip   columns?=3|4 children=<Tile>     square tiles in a row
 *   Tile        lines variant?="text"|"media"|"on"|"dim" image? onPress? selected?
 */
export { Card, SectionLabel, SegmentBar, Tile, TileStrip, type Segment, type TileVariant } from "./blocks";
