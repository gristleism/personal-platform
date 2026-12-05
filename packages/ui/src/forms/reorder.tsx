import type { ReactNode } from "react";
import { Pressable, Text, View, type AccessibilityActionEvent } from "react-native";
import { TextAction } from "../atoms/textAction";
import { useStyles, type UnitTheme } from "../theme";

/**
 * An ordered list the person arranges (sites in rotation, steps): each row has a handle mark, the app's
 * content, up / down buttons and a Remove action. No drag and drop (it would need a gesture library); screen
 * readers get "Move up" / "Move down" / "Remove" as actions on the row.
 */

/** `items` with the one at `from` moved to `to` (both clamped); the same array when nothing moves. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const last = items.length - 1;
  const a = Math.max(0, Math.min(last, from));
  const b = Math.max(0, Math.min(last, to));
  if (a === b) return [...items];
  const out = [...items];
  const [it] = out.splice(a, 1);
  out.splice(b, 0, it as T);
  return out;
}

const makeStyles = (u: UnitTheme) => ({
  list: { gap: 0 },
  row: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.sm,
    minHeight: u.touch,
    borderBottomWidth: u.hairline,
    borderColor: u.line,
  },
  handle: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  main: { flex: 1, minWidth: 0 },
  move: { minWidth: u.touch, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const },
  moveText: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  pressed: { opacity: u.pressedOpacity },
  disabled: { opacity: u.disabledOpacity },
});

/**
 * Rows of `items` in order. `render(item, index)` draws a row's content; `labelOf(item)` is its spoken name
 * (for "Move up, Abdomen"; default the key). `onChange` gets the new order, or the list without a removed
 * item; `removeLabel={null}` hides Remove. Ids: `${testID}-${key}` per row, with
 * `-up`, `-down`, `-remove`.
 */
export function ReorderableList<T>({
  items,
  keyOf,
  render,
  onChange,
  labelOf,
  removeLabel = "Remove",
  moveUpLabel = "Move up",
  moveDownLabel = "Move down",
  testID,
}: {
  items: readonly T[];
  keyOf: (item: T) => string;
  render: (item: T, index: number) => ReactNode;
  onChange: (next: T[]) => void;
  labelOf?: (item: T) => string;
  /** null hides the Remove action. */
  removeLabel?: string | null;
  moveUpLabel?: string;
  moveDownLabel?: string;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const remove = (i: number) => onChange(items.filter((_, j) => j !== i));
  return (
    <View style={s.list} testID={testID}>
      {items.map((item, i) => {
        const key = keyOf(item);
        const name = labelOf?.(item) ?? key;
        const id = testID ? `${testID}-${key}` : undefined;
        const canUp = i > 0;
        const canDown = i < items.length - 1;
        const actions = [
          ...(canUp ? [{ name: "moveUp", label: moveUpLabel }] : []),
          ...(canDown ? [{ name: "moveDown", label: moveDownLabel }] : []),
          ...(removeLabel ? [{ name: "remove", label: removeLabel }] : []),
        ];
        const moveButton = (dir: -1 | 1) => {
          const can = dir < 0 ? canUp : canDown;
          return (
            <Pressable
              testID={id ? `${id}-${dir < 0 ? "up" : "down"}` : undefined}
              onPress={() => onChange(moveItem(items, i, i + dir))}
              disabled={!can}
              accessibilityRole="button"
              accessibilityLabel={`${dir < 0 ? moveUpLabel : moveDownLabel}, ${name}`}
              accessibilityState={{ disabled: !can }}
              style={({ pressed }) => [s.move, !can && s.disabled, pressed && s.pressed]}
            >
              <Text style={s.moveText}>{dir < 0 ? "↑" : "↓"}</Text>
            </Pressable>
          );
        };
        return (
          <View
            key={key}
            style={s.row}
            testID={id}
            accessibilityActions={actions}
            onAccessibilityAction={(e: AccessibilityActionEvent) => {
              const a = e.nativeEvent.actionName;
              if (a === "moveUp" && canUp) onChange(moveItem(items, i, i - 1));
              else if (a === "moveDown" && canDown) onChange(moveItem(items, i, i + 1));
              else if (a === "remove" && removeLabel) remove(i);
            }}
          >
            <Text style={s.handle} accessibilityElementsHidden importantForAccessibility="no">
              ≡
            </Text>
            <View style={s.main}>{render(item, i)}</View>
            {moveButton(-1)}
            {moveButton(1)}
            {removeLabel ? <TextAction label={removeLabel} onPress={() => remove(i)} testID={id ? `${id}-remove` : undefined} accessibilityLabel={`${removeLabel}, ${name}`} /> : null}
          </View>
        );
      })}
    </View>
  );
}
