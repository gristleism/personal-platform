import { useEffect } from "react";
import { View } from "react-native";
import { initSession, useSession } from "@platform/app/auth";
import { signInForced } from "@platform/app/testHooks";
import { useStyles, type UnitTheme } from "@platform/app/theme";
import { SignInScreen } from "../auth/SignInScreen";
import { HomeScreen } from "../home/HomeScreen";

const makeStyles = (u: UnitTheme) => ({ blank: { flex: 1, backgroundColor: u.bg } });

/** The sign-in gate: the sign-in screen until a token is stored, then the app. Fixture mode is always signed in. */
export default function Index() {
  const session = useSession();
  const s = useStyles(makeStyles);
  useEffect(() => {
    void initSession();
  }, []);
  if (signInForced() || session === "signedOut") return <SignInScreen />;
  if (session === "loading") return <View style={s.blank} />;
  return <HomeScreen />;
}
