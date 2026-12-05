import { useEffect, useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { signOut } from "@platform/app/auth";
import { Body, Button, Meta, Row } from "@platform/ui/atoms";
import { Field, FormError, SubmitButton, useForm } from "@platform/ui/forms";
import { Brand, Header, HeaderTitle, Headline, KeepMounted, Page, Section, TabBar, Toast, useToast } from "@platform/ui/layout";
import { getThemePreference, THEME_CHOICE_LABEL, THEME_CHOICES, useThemeChoice } from "@platform/ui/theme/preference";
import { useStyles, type UnitTheme } from "@platform/ui/theme";
import { getApiClient, type ApiClient } from "../api/client";
import { APP_NAME } from "../appInfo";

const makeStyles = (u: UnitTheme) => ({
  screen: { flex: 1, backgroundColor: u.bg },
  views: { flex: 1 },
});

type Tab = "home" | "settings";
const TABS = [
  { id: "home", label: "Home" },
  { id: "settings", label: "Settings" },
] as const;

/**
 * The app's frame, built from @platform/ui: a header, two views kept mounted, the bottom tab bar and a
 * toast. Replace the views with the app's own; keep "Sign out" somewhere (an account or settings page).
 */
export function HomeScreen({ client = getApiClient() }: { client?: ApiClient }) {
  const s = useStyles(makeStyles);
  const [tab, setTab] = useState<Tab>("home");
  const [toast, showToast] = useToast();
  return (
    <SafeAreaView style={s.screen} edges={["top", "left", "right"]} testID="home-screen">
      <Header testID="header">
        <HeaderTitle testID="header-title">{TABS.find((t) => t.id === tab)!.label}</HeaderTitle>
        <Brand>{APP_NAME}</Brand>
      </Header>
      <View style={s.views}>
        <KeepMounted on={tab === "home"} testID="view-home">
          <HomeView client={client} onSaved={showToast} />
        </KeepMounted>
        <KeepMounted on={tab === "settings"} testID="view-settings">
          <SettingsView client={client} />
        </KeepMounted>
      </View>
      <Toast message={toast} testID="toast" />
      <TabBar tabs={TABS} current={tab} onPress={setTab} testID="tab-bar" tabTestID={(id) => `tab-${id}`} />
    </SafeAreaView>
  );
}

/** The first view: what the app is, the connection, and an example form (the platform's forms pattern). */
function HomeView({ client, onSaved }: { client: ApiClient; onSaved: (message: string) => void }) {
  const [who, setWho] = useState<string>("Checking the connection");
  useEffect(() => {
    let live = true;
    client
      .getMe()
      .then((me) => live && setWho(client.fixtures ? "Fixture mode: bundled data, no API." : `Signed in with a ${me.kind} token (${me.environment}).`))
      .catch(() => live && setWho("Could not reach the server."));
    return () => void (live = false);
  }, [client]);
  const form = useForm({
    initial: { name: "" },
    validate: { name: (v: string) => (v.trim() ? null : "Write a name") },
    submit: async ({ name }) => {
      onSaved(`Saved ${name.trim()}`);
      form.reset();
    },
  });
  return (
    <Page testID="home-page">
      <Section first>
        <Headline>{APP_NAME}</Headline>
        <Body>Ready to build on.</Body>
        <Meta testID="home-status">{who}</Meta>
      </Section>
      <Section label="A first form">
        <Field form={form} name="name" label="Name" help="Anything: the form only says it saved." />
        <FormError form={form} />
        <SubmitButton form={form} label="Save" busyLabel="Saving" testID="home-save" />
      </Section>
    </Page>
  );
}

function SettingsView({ client }: { client: ApiClient }) {
  const choice = useThemeChoice();
  return (
    <Page testID="settings-page">
      <Section first label="Light or dark">
        <Row gap="sm">
          {THEME_CHOICES.map((c) => (
            <Button key={c} label={THEME_CHOICE_LABEL[c]} pressed={choice === c} onPress={() => getThemePreference().choose(c)} testID={`home-theme-${c}`} />
          ))}
        </Row>
      </Section>
      {client.fixtures ? null : (
        <Section label="Account">
          <View>
            <Button label="Sign out" variant="outline" onPress={() => void signOut()} testID="home-sign-out" />
          </View>
        </Section>
      )}
    </Page>
  );
}
