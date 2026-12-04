/**
 * Generic primitives. Every colour, size and space comes from the theme
 * (src/theme/tokens.ts via `useUnitTheme()`), so they work on both the paper
 * and the inverted surface, in light and dark.
 *
 *   Body      running text                     <Body muted?>…</Body>
 *   Title     the one headline of a block      <Title>…</Title>
 *   Meta      small quiet text                 <Meta tone?="fg"|"good"|"bad">…</Meta>
 *   Excerpt   quoted words                     <Excerpt locator?="p. 41">…</Excerpt>
 *   Button    label onPress variant?="plain"|"primary"|"outline"|"solid"|"link" pressed? disabled? testID?
 *   IconButton label onPress children (44pt square)
 *   Row       wrapping horizontal group        gap?="none"|"xs"|"sm"|"md"|"lg"|"xl" justify?
 *   Stack     vertical group                   gap? (default "md")
 *   TextField text input                       value onChangeText onSubmit? placeholder? multiline?
 *
 * Blocks (are.na layout, blocks.tsx):
 *   TopBar      title onBack? right?             plain title over a hairline
 *   SectionLabel label count?                    small muted label over a hairline
 *   Card        title status? subtitle? footer? action? children   one raised block per thing
 *   TextAction  label onPress                    underlined 13px action
 *   SegmentBar  segments=("done"|"current"|"todo")[] accessibilityLabel
 *   TileStrip   columns?=3|4 children=<Tile>     square tiles in a row
 *   Tile        lines variant?="text"|"media"|"on"|"dim" image? onPress? selected?
 *   Chip/Chips  label selected? onPress          quick picks
 *   TextTabBar  tabs active onSelect bottomInset?  text tabs with an underline
 */
export { Body, Excerpt, Meta, Title } from "./text";
export { Button, IconButton, Row, Stack, type ButtonVariant } from "./buttons";
export { TextField } from "./textField";
export { Card, Chip, Chips, SectionLabel, SegmentBar, TextAction, TextTabBar, Tile, TileStrip, TopBar, type CardAction, type Segment, type TabItem, type TileVariant } from "./blocks";
