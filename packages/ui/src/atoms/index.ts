/**
 * Atoms: the smallest pieces. Every colour, size and space comes from the theme, so they work on the
 * paper and the inverted surface, in light and dark.
 *
 *   Body       running text                     <Body muted?>…</Body>
 *   Title      the one headline of a block      <Title>…</Title>
 *   Meta       small quiet text                 <Meta tone?="fg"|"good"|"bad">…</Meta>
 *   Excerpt    quoted words                     <Excerpt locator?="p. 41">…</Excerpt>
 *   Button     label onPress variant?="plain"|"primary"|"outline"|"solid"|"link" pressed? disabled? dense?
 *   IconButton label onPress children (44pt square; put an Icon from @platform/ui/icons in it)
 *   TextAction label onPress                    underlined 13px action (a card footer, a top bar)
 *   TextLink   label onPress disabled?          underlined 13px link to another place, on its own line
 *   Chip/Chips label selected? onPress          quick picks
 *   Badge      children tone?                   a count or one word in a small grey box
 *   TextField  value onChangeText onSubmit? placeholder? multiline? (forms wrap it in Field)
 *   Toggle     label value onChange detail?     an on/off setting as a filled row ("On" / "Off")
 *   Option     label state?="idle"|"selected"|"right"|"wrong"|"dimmed" onPress detail?
 *   Row        wrapping horizontal group        gap?="none"|"xs"|"sm"|"md"|"lg"|"xl" justify?
 *   Stack      vertical group                   gap? (default "md")
 */
export { Body, Excerpt, Meta, Title } from "./text";
export { Button, IconButton, Row, Stack, type ButtonVariant } from "./buttons";
export { TextAction, TextLink, type CardAction, type TextActionProps } from "./textAction";
export { Badge, Chip, Chips } from "./chip";
export { TextField } from "./textField";
export { Toggle } from "./toggle";
export { Option, type OptionState } from "./option";
