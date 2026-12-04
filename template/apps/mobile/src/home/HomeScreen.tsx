import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { signOut } from "@platform/app/auth";
import { Body, Button, Meta, Row, Stack, Title } from "@platform/app/primitives";
import { getThemePreference, THEME_CHOICE_LABEL, THEME_CHOICES, useThemeChoice } from "@platform/app/theme/preference";
import { useStyles, type UnitTheme } from "@platform/app/theme";
import { getApiClient, type ApiClient } from "../api/client";
import { APP_NAME } from "../appInfo";

const makeStyles = (u: UnitTheme) => ({
  screen: { flex: 1, backgroundColor: u.bg },
  scroll: { flexGrow: 1, paddingHorizontal: u.gutter, paddingTop: u.space.xxxl, paddingBottom: u.space.xxl },
  column: { width: "100%" as const, maxWidth: u.maxContentWidth, alignSelf: "center" as const, gap: u.space.xxl },
  section: { gap: u.space.md, paddingTop: u.space.lg, borderTopWidth: u.hairline, borderColor: u.line },
});

/**
 * The app's first screen: a starting point built only from the platform primitives. Replace its body with
 * the app's own views; keep "Sign out" somewhere (an account or settings page).
 */
export function HomeScreen({ client = getApiClient() }: { client?: ApiClient }) {
  const s = useStyles(makeStyles);
  const choice = useThemeChoice();
  const [who, setWho] = useState<string>("Checking the connection");
  useEffect(() => {
    let live = true;
    client
      .getMe()
      .then((me) => live && setWho(client.fixtures ? "Fixture mode: bundled data, no API." : `Signed in with a ${me.kind} token (${me.environment}).`))
      .catch(() => live && setWho("Could not reach the server."));
    return () => void (live = false);
  }, [client]);

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom", "left", "right"]} testID="home-screen">
      <ScrollView contentContainerStyle={s.scroll}>
        <View style={s.column}>
          <Stack gap="sm">
            <Title>{APP_NAME}</Title>
            <Body>Ready to build on.</Body>
            <Meta testID="home-status">{who}</Meta>
          </Stack>

          <View style={s.section}>
            <Body>Light or dark</Body>
            <Row gap="sm">
              {THEME_CHOICES.map((c) => (
                <Button
                  key={c}
                  label={THEME_CHOICE_LABEL[c]}
                  pressed={choice === c}
                  onPress={() => getThemePreference().choose(c)}
                  testID={`home-theme-${c}`}
                />
              ))}
            </Row>
          </View>

          {client.fixtures ? null : (
            <View style={s.section}>
              <View>
                <Button label="Sign out" variant="outline" onPress={() => void signOut()} testID="home-sign-out" />
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
