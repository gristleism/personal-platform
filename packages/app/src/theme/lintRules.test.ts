/** @jest-environment node */
import path from "node:path";
import { ESLint } from "eslint";

const cwd = path.resolve(__dirname, "../..");
// Pass the config object directly: ESLint cannot dynamic-import the config file inside jest.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the config is CommonJS
const eslint = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: require("../../eslint.config.js") });
const feedFile = path.join(cwd, "src/primitives/Probe.tsx");
const tokensFile = path.join(cwd, "src/theme/tokens.ts");

async function messages(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === "no-restricted-syntax").map((m) => m.message);
}

const bad: Record<string, string[]> = {
  "hex colour": ['export const a = { color: "#fff" };', 'export const a = { c: "#FF00AA80" };', "export const a = `#123456`;"],
  "rgb/hsl colour": ['export const a = { c: "rgba(0,0,0,0.5)" };', 'export const a = { c: "hsl(10, 20%, 30%)" };'],
  "type literal": [
    "export const a = { fontSize: 14 };",
    'export const a = { fontWeight: "700" };',
    'export const a = { fontFamily: "Georgia" };',
    "export const a = { lineHeight: 20 };",
    "export const a = { letterSpacing: 0.5 };",
    'export const a = { textTransform: "uppercase" };',
    'export const a = { fontStyle: "italic" };',
  ],
  radius: ["export const a = { borderRadius: 8 };", "export const a = { borderTopLeftRadius: 4 };"],
  shadow: [
    'export const a = { shadowColor: "x" };',
    "export const a = { shadowOffset: { width: 0, height: 1 } };",
    "export const a = { shadowOpacity: t.o };",
    "export const a = { shadowRadius: t.o };",
    "export const a = { elevation: 2 };",
    'export const a = { boxShadow: "none" };',
  ],
  spacing: [
    "export const a = { margin: 8 };",
    "export const a = { paddingHorizontal: 12 };",
    "export const a = { gap: 4 };",
    "export const a = { rowGap: 4 };",
    "export const a = { columnGap: 4 };",
    "export const a = { marginTop: -4 };",
  ],
};

describe("theme lint rules", () => {
  for (const [group, snippets] of Object.entries(bad)) {
    it(`reports ${group} literals in src`, async () => {
      for (const code of snippets) {
        expect((await messages(code, feedFile)).length).toBeGreaterThan(0);
      }
    });
    it(`allows ${group} literals in tokens.ts`, async () => {
      for (const code of snippets) {
        expect(await messages(code, tokensFile)).toEqual([]);
      }
    });
  }

  it("exempts exactly the token files given (tokens.ts here), not its neighbours", async () => {
    for (const file of ["src/theme/index.tsx", "src/theme/appTokens.ts", "src/auth/tokens.ts"]) {
      expect((await messages('export const a = { color: "#fff" };', path.join(cwd, file))).length).toBeGreaterThan(0);
    }
  });

  it("themeRules takes the app's token files", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the rule set is CommonJS
    const { themeRules } = require("../../eslint/theme.js");
    expect(themeRules({ tokenFiles: ["src/theme/appTokens.ts"] }).ignores).toEqual(["src/**/*.test.{ts,tsx}", "src/theme/appTokens.ts"]);
    expect(themeRules().ignores).toEqual(["src/**/*.test.{ts,tsx}"]);
  });

  it("allows theme-based styles, zero spacing and transparent", async () => {
    const code = `
      declare const t: any;
      export const s = {
        color: t.colors.ink, backgroundColor: "transparent", fontSize: t.size.body,
        fontWeight: t.weight.regular, lineHeight: t.size.body * 1.4, borderRadius: t.radius,
        margin: 0, paddingTop: t.space[2], gap: t.space[1], marginLeft: -t.space[1], ...t.type.body,
      };`;
    expect(await messages(code, feedFile)).toEqual([]);
  });
});
