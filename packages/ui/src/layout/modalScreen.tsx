import type { ReactNode } from "react";
import { Modal, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../atoms/buttons";
import { SurfaceProvider, useStyles, type Surface, type UnitTheme } from "../theme";

/**
 * A full-screen modal (Marginalia's review session): the whole screen on the paper or the inverted
 * surface, a head with a small muted title at the left and "Close" at the right over a hairline, then
 * the children (usually a ScrollView) in the content column. Closes on "Close" and the back button.
 */

const makeStyles = (u: UnitTheme) => ({
  root: { flex: 1, backgroundColor: u.bg },
  column: { flex: 1, width: "100%" as const, maxWidth: u.maxContentWidth, alignSelf: "center" as const },
  head: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, paddingHorizontal: u.gutter, minHeight: u.touch, borderBottomWidth: u.hairline, borderBottomColor: u.line },
  title: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
});

function Frame({ title, onClose, closeLabel, children, testID, titleTestID, closeTestID, label }: Omit<ModalScreenProps, "surface" | "visible">) {
  const s = useStyles(makeStyles);
  return (
    <SafeAreaView style={s.root} edges={["top", "bottom", "left", "right"]}>
      <View style={s.column} testID={testID} accessibilityViewIsModal aria-modal role="dialog" aria-label={label ?? title}>
        <View style={s.head}>
          <Text style={s.title} testID={titleTestID ?? (testID ? `${testID}-title` : undefined)}>
            {title}
          </Text>
          <Button variant="link" label={closeLabel ?? "Close"} testID={closeTestID ?? (testID ? `${testID}-close` : undefined)} onPress={onClose} />
        </View>
        {children}
      </View>
    </SafeAreaView>
  );
}

export type ModalScreenProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Default "paper"; "turn" draws the inverted practice surface. */
  surface?: Surface;
  visible?: boolean;
  closeLabel?: string;
  /** The dialog's spoken name (default: the title). */
  label?: string;
  testID?: string;
  titleTestID?: string;
  closeTestID?: string;
};

export function ModalScreen({ surface = "paper", visible = true, ...props }: ModalScreenProps) {
  return (
    <Modal visible={visible} transparent={false} animationType="none" onRequestClose={props.onClose} statusBarTranslucent>
      <SurfaceProvider kind={surface}>
        <Frame {...props} />
      </SurfaceProvider>
    </Modal>
  );
}
