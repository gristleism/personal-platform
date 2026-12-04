import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * An on/off setting as the are.na look draws it: a filled row, one tap target, the label at the left
 * and the state in words at the right ("On" / "Off"). No switch graphic. `detail` is a muted line under
 * the label. Screen readers hear a switch with its state.
 */

const makeStyles = (u: UnitTheme) => ({
  row: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    minHeight: u.optionHeight,
    paddingVertical: u.space.md,
    paddingHorizontal: u.space.lg,
    backgroundColor: u.raise,
    borderRadius: u.radius,
  },
  main: { flex: 1, minWidth: 0, gap: u.space.xs },
  label: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  detail: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  state: { ...u.fonts.regular, ...u.type.sm, color: u.fg, textAlign: "right" as const },
  pressed: { opacity: u.pressedOpacity },
  disabled: { opacity: u.disabledOpacity },
});

export function Toggle({
  label,
  value,
  onChange,
  detail,
  disabled,
  onLabel = "On",
  offLabel = "Off",
  testID,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
  detail?: string;
  disabled?: boolean;
  onLabel?: string;
  offLabel?: string;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={() => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      style={({ pressed }) => [s.row, pressed && !disabled && s.pressed, disabled && s.disabled]}
    >
      <View style={s.main}>
        <Text style={s.label}>{label}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      <Text style={s.state} testID={testID ? `${testID}-state` : undefined}>
        {value ? onLabel : offLabel}
      </Text>
    </Pressable>
  );
}
