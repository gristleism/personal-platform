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
 */
export { Body, Excerpt, Meta, Title } from "./text";
export { Button, IconButton, Row, Stack, type ButtonVariant } from "./buttons";
export { TextField } from "./textField";
