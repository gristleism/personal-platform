import { useEffect, useRef, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardFollow } from "../keyboard";
import { useStyles, type UnitTheme } from "../theme";

/**
 * A bottom sheet (Marginalia's Ask and player sheets): a titled panel over a scrim, at most 85% of the
 * screen and the content width. It closes on the scrim, on "Close" and on Escape / the back button. A
 * `Modal` keeps focus inside and hides the page under it from assistive technology. Its body scrolls and
 * keeps a focused field and its buttons above the iOS keyboard (layer 1 of the keyboard follower).
 */

const makeStyles = (u: UnitTheme) => ({
  root: { flex: 1, justifyContent: "flex-end" as const },
  scrim: { position: "absolute" as const, top: 0, right: 0, bottom: 0, left: 0, backgroundColor: u.scrim },
  panel: {
    width: "100%" as const,
    maxWidth: u.maxContentWidth,
    maxHeight: "85%" as const,
    alignSelf: "center" as const,
    backgroundColor: u.bg,
    borderTopWidth: u.hairline,
    borderTopColor: u.line,
  },
  head: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    gap: u.space.md,
    paddingHorizontal: u.gutter,
    minHeight: u.touch,
    borderBottomWidth: u.hairline,
    borderBottomColor: u.line,
  },
  title: { ...u.fonts.regular, ...u.type.md, color: u.fg, flexShrink: 1 },
  close: { minHeight: u.touch, justifyContent: "center" as const },
  closeText: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  pinned: { paddingHorizontal: u.gutter, paddingVertical: u.space.md, gap: u.space.md, borderBottomWidth: u.hairline, borderBottomColor: u.line },
  body: { paddingHorizontal: u.gutter, paddingVertical: u.space.lg, gap: u.space.lg },
  pressed: { opacity: u.pressedOpacity },
});

/** How close to the end (pt) still counts as at the end, for `followEnd`. */
const END_SLOP = 48;

/**
 * `pinned` stays put between the header and the scrolling body (the player's controls above its details).
 * `followEnd`: the body stays scrolled to its end while it grows (a chat whose input sits under the newest answer).
 */
export function Sheet({
  title,
  onClose,
  children,
  testID,
  pinned,
  followEnd,
  closeLabel = "Close",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testID: string;
  pinned?: ReactNode;
  followEnd?: boolean;
  closeLabel?: string;
}) {
  const s = useStyles(makeStyles);
  const scroll = useRef<ScrollViewInstance>(null);
  const atEnd = useRef(true);
  // Above the feed: the sheet's field and its buttons go above the keyboard, and the feed under it stays put.
  const keyboard = useKeyboardFollow({ view: () => scroll.current, scrollTo: (y) => scroll.current?.scrollTo({ y, animated: true }), layer: 1 });
  const insets = useSafeAreaInsets();
  // Web: Escape closes from the moment the sheet is on screen (the Modal's own handler starts a render later).
  useEffect(() => {
    const doc = Platform.OS === "web" ? (globalThis as { document?: { addEventListener(t: string, f: (e: { key: string }) => void): void; removeEventListener(t: string, f: (e: { key: string }) => void): void } }).document : undefined;
    if (!doc) return;
    const onKey = (e: { key: string }) => {
      if (e.key === "Escape") onClose();
    };
    doc.addEventListener("keyup", onKey);
    return () => doc.removeEventListener("keyup", onKey);
  }, [onClose]);
  return (
    <Modal visible transparent animationType="none" onRequestClose={Platform.OS === "web" ? undefined : onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={s.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable style={s.scrim} onPress={onClose} testID={`${testID}-scrim`} accessibilityLabel={closeLabel} accessibilityRole="button" />
        <View style={[s.panel, { paddingBottom: insets.bottom }]} testID={testID} accessibilityViewIsModal>
          <View style={s.head}>
            <Text style={s.title} numberOfLines={1} accessibilityRole="header">
              {title}
            </Text>
            <Pressable style={({ pressed }) => [s.close, pressed && s.pressed]} onPress={onClose} accessibilityRole="button" testID={`${testID}-close`}>
              <Text style={s.closeText}>{closeLabel}</Text>
            </Pressable>
          </View>
          {pinned ? <View style={s.pinned}>{pinned}</View> : null}
          <ScrollView
            ref={scroll}
            contentContainerStyle={s.body}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onScroll={(e) => {
              keyboard.onScroll(e);
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < END_SLOP;
            }}
            scrollEventThrottle={32}
            onContentSizeChange={() => {
              // Unless the learner scrolled up to reread.
              if (followEnd && atEnd.current) scroll.current?.scrollToEnd({ animated: false });
            }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
