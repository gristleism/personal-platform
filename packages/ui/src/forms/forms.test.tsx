import { act, useEffect } from "react";
import { Toggle } from "../atoms/toggle";
import { press, render, snapshotLooks } from "../testing/render";
import { Field, FormError, FormScroll, SubmitButton, SubmitError, useForm, type Form } from "./index";

type V = { name: string; minutes: string; remind: boolean };
const validate = {
  name: (v: string) => (v.trim() ? null : "Give it a name"),
  minutes: (v: string) => (/^\d+$/.test(v) && +v >= 5 && +v <= 30 ? null : "5 to 30 minutes"),
};

const box = {} as { form: Form<V> };
function Demo({ submit, initial = { name: "", minutes: "15", remind: false } }: { submit: (v: V) => Promise<void> | void; initial?: V }) {
  const form = useForm<V>({ initial, validate, submit });
  useEffect(() => {
    box.form = form;
  });
  return (
    <FormScroll testID="form">
      <Field form={form} name="name" label="Name" help="Two or three words" />
      <Field form={form} name="minutes" label="Minutes a day" keyboardType="number-pad" />
      <Toggle label="Remind me" value={form.values.remind} onChange={(v) => form.set("remind", v)} testID="remind" />
      <FormError form={form} />
      <SubmitButton form={form} label="Create" busyLabel="Creating" />
    </FormScroll>
  );
}

const type = (r: ReturnType<typeof render>, id: string, text: string) => act(() => (r.byTestId(id).props.onChangeText as (t: string) => void)(text));
const flush = () => act(async () => {});

test("a fresh form: labels, help, no errors", () => snapshotLooks(() => <Demo submit={() => {}} />));

test("after a refused submit: every error shows, submit is not called", async () => {
  const submit = jest.fn();
  const r = render(<Demo submit={submit} initial={{ name: "", minutes: "50", remind: false }} />);
  await act(async () => {
    await box.form.submit();
  });
  expect(submit).not.toHaveBeenCalled();
  expect(r.byTestId("field-name-error").props.children).toBe("Give it a name");
  expect(r.byTestId("field-minutes-error").props.children).toBe("5 to 30 minutes");
  expect(r.json()).toMatchSnapshot();
  type(r, "field-name", "Ikebana");
  expect(() => r.byTestId("field-name-error")).toThrow();
});

test("one submit at a time; busy label; done", async () => {
  let finish!: () => void;
  const submit = jest.fn(() => new Promise<void>((res) => (finish = res)));
  const r = render(<Demo submit={submit} initial={{ name: "Tea", minutes: "10", remind: false }} />);
  act(() => box.form.set("remind", true));
  press(r.byTestId("form-submit"));
  press(r.byTestId("form-submit"));
  await flush();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({ name: "Tea", minutes: "10", remind: true });
  expect(box.form.busy).toBe(true);
  expect(r.byTestId("form-submit").props.accessibilityState.disabled).toBe(true);
  expect(r.root.container.queryAll((n) => n.props.children === "Creating").length).toBeGreaterThan(0);
  await act(async () => finish());
  expect(box.form.state.status).toBe("done");
});

test("a SubmitError shows its message and its field errors; any other error the generic message", async () => {
  const r = render(
    <Demo
      submit={() => {
        throw new SubmitError("That name is taken", { name: "Already a topic" });
      }}
      initial={{ name: "Tea", minutes: "10", remind: false }}
    />,
  );
  await act(async () => {
    await box.form.submit();
  });
  expect(r.byTestId("form-error").props.children).toBe("That name is taken");
  expect(r.byTestId("field-name-error").props.children).toBe("Already a topic");
  expect(r.json()).toMatchSnapshot();
  r.unmount();

  const r2 = render(
    <Demo
      submit={() => {
        throw new Error("network");
      }}
      initial={{ name: "Tea", minutes: "10", remind: false }}
    />,
  );
  await act(async () => {
    await box.form.submit();
  });
  expect(r2.byTestId("form-error").props.children).toBe("That did not work. Try again.");
});

test("return on a field: next field, then submit on the last", async () => {
  const submit = jest.fn();
  const r = render(<Demo submit={submit} initial={{ name: "Tea", minutes: "10", remind: false }} />);
  expect(r.byTestId("field-name").props.returnKeyType).toBe("next");
  expect(r.byTestId("field-minutes").props.returnKeyType).toBe("done");
  await act(async () => (r.byTestId("field-minutes").props.onSubmitEditing as () => void)());
  expect(submit).toHaveBeenCalledTimes(1);
});
