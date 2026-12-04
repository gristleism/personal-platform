const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const { themeRules } = require("./eslint/theme");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["node_modules/*"] },
  // The package's own src is held to the rule too; tokens.ts is the one file allowed visual values.
  themeRules({ tokenFiles: ["src/theme/tokens.ts"] }),
]);
