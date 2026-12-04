const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const { themeRules } = require("@platform/app/eslint");

// Visual values live only in @platform/app's tokens.ts and this app's src/theme/appTokens.ts: no literal colours, font sizes/weights,
// radii, shadows or non-zero spacing numbers anywhere in src/ (tests excepted). Read them from the theme.
module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", ".expo/*", "test-results/*", "playwright-report/*"] },
  themeRules({ files: ["src/**/*.{ts,tsx}"], tokenFiles: ["src/theme/appTokens.ts"] }),
]);
