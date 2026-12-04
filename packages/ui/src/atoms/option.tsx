import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

export type OptionState = "idle" | "selected" | "right" | "wrong" | "dimmed";

const makeStyles = (u: UnitTheme) => ({
  choice: {
    minHeight: u.optionHeight,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    paddingHorizontal: u.space.lg,
    paddingVertical: u.space.md,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
    backgroundColor: u.bg,
  },
  selected: { borderColor: u.fg },
  right: { borderColor: u.good },
  wrong: { borderColor: u.bad },
  labelBox: { flex: 1 },
  label: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  labelDimmed: { color: u.muted },
  detail: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  mark: { ...u.fonts.regular, ...u.type.sm, textAlign: "right" as const },
  markRight: { color: u.good },
  markWrong: { color: u.bad },
  markSelected: { color: u.fg },
  pressed: { opacity: u.pressedOpacity },
});

const MARK: Record<OptionState, string> = { idle: "", selected: "", right: "✓", wrong: "✕", dimmed: "" };
const SPOKEN: Record<OptionState, string> = { idle: "", selected: ", chosen", right: ", right answer", wrong: ", your answer, wrong", dimmed: "" };

/**
 * One option of a single choice (an answer, a branch, a plan). Was Marginalia's `Choice`.
 * state: "idle" (tappable), "selected" (chosen, no verdict yet, e.g. a fork branch),
 * "right" / "wrong" (after answering; marked with a check or cross and a word, not only colour),
 * "dimmed" (the other options after answering). `detail` is an optional second line.
 */
export function Option({
  label,
  state = "idle",
  onPress,
  testID,
  detail,
  disabled,
  spoken,
}: {
  label: string;
  state?: OptionState;
  onPress: () => void;
  testID?: string;
  detail?: string;
  disabled?: boolean;
  /** What a screen reader adds after the label in each state; defaults to ", chosen", ", right answer", ", your answer, wrong". */
  spoken?: Partial<Record<OptionState, string>>;
}) {
  const s = useStyles(makeStyles);
  const strong = state === "selected" || state === "right" || state === "wrong";
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}${spoken?.[state] ?? SPOKEN[state]}`}
      accessibilityState={{ selected: strong, disabled }}
      style={({ pressed }) => [
        s.choice,
        state === "selected" && s.selected,
        state === "right" && s.right,
        state === "wrong" && s.wrong,
        pressed && s.pressed,
      ]}
    >
      <View style={s.labelBox}>
        <Text style={[s.label, state === "dimmed" && s.labelDimmed]}>{label}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      {MARK[state] ? (
        <Text style={[s.mark, state === "right" && s.markRight, state === "wrong" && s.markWrong, state === "selected" && s.markSelected]} accessibilityElementsHidden importantForAccessibility="no">
          {MARK[state]}
        </Text>
      ) : null}
    </Pressable>
  );
}
