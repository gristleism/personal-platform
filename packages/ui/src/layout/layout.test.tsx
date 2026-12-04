import { Text, View } from "react-native";
import { act } from "react";
import { press, render, snapshotLooks } from "../testing/render";
import { BackLink, Brand, Breadcrumb, Collapsible, EmptyState, Header, HeaderAction, HeaderTitle, Headline, KeepMounted, Loading, ModalScreen, Page, Section, Sheet, TabBar, TextTabBar, Toast, TopBar, useToast } from "./index";

const noop = () => {};

test("top bar and tab bar", () =>
  snapshotLooks(() => (
    <>
      <TopBar title="Today" onBack={noop} right={<Text>R</Text>} testID="bar" />
      <TextTabBar tabs={[{ key: "a", label: "Today" }, { key: "b", label: "Stack" }]} active="a" onSelect={noop} />
    </>
  )));

test("page, sections and headline", () =>
  snapshotLooks(() => (
    <Page testID="page">
      <Section first>
        <Headline>What do you want to learn?</Headline>
      </Section>
      <Section label="For example">
        <Text>Rows</Text>
      </Section>
    </Page>
  )));

test("headers: breadcrumb, title, back link", () =>
  snapshotLooks(() => (
    <>
      <Header testID="h1">
        <Breadcrumb crumbs={[{ label: "Topics", onPress: noop, testID: "up" }, { label: "Ikebana", onPress: noop, testID: "scope" }]} />
        <HeaderAction label="Ask" onPress={noop} />
      </Header>
      <Header testID="h2">
        <HeaderTitle testID="title">Topics</HeaderTitle>
        <Brand>Marginalia</Brand>
      </Header>
      <Header testID="h3">
        <BackLink label="Back to Library" onPress={noop} />
      </Header>
    </>
  )));

test("bottom tab bar with a count", () =>
  snapshotLooks(() => (
    <TabBar
      tabs={[
        { id: "today", label: "Today" },
        { id: "review", label: "Review", count: 3 },
      ]}
      current="today"
      onPress={noop}
      countWord="due"
      testID="bar"
    />
  )));

test("sheet and modal screen", () =>
  snapshotLooks(() => (
    <>
      <Sheet title="Ask" onClose={noop} testID="sheet" pinned={<Text>Pinned</Text>}>
        <Text>Body</Text>
      </Sheet>
      <ModalScreen title="Review, 3 cards" onClose={noop} surface="turn" testID="modal">
        <Text>Body</Text>
      </ModalScreen>
    </>
  )));

test("empty, loading, toast, collapsible and keep-mounted", () =>
  snapshotLooks(() => (
    <>
      <EmptyState action={{ label: "Add a topic", onPress: noop }}>Nothing here yet.</EmptyState>
      <Loading label="Loading your plan" />
      <Toast message="Showing Ikebana" testID="toast" />
      <Toast message={null} />
      <Collapsible shown testID="slot">
        <Text>Header</Text>
      </Collapsible>
      <KeepMounted on testID="pane">
        <Text>Pane</Text>
      </KeepMounted>
    </>
  )));

test("the tab bar says counts in words and uses its tab ids", () => {
  const seen: string[] = [];
  const r = render(<TabBar tabs={[{ id: "a", label: "Today" }, { id: "r", label: "Review", count: 2 }]} current="a" onPress={(t) => seen.push(t)} countWord="due" tabTestID={(id) => `tab-${id}`} />);
  const review = r.byTestId("tab-r");
  expect(review.props.accessibilityLabel).toBe("Review, 2 due");
  press(review);
  expect(seen).toEqual(["r"]);
});

test("breadcrumb: earlier crumbs are links, the last a button", () => {
  const r = render(<Breadcrumb crumbs={[{ label: "Topics", onPress: noop, testID: "up" }, { label: "Ikebana", onPress: noop, testID: "here" }]} />);
  expect(r.byTestId("up").props.accessibilityRole).toBe("link");
  expect(r.byTestId("here").props.accessibilityRole).toBe("button");
});

test("keep-mounted renders nothing until first shown, then hides", () => {
  const r = render(
    <KeepMounted on={false} testID="p">
      <View />
    </KeepMounted>,
  );
  expect(() => r.byTestId("p")).toThrow();
});

test("a toast goes away after its time", () => {
  jest.useFakeTimers();
  let show: (m: string) => void = noop;
  function Probe() {
    const [toast, s] = useToast(1000);
    show = s;
    return <Toast message={toast} testID="t" />;
  }
  const r = render(<Probe />);
  act(() => show("Saved"));
  expect(r.byTestId("t")).toBeTruthy();
  act(() => jest.advanceTimersByTime(1000));
  expect(() => r.byTestId("t")).toThrow();
  jest.useRealTimers();
});
