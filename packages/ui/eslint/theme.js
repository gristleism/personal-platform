// Static half of "the theme's tokens.ts is the only file with visual values"
// (an app's rendered half is its own e2e audit, e.g. Better Everyday's
// e2e/quiet.spec.ts). Use in an app's flat config:
//
//   const { themeRules } = require("@platform/app/eslint");
//   module.exports = defineConfig([
//     expoConfig,
//     themeRules({ files: ["src/**/*.{ts,tsx}"], tokenFiles: ["src/theme/appTokens.ts"] }),
//   ]);
//
// `tokenFiles` are the files allowed literal visual values: the package
// exempts its own src/theme/tokens.ts (the design system), an app exempts
// its one file of app-only values. Tests are exempt because they pass
// literal values as fixtures.
const COLOR = "(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\\b|(rgb|rgba|hsl|hsla)\\s*\\()";
const COLOR_RE = `/^\\s*${COLOR}/`;
const TYPE_KEYS = "fontWeight|fontSize|lineHeight|fontFamily|letterSpacing|textTransform|fontStyle";
const SHADOW_KEYS = "shadowColor|shadowOffset|shadowOpacity|shadowRadius|boxShadow|elevation";
const SPACE_KEYS = "margin\\w*|padding\\w*|gap|rowGap|columnGap";
const RADIUS_KEYS = "\\w*Radius";

// A property whose key (identifier or string) matches `re`.
const prop = (re) => `Property[key.name=/^(${re})$/], Property[key.value=/^(${re})$/]`;
// A direct literal value of such a property.
const literalOf = (re, extra = "") => [
  `Property[key.name=/^(${re})$/] > Literal.value${extra}`,
  `Property[key.value=/^(${re})$/] > Literal.value${extra}`,
];
const negativeOf = (re) => [
  `Property[key.name=/^(${re})$/] > UnaryExpression.value[operator="-"] > Literal.argument[value!=0]`,
  `Property[key.value=/^(${re})$/] > UnaryExpression.value[operator="-"] > Literal.argument[value!=0]`,
];

const TOKENS = "the token files (@platform/app src/theme/tokens.ts, or the app's own tokens file)";
const colorMsg = `Use a colour from the theme (useUnitTheme / useTheme); literal colours belong only in ${TOKENS}.`;
const themeRestrictions = [
  { selector: `Literal[value=${COLOR_RE}]`, message: colorMsg },
  { selector: `TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${COLOR_RE}]`, message: colorMsg },
  {
    selector: [...literalOf(TYPE_KEYS), `Property[key.name=/^(${TYPE_KEYS})$/] > TemplateLiteral.value[expressions.length=0]`].join(", "),
    message: `Use type values from the theme (theme.size, theme.weight, theme.family, ...); literal font values belong only in ${TOKENS}.`,
  },
  {
    selector: [...literalOf(RADIUS_KEYS, "[value=type(number)]"), ...negativeOf(RADIUS_KEYS)].join(", "),
    message: `Use the radius from the theme (theme.radius); numeric radius literals belong only in ${TOKENS}.`,
  },
  {
    selector: prop(SHADOW_KEYS),
    message: "The design has no shadows or elevation; remove this property.",
  },
  {
    selector: [...literalOf(SPACE_KEYS, "[value=type(number)]:not([value=0])"), ...negativeOf(SPACE_KEYS)].join(", "),
    message: "Use the spacing scale from the theme (theme.space[...]); only 0 is allowed as a literal.",
  },
];

/** Test files are exempt everywhere: they pass literal values as fixtures. */
const TEST_FILES = "src/**/*.test.{ts,tsx}";

/**
 * A flat-config block that applies the restrictions to `files` (default
 * `src/**` of the linted package), except tests and the `tokenFiles` given
 * (paths relative to the config, the only files allowed literal visual values).
 */
function themeRules({ files = ["src/**/*.{ts,tsx}"], tokenFiles = [] } = {}) {
  return {
    files,
    ignores: [TEST_FILES, ...tokenFiles],
    rules: { "no-restricted-syntax": ["error", ...themeRestrictions] },
  };
}

module.exports = { themeRestrictions, themeRules };
