/**
 * Molecules: atoms put together into one thing on a page.
 *
 *   SectionLabel label count?                    small muted label over a hairline
 *   Card        title status? subtitle? footer? action? children   one raised block per thing
 *   SegmentBar  segments=("done"|"current"|"todo")[] accessibilityLabel
 *   TileStrip   columns?=3|4 children=<Tile>     square tiles in a row
 *   Tile        lines variant?="text"|"media"|"on"|"dim" image? onPress? selected?
 *   Block       picture? text meta? small?       are.na block: a picture, else a text tile
 *   PictureBlock / TextTile / BlockGauge / BlockCaption   its parts
 *   BlockGrid   density?="spacious"|"dense" columns? gap? rowGap?   blocks in rows
 *   BlockStrip  items=[{key,label,picture?}] dim? label?   up to four small blocks
 *   Rows / ListRow  title meta? side? sideInk? muted? current? onPress children?   filled rows (tap style 1)
 *   KeyValues   rows=[[label, value]]            a table of fixed values
 *   Stacked     title meta                       a fixed two-line entry
 *   Note        children                         a quiet line (empty list, note under a table)
 *   TextTabs    tabs=[{id,label,count?}] current onChange   text tabs that switch a page (tap style 2)
 *   Combobox    options=[{value,label,detail?,keywords?}] selected onChange label single? limit?
 *               a filterable choice from a long list: chosen pills, filter field, option rows
 *
 * The display switch (List / Spacious / Dense) is `@platform/ui/display` (needs react-native-svg).
 */
export { Card, SectionLabel, SegmentBar, Tile, TileStrip, type Segment, type TileVariant } from "./blocks";
export { Block, BlockCaption, BlockGauge, BlockGrid, BlockStrip, PictureBlock, TextTile, type GridDensity, type StripItem } from "./blockGrid";
export { KeyValues, ListRow, Note, Rows, Stacked } from "./rows";
export { TextTabs, type TextTab } from "./textTabs";
export { Combobox, type ComboboxProps } from "./combobox";
export { fold, matchOptions, visibleOptions, type ComboboxOption } from "./comboboxModel";
