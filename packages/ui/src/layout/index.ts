/**
 * Global layout: the frame of a screen.
 *
 *   Page        children focusable?             scrolling page with the gutter
 *   Section     label? first? children           a group under a muted label and a hairline
 *   Headline    children                         the one 20 px line of a pushed screen
 *   Header      children                         the header row over a hairline
 *   Breadcrumb  crumbs=[{label,onPress?}]         "Topics / Ikebana" (last = current)
 *   HeaderTitle / BackLink / HeaderAction / Brand   the header's other parts
 *   TabBar      tabs=[{id,label,count?}] current onPress countWord?   the app's bottom bar (reference look)
 *   TextTabBar  tabs active onSelect             the lighter bottom bar (underline), used by the health app
 *   TopBar      title onBack? right?             plain title over a hairline (a pushed screen without a Header)
 *   Collapsible shown                            a header that slides away while scrolling
 *   KeepMounted on                               a tab's page that keeps its state while hidden
 *   Sheet       title onClose pinned? followEnd?  bottom sheet over a scrim
 *   ModalScreen title onClose surface?           full-screen modal with a Close link
 *   Toast / useToast                             one-line notice above the bottom bar
 *   EmptyState  children action?                 a quiet line and one way forward
 *   Loading     label?                           a quiet "Loading…" line
 *   useReduceMotion                              the system setting
 */
export { Page, Section, Headline } from "./page";
export { Header, Breadcrumb, HeaderTitle, BackLink, HeaderAction, Brand, type Crumb } from "./header";
export { TabBar, TextTabBar, type BarTab, type TabItem } from "./tabBar";
export { TopBar } from "./topBar";
export { Collapsible, KeepMounted, COLLAPSE_MS } from "./collapsible";
export { Sheet } from "./sheet";
export { ModalScreen, type ModalScreenProps } from "./modalScreen";
export { Toast, useToast, TOAST_MS } from "./toast";
export { EmptyState, Loading } from "./states";
export { useReduceMotion } from "./motion";
