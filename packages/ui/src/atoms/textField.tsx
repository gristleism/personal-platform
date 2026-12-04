import { useState, type Ref } from "react";
import { Platform, TextInput, type TextInputInstance, type TextInputProps } from "react-native";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  field: {
    paddingHorizontal: u.space.lg,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
    backgroundColor: u.bg,
    color: u.fg,
    ...u.fonts.regular,
    fontSize: u.type.md.fontSize,
    // The focused border is the focus cue; drop the browser's own outline.
    ...(Platform.OS === "web" ? ({ outlineWidth: 0 } as object) : {}),
  },
  // One line. On iOS a line height on a single-line input moves the text between the placeholder and the first
  // typed character and cuts off descenders, so there the box has a fixed height and UIKit centres the text in it.
  fieldSingle:
    Platform.OS === "web"
      ? { minHeight: u.touch, paddingVertical: u.space.md, lineHeight: u.type.md.lineHeight }
      : { height: u.optionHeight, paddingVertical: 0 },
  fieldFocused: { borderColor: u.fg },
  fieldMulti: { minHeight: u.touch * 2, paddingVertical: u.space.md, lineHeight: u.type.md.lineHeight, textAlignVertical: "top" as const },
});

/**
 * Single-line (or `multiline`) text input in a hairline box. `onSubmit` fires on return.
 * Inside a scrolling list, have the list keep taps (keyboardShouldPersistTaps) and, on iOS, make room for the
 * keyboard and scroll the focused field above it (automaticallyAdjustKeyboardInsets).
 */
export function TextField({
  value,
  onChangeText,
  onSubmit,
  placeholder,
  testID,
  multiline,
  autoFocus,
  accessibilityLabel,
  autoCapitalize = "none",
  autoCorrect = false,
  editable,
  returnKeyType,
  inputRef,
  onBlur,
  keyboardType,
  secureTextEntry,
  textContentType,
  autoComplete,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  testID?: string;
  multiline?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoCorrect?: boolean;
  editable?: boolean;
  returnKeyType?: TextInputProps["returnKeyType"];
  /** The input itself, to focus it (forms move to the next field on return, and to the first bad one). */
  inputRef?: Ref<TextInputInstance>;
  onBlur?: () => void;
  keyboardType?: TextInputProps["keyboardType"];
  secureTextEntry?: boolean;
  textContentType?: TextInputProps["textContentType"];
  autoComplete?: TextInputProps["autoComplete"];
}) {
  const s = useStyles(makeStyles);
  const u = useUnitTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      ref={inputRef}
      testID={testID}
      value={value}
      onChangeText={onChangeText}
      onSubmitEditing={onSubmit}
      placeholder={placeholder}
      placeholderTextColor={u.muted}
      multiline={multiline}
      autoFocus={autoFocus}
      accessibilityLabel={accessibilityLabel ?? placeholder}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      editable={editable}
      returnKeyType={returnKeyType}
      keyboardType={keyboardType}
      secureTextEntry={secureTextEntry}
      textContentType={textContentType}
      autoComplete={autoComplete}
      blurOnSubmit={!multiline}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        onBlur?.();
      }}
      style={[s.field, multiline ? s.fieldMulti : s.fieldSingle, focused && s.fieldFocused]}
    />
  );
}
