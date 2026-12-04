import { SignInScreen as PlatformSignInScreen } from "@platform/app/auth/SignInScreen";
import { APP_NAME, TOKEN_PREFIX } from "../appInfo";

/** The app's words on @platform/app's sign-in screen. A pasted token is checked with GET /v1/me. */
export function SignInScreen() {
  return (
    <PlatformSignInScreen
      title={APP_NAME}
      codeInstructions={`Give this code to Claude in the ${APP_NAME} project. This screen moves on by itself once it is approved.`}
      tokenPlaceholder={`${TOKEN_PREFIX}_dev_...`}
      verifyPath={() => "/v1/me"}
    />
  );
}
