import { useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View, type ViewInstance } from "react-native";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";
import { formControl as F } from "../theme/tokens";
import { FormRow } from "./rows";

/**
 * A choice from a list that stays closed until it is needed (Base UI's Select, the iOS menu anchored to a
 * row): `SelectRow` shows the current choice in a row; tapping it opens `ChoiceMenu`, the options as rows
 * (an optional hint line under each, a check on the current one), anchored under the row. It closes on a
 * choice, on the backdrop ("Close" for screen readers) and on Escape / the back button. `UnitMenu` is the
 * same menu behind a small boxed trigger ("mg ▾") beside a NumberField.
 */

export type ChoiceOption<T> = { value: T; label: string; hint?: string };
export type Anchor = { x: number; y: number; width: number; height: number };

const makeStyles = (u: UnitTheme) => ({
  root: { flex: 1 },
  backdrop: { position: "absolute" as const, top: 0, right: 0, bottom: 0, left: 0, backgroundColor: u.scrim },
  menu: { position: "absolute" as const, backgroundColor: u.raise, borderWidth: u.hairline, borderColor: u.line, borderRadius: u.radius },
  option: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    minHeight: u.optionHeight,
    paddingVertical: u.space.md,
    paddingHorizontal: u.space.lg,
    borderTopWidth: u.hairline,
    borderColor: u.line,
  },
  optionFirst: { borderTopWidth: 0 },
  optionMain: { flex: 1, minWidth: 0, gap: u.space.xs },
  optionLabel: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  optionHint: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  check: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  pressed: { opacity: u.pressedOpacity },
  trigger: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    gap: u.space.xs,
    minWidth: F.unitWidth,
    minHeight: u.touch,
    paddingHorizontal: u.space.md,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
  },
  triggerText: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  triggerMark: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
});

type Measurable = { measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void };

/** Measures a view in the window (null where it cannot be measured, e.g. under Jest). */
export function measureAnchor(node: unknown, then: (anchor: Anchor | null) => void) {
  const m = (node as Measurable | null)?.measureInWindow;
  if (typeof m !== "function") return then(null);
  m.call(node, (x, y, width, height) => then(width || height ? { x, y, width, height } : null));
}

/**
 * Where the menu goes: under the anchor, right-aligned to it, at most `menuWidth` wide; above it when it
 * does not fit under; centred near the top without an anchor.
 */
export function menuPlacement(anchor: Anchor | null, window: { width: number; height: number }, gutter: number, menuHeight: number) {
  const width = Math.min(F.menuWidth, window.width - gutter * 2);
  if (!anchor) return { top: Math.max(gutter, window.height / 4), left: (window.width - width) / 2, width, maxHeight: window.height / 2 };
  const left = Math.max(gutter, Math.min(anchor.x + anchor.width - width, window.width - gutter - width));
  const below = anchor.y + anchor.height;
  const roomBelow = window.height - below - gutter;
  const roomAbove = anchor.y - gutter;
  if (menuHeight <= roomBelow || roomBelow >= roomAbove) return { top: below, left, width, maxHeight: roomBelow };
  return { top: Math.max(gutter, anchor.y - menuHeight), left, width, maxHeight: roomAbove };
}

/**
 * The menu itself, in a Modal over a dimmed backdrop. Ids: `${testID}` (the menu), `${testID}-backdrop`,
 * `${testID}-close`, `${testID}-option-${value}`.
 */
export function ChoiceMenu<T extends string | number>({
  open,
  anchor,
  options,
  value,
  onChoose,
  onClose,
  accessibilityLabel,
  closeLabel = "Close",
  testID,
}: {
  open: boolean;
  anchor: Anchor | null;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChoose: (value: T) => void;
  onClose: () => void;
  accessibilityLabel: string;
  closeLabel?: string;
  testID: string;
}) {
  const s = useStyles(makeStyles);
  const window = useWindowDimensions();
  const [height, setHeight] = useState(0);
  const u = useUnitTheme();
  const place = menuPlacement(anchor, window, u.gutter, height);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  // Web: Escape closes (as in Sheet).
  useEffect(() => {
    const doc = Platform.OS === "web" && open ? (globalThis as { document?: { addEventListener(t: string, f: (e: { key: string }) => void): void; removeEventListener(t: string, f: (e: { key: string }) => void): void } }).document : undefined;
    if (!doc) return;
    const onKey = (e: { key: string }) => {
      if (e.key === "Escape") closeRef.current();
    };
    doc.addEventListener("keyup", onKey);
    return () => doc.removeEventListener("keyup", onKey);
  }, [open]);
  if (!open) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.root}>
        <Pressable style={s.backdrop} onPress={onClose} testID={`${testID}-backdrop`} accessibilityLabel={closeLabel} accessibilityRole="button" />
        <View
          style={[s.menu, place]}
          testID={testID}
          accessibilityViewIsModal
          accessibilityRole="menu"
          accessibilityLabel={accessibilityLabel}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        >
          <ScrollView bounces={false}>
            {options.map((o, i) => {
              const on = o.value === value;
              return (
                <Pressable
                  key={String(o.value)}
                  testID={`${testID}-option-${o.value}`}
                  onPress={() => {
                    onChoose(o.value);
                    onClose();
                  }}
                  accessibilityRole="menuitem"
                  accessibilityLabel={o.hint ? `${o.label}, ${o.hint}` : o.label}
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => [s.option, i === 0 && s.optionFirst, pressed && s.pressed]}
                >
                  <View style={s.optionMain}>
                    <Text style={s.optionLabel}>{o.label}</Text>
                    {o.hint ? <Text style={s.optionHint}>{o.hint}</Text> : null}
                  </View>
                  {on ? (
                    <Text style={s.check} accessibilityElementsHidden importantForAccessibility="no">
                      ✓
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Opens a ChoiceMenu anchored to a view: `ref` goes on the view, `show()` measures it and opens. */
function useAnchoredMenu() {
  const ref = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [open, setOpen] = useState(false);
  return {
    ref,
    anchor,
    open,
    show: () => {
      // Fabric and the web measure at once; where the answer comes later (or never, under Jest) the menu
      // opens centred and moves under the row when it arrives.
      let measured = false;
      let late = false;
      measureAnchor(ref.current, (a) => {
        measured = true;
        setAnchor(a);
        if (!late) setOpen(true);
      });
      if (!measured) {
        late = true;
        setAnchor(null);
        setOpen(true);
      }
    },
    hide: () => setOpen(false),
  };
}

/**
 * A row showing the current choice and a chevron ("Route  Subcutaneous ›"); tapping opens the menu under it.
 * For 6+ options or a choice rarely changed (2-5 always-visible options: SegmentedControl). The row is
 * `testID`, the menu `${testID}-menu`, its options `${testID}-option-${value}`.
 */
export function SelectRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
  placeholder = "",
  disabled,
  closeLabel,
  testID,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (next: T) => void;
  /** Shown when nothing is chosen. */
  placeholder?: string;
  disabled?: boolean;
  closeLabel?: string;
  testID: string;
}) {
  const { ref: anchorRef, anchor, open, show, hide } = useAnchoredMenu();
  const current = options.find((o) => o.value === value);
  return (
    <>
      <FormRow
        label={label}
        value={current?.label ?? placeholder}
        chevron
        onPress={show}
        disabled={disabled}
        expanded={open}
        rowRef={anchorRef}
        testID={testID}
      />
      <ChoiceMenu
        open={open}
        anchor={anchor}
        options={options}
        value={value}
        onChoose={(v) => {
          if (v !== value) onChange(v);
        }}
        onClose={hide}
        accessibilityLabel={label}
        closeLabel={closeLabel}
        testID={`${testID}-menu`}
      />
    </>
  );
}

/**
 * A unit picked from a short list beside a NumberField ("mg ▾"): a boxed trigger that opens the same menu.
 * `accessibilityLabel` names what the unit is of ("Amount unit"). The trigger is `testID`, the options
 * `${testID}-option-${value}`.
 */
export function UnitMenu<T extends string | number>({
  options,
  value,
  onChange,
  accessibilityLabel,
  disabled,
  closeLabel,
  testID,
}: {
  options: readonly ChoiceOption<T>[];
  value: T;
  onChange: (next: T) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  closeLabel?: string;
  testID: string;
}) {
  const s = useStyles(makeStyles);
  const { ref: anchorRef, anchor, open, show, hide } = useAnchoredMenu();
  const current = options.find((o) => o.value === value);
  return (
    <>
      <Pressable
        ref={anchorRef}
        testID={testID}
        onPress={show}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}, ${current?.label ?? String(value)}`}
        accessibilityState={{ expanded: open, disabled: !!disabled }}
        style={({ pressed }) => [s.trigger, pressed && s.pressed]}
      >
        <Text style={s.triggerText}>{current?.label ?? String(value)}</Text>
        <Text style={s.triggerMark} accessibilityElementsHidden importantForAccessibility="no">
          ▾
        </Text>
      </Pressable>
      <ChoiceMenu
        open={open}
        anchor={anchor}
        options={options}
        value={value}
        onChoose={(v) => {
          if (v !== value) onChange(v);
        }}
        onClose={hide}
        accessibilityLabel={accessibilityLabel}
        closeLabel={closeLabel}
        testID={`${testID}-menu`}
      />
    </>
  );
}
