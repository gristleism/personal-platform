import { Text } from "react-native";
import { LOOKS, press, render, snapshotLooks } from "../testing/render";
import { Badge, Body, Button, Chip, Chips, Excerpt, IconButton, Meta, Option, Row, Stack, TextAction, TextField, TextLink, Title, Toggle } from "./index";

const noop = () => {};

describe("snapshots in light, dark and the inverted surface", () => {
  test("text", () =>
    snapshotLooks(() => (
      <Stack>
        <Title>Headline</Title>
        <Body>Body</Body>
        <Body muted>Muted body</Body>
        <Meta>Meta</Meta>
        <Meta tone="fg">Meta fg</Meta>
        <Meta tone="good">Right</Meta>
        <Meta tone="bad">Wrong</Meta>
        <Excerpt locator="p. 41">Quoted words</Excerpt>
      </Stack>
    )));

  test("buttons", () =>
    snapshotLooks(() => (
      <Row>
        <Button label="Plain" onPress={noop} />
        <Button label="Plain on" pressed onPress={noop} />
        <Button label="Primary" variant="primary" onPress={noop} />
        <Button label="Outline" variant="outline" onPress={noop} />
        <Button label="Solid" variant="solid" onPress={noop} />
        <Button label="Link" variant="link" onPress={noop} />
        <Button label="Dense disabled" dense disabled onPress={noop} />
        <IconButton label="Add" onPress={noop}>
          <Text>+</Text>
        </IconButton>
        <TextAction label="Open" onPress={noop} />
      </Row>
    )));

  test("text link", () => snapshotLooks(() => <TextLink label="Open the path" onPress={noop} />));

  test("chips and badges", () =>
    snapshotLooks(() => (
      <Chips>
        <Chip label="Too easy" onPress={noop} />
        <Chip label="Failed a set" selected onPress={noop} />
        <Badge>3</Badge>
        <Badge tone="fg">New</Badge>
        <Badge tone="good">Done</Badge>
        <Badge tone="bad">Missed</Badge>
      </Chips>
    )));

  test("text field", () =>
    snapshotLooks(() => (
      <Stack>
        <TextField value="" placeholder="Name" onChangeText={noop} />
        <TextField value="Some words" multiline onChangeText={noop} />
      </Stack>
    )));

  test("toggle", () =>
    snapshotLooks(() => (
      <Stack gap="xs">
        <Toggle label="Daily reminder" value onChange={noop} />
        <Toggle label="Sounds" detail="When a set ends" value={false} onChange={noop} disabled />
      </Stack>
    )));

  test("option", () =>
    snapshotLooks(() => (
      <Stack gap="sm">
        <Option label="Idle" onPress={noop} />
        <Option label="Selected" state="selected" onPress={noop} detail="A second line" />
        <Option label="Right" state="right" onPress={noop} />
        <Option label="Wrong" state="wrong" onPress={noop} />
        <Option label="Dimmed" state="dimmed" onPress={noop} />
      </Stack>
    )));
});

test("there are three looks", () => expect(LOOKS.map((l) => l.name)).toEqual(["light", "dark", "turn (light)"]));

test("a toggle flips its value and is read as a switch", () => {
  const seen: boolean[] = [];
  const r = render(<Toggle label="Daily reminder" value={false} onChange={(v) => seen.push(v)} testID="t" />);
  const t = r.byTestId("t");
  expect(t.props.accessibilityRole).toBe("switch");
  expect(t.props.accessibilityState).toEqual({ checked: false, disabled: undefined });
  press(t);
  expect(seen).toEqual([true]);
});

test("an option says its state in words", () => {
  const r = render(<Option label="Kyoto" state="wrong" onPress={noop} testID="o" />);
  expect(r.byTestId("o").props.accessibilityLabel).toBe("Kyoto, your answer, wrong");
  const r2 = render(<Option label="Kyoto" state="selected" spoken={{ selected: ", picked" }} onPress={noop} testID="o2" />);
  expect(r2.byTestId("o2").props.accessibilityLabel).toBe("Kyoto, picked");
});
