import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, View, type LayoutChangeEvent } from "react-native";
import { useStyles } from "../theme";
import { useReduceMotion } from "./motion";

const makeStyles = () => ({
  collapsible: { overflow: "hidden" as const },
  // Kept at its own height at the bottom of the slot, so it slides up under the edge instead of being squeezed.
  collapsibleInner: { position: "absolute" as const, left: 0, right: 0, bottom: 0 },
  pane: { flex: 1 },
  hidden: { display: "none" as const },
});

export const COLLAPSE_MS = 160;

/**
 * Slides its child away upwards and back (a header that hides while the page scrolls down). The height is
 * measured once shown; hidden, the child is out of the accessibility tree and takes no room. Honours the
 * system's reduce-motion setting.
 */
export function Collapsible({ shown, children, testID }: { shown: boolean; children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  const reduce = useReduceMotion();
  const [height, setHeight] = useState(0);
  // Starts where it is (no animation on mount); later changes of `shown` animate. Stopped on unmount.
  const [anim] = useState(() => new Animated.Value(shown ? 1 : 0));
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const a = Animated.timing(anim, { toValue: shown ? 1 : 0, duration: reduce ? 0 : COLLAPSE_MS, useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [shown, reduce, anim]);
  const onLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0 && h !== height) setHeight(h);
  };
  return (
    <Animated.View
      style={height ? [s.collapsible, { height: anim.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }] : undefined}
      testID={testID}
      aria-hidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      accessibilityElementsHidden={!shown}
      pointerEvents={shown ? "auto" : "none"}
    >
      <View onLayout={onLayout} style={height ? s.collapsibleInner : undefined}>
        {children}
      </View>
    </Animated.View>
  );
}

/** Keeps a view (a tab's page) mounted once it has been shown, and hides it while another is current, so each keeps its scroll and state. */
export function KeepMounted({ on, children, testID }: { on: boolean; children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  const [seen, setSeen] = useState(on);
  if (on && !seen) setSeen(true);
  if (!on && !seen) return null;
  return (
    <View style={on ? s.pane : s.hidden} testID={testID} aria-hidden={!on} importantForAccessibility={on ? "auto" : "no-hide-descendants"} accessibilityElementsHidden={!on}>
      {children}
    </View>
  );
}
