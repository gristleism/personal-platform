import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCommands, parseArgs, renderPlist } from "../src/launchagent.mjs";

const env = { cwd: "/Users/ian/code/health", home: "/Users/ian", execPath: "/opt/homebrew/bin/node" };

describe("install-launchagent", () => {
  it("renders a KeepAlive plist that runs node with the env file, node args and entry", () => {
    const o = parseArgs(
      ["--label", "net.bladestudy.health.worker", "--entry", "apps/worker/src/main.ts", "--env-file", "apps/worker/.env", "--node-arg=--import=tsx"],
      env,
    );
    expect(o).toMatchObject({
      cwd: "/Users/ian/code/health",
      entry: "/Users/ian/code/health/apps/worker/src/main.ts",
      logDir: "/Users/ian/Library/Logs/net.bladestudy.health.worker",
      plistPath: "/Users/ian/Library/LaunchAgents/net.bladestudy.health.worker.plist",
    });
    const plist = renderPlist(o);
    expect(plist).toContain("<string>net.bladestudy.health.worker</string>");
    expect(plist).toContain(
      [
        "  <key>ProgramArguments</key>",
        "  <array>",
        "    <string>/opt/homebrew/bin/node</string>",
        "    <string>--env-file=/Users/ian/code/health/apps/worker/.env</string>",
        "    <string>--import=tsx</string>",
        "    <string>/Users/ian/code/health/apps/worker/src/main.ts</string>",
        "  </array>",
      ].join("\n"),
    );
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>WorkingDirectory</key>\n  <string>/Users/ian/code/health</string>");
    expect(plist).toContain("<string>/Users/ian/Library/Logs/net.bladestudy.health.worker/worker.log</string>");
    expect(plist).toContain("<string>/Users/ian/Library/Logs/net.bladestudy.health.worker/worker.err.log</string>");
    expect(plist).toContain("<key>ExitTimeOut</key>\n  <integer>60</integer>");
    expect(plist).toContain("<string>/opt/homebrew/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>");
    expect(loadCommands(o)[1]).toBe("launchctl bootstrap gui/$(id -u) /Users/ian/Library/LaunchAgents/net.bladestudy.health.worker.plist");
  });

  it("escapes XML and takes explicit options", () => {
    const o = parseArgs(["--label", "a.b", "--entry", "/x/m&n.mjs", "--cwd", "/w", "--log-dir", "/logs", "--node", "/n", "--path", "/p", "--exit-timeout", "5"], env);
    const plist = renderPlist(o);
    expect(plist).toContain("<string>/x/m&amp;n.mjs</string>");
    expect(plist).toContain("<string>/logs/worker.log</string>");
    expect(plist).toContain("<integer>5</integer>");
    expect(plist).not.toContain("--env-file");
  });

  it("rejects bad input", () => {
    expect(() => parseArgs(["--entry", "x"], env)).toThrow(/--label/);
    expect(() => parseArgs(["--label", "a b", "--entry", "x"], env)).toThrow(/--label/);
    expect(() => parseArgs(["--label", "a"], env)).toThrow(/--entry/);
    expect(() => parseArgs(["--label", "a", "--entry", "x", "--bogus"], env)).toThrow(/unknown argument --bogus/);
    expect(() => parseArgs(["--label"], env)).toThrow(/needs a value/);
  });

  it("the bin prints with --print and writes nothing", () => {
    const bin = join(import.meta.dirname, "..", "bin", "install-launchagent.mjs");
    const r = spawnSync(process.execPath, [bin, "--label", "t.worker", "--entry", "main.mjs", "--print"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^<\?xml/);
    expect(r.stdout).toContain("<string>t.worker</string>");
    const bad = spawnSync(process.execPath, [bin, "--print"], { encoding: "utf8" });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("usage:");
  });
});
