import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Button, TextField } from "../atoms";
import { useStyles, type UnitTheme } from "../theme";
import { visibleOptions, type ComboboxOption } from "./comboboxModel";

const makeStyles = (u: UnitTheme) => ({
  box: { gap: u.space.sm },
  chosen: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: u.space.xs },
  pill: { minHeight: u.touch, paddingHorizontal: u.space.md, flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.sm, backgroundColor: u.fg },
  pillText: { ...u.fonts.regular, ...u.type.sm, color: u.bg },
  rows: { gap: u.space.xs },
  row: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    minHeight: u.optionHeight,
    paddingVertical: u.space.sm,
    paddingHorizontal: u.space.lg,
    backgroundColor: u.raise,
    borderRadius: u.radius,
  },
  rowOn: { backgroundColor: u.fg },
  rowMain: { flex: 1, minWidth: 0, gap: u.space.xs },
  rowTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  rowDetail: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  rowSide: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  onText: { color: u.bg },
  note: { ...u.fonts.regular, ...u.type.sm, color: u.muted, paddingVertical: u.space.sm },
  pressed: { opacity: u.pressedOpacity },
});

export type ComboboxProps<O extends ComboboxOption> = {
  /** Every option, in the app's order (most likely first): the first `limit` show before anything is typed. */
  options: readonly O[];
  /** Values of the chosen options. */
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  /** Spoken name of the filter field ("Filter streaming services"). */
  label: string;
  placeholder?: string;
  /** One choice instead of many: choosing an option replaces the choice. */
  single?: boolean;
  /** Rows shown with an empty field (the chosen ones always show). */
  limit?: number;
  /** Words the component shows, from the app: */
  showAllLabel?: (hidden: number) => string;
  noMatchesLabel?: (query: string) => string;
  removeLabel?: (option: O) => string;
  chosenSide?: string;
  testID?: string;
};

const slug = (v: string) => v.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();

/**
 * A filterable choice from a long list (a hundred streaming services, every genre, a country): the chosen
 * options as dark pills at the top (tap one to remove it), a filter field, and the options as filled rows
 * (tap to choose; a chosen row is inverted and says so). With an empty field it shows the chosen options
 * and the first `limit` others, the rest behind "Show all"; typing matches label starts, word starts, then
 * anywhere, accents and case ignored. Rows are checkboxes (`single`: radios) to assistive tech. Inside a
 * scrolling list, keep taps (keyboardShouldPersistTaps) so a tap on a row lands while the keyboard is up.
 * Parts: `${testID}-input`, `${testID}-chosen-<value>`, `${testID}-option-<value>`, `${testID}-more`.
 */
export function Combobox<O extends ComboboxOption>({
  options,
  selected,
  onChange,
  label,
  placeholder = "Filter",
  single,
  limit = 8,
  showAllLabel = (n) => `Show all (${n} more)`,
  noMatchesLabel = (q) => `Nothing matches "${q}".`,
  removeLabel = (o) => `Remove ${o.label}`,
  chosenSide = "Chosen",
  testID,
}: ComboboxProps<O>) {
  const s = useStyles(makeStyles);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const chosen = new Set(selected);
  const byValue = new Map(options.map((o) => [o.value, o]));
  const { rows, hidden } = visibleOptions(options, selected, query, limit, showAll);
  const id = (part: string) => (testID ? `${testID}-${part}` : undefined);
  const toggle = (v: string) => {
    if (single) return onChange(chosen.has(v) ? [] : [v]);
    onChange(chosen.has(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  };
  return (
    <View style={s.box} testID={testID}>
      {selected.length ? (
        <View style={s.chosen} testID={id("chosen")}>
          {selected.map((v) => {
            const o = byValue.get(v);
            if (!o) return null;
            return (
              <Pressable
                key={v}
                onPress={() => toggle(v)}
                accessibilityRole="button"
                accessibilityLabel={removeLabel(o)}
                style={({ pressed }) => [s.pill, pressed && s.pressed]}
                testID={id(`chosen-${slug(v)}`)}
              >
                <Text style={s.pillText}>{o.label}</Text>
                <Text style={s.pillText} aria-hidden>
                  ×
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <TextField value={query} onChangeText={setQuery} placeholder={placeholder} accessibilityLabel={label} autoCorrect={false} returnKeyType="done" testID={id("input")} />
      <View style={s.rows} role={single ? "radiogroup" : "group"} aria-label={label} testID={id("options")}>
        {rows.map((o) => {
          const on = chosen.has(o.value);
          return (
            <Pressable
              key={o.value}
              onPress={() => toggle(o.value)}
              role={single ? "radio" : "checkbox"}
              aria-checked={on}
              accessibilityLabel={o.detail ? `${o.label}, ${o.detail}` : o.label}
              style={({ pressed }) => [s.row, on && s.rowOn, pressed && s.pressed]}
              testID={id(`option-${slug(o.value)}`)}
            >
              <View style={s.rowMain}>
                <Text style={[s.rowTitle, on && s.onText]}>{o.label}</Text>
                {o.detail ? <Text style={[s.rowDetail, on && s.onText]}>{o.detail}</Text> : null}
              </View>
              {on ? <Text style={[s.rowSide, s.onText]}>{chosenSide}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {query.trim() && rows.length === 0 ? (
        <Text style={s.note} testID={id("none")}>
          {noMatchesLabel(query.trim())}
        </Text>
      ) : null}
      {hidden > 0 ? <Button variant="link" label={showAllLabel(hidden)} onPress={() => setShowAll(true)} testID={id("more")} /> : null}
    </View>
  );
}
