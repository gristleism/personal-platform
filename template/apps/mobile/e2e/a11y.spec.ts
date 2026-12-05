import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * axe (WCAG 2 / 2.1, A and AA) on every screen in light and dark. Any serious or critical violation fails,
 * unless it is on KNOWN_ISSUES (rule + page regex + target regex + why). An entry that no longer occurs on
 * a page it lists fails too, so delete it when it is fixed. Do not skip rules.
 */
type Known = { rule: string; pages: RegExp; target: RegExp; why: string };
const KNOWN_ISSUES: Known[] = [];

const screens: { name: string; url: string; ready: string; click?: string }[] = [
  { name: "home", url: "/", ready: "home-screen" },
  { name: "settings", url: "/", ready: "settings-page", click: "tab-settings" },
  { name: "sign in", url: "/?signin=1", ready: "pairing-code" },
  { name: "sign in apple", url: "/?signin=1&apple=1", ready: "apple-button" },
];

for (const theme of ["light", "dark"]) {
  for (const s of screens) {
    const name = `${s.name} (${theme})`;
    test(`a11y: ${name}`, async ({ page }) => {
      await page.goto(`${s.url}${s.url.includes("?") ? "&" : "?"}theme=${theme}`);
      if (s.click) await page.getByTestId(s.click).click();
      await expect(page.getByTestId(s.ready)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const used = new Set<Known>();
      const unexpected: string[] = [];
      for (const v of result.violations) {
        if (v.impact !== "serious" && v.impact !== "critical") continue;
        for (const n of v.nodes) {
          const target = n.target.join(" >> ") + " " + n.html;
          const k = KNOWN_ISSUES.find((x) => x.rule === v.id && x.pages.test(name) && x.target.test(target));
          if (k) used.add(k);
          else unexpected.push(`${v.id} [${v.impact}] ${v.help}\n    ${target.slice(0, 300)}\n    ${(n.failureSummary ?? "").replace(/\s+/g, " ").slice(0, 240)}`);
        }
      }
      const stale = KNOWN_ISSUES.filter((k) => k.pages.test(name) && !used.has(k));
      expect(unexpected, `serious/critical axe violations on ${name}`).toEqual([]);
      expect(stale.map((k) => `${k.rule} ${k.target}`), `known issues no longer occurring on ${name}; remove them`).toEqual([]);
    });
  }
}
