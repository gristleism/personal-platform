// Renders the LaunchAgent plist that keeps an app's worker running on the Mac mini
// (bin/install-launchagent.mjs writes it). Pure Node, no dependencies.
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const USAGE = `usage: platform-install-launchagent --label <reverse.dns.label> --entry <file> [options]

  --label <label>        LaunchAgent label, e.g. net.example.health.worker (also the plist's file name)
  --entry <file>         the worker's entry module, e.g. apps/worker/src/main.ts
  --cwd <dir>            working directory (default: the current directory)
  --env-file <file>      loaded with node --env-file (API url, worker token, ...)
  --log-dir <dir>        stdout/stderr go to <dir>/worker.log and <dir>/worker.err.log
                         (default ~/Library/Logs/<label>)
  --node <path>          node binary (default: the one running this)
  --node-arg <arg>       extra node argument, repeatable (e.g. --node-arg=--import=tsx)
  --path <PATH>          PATH for the process (default: node's folder, Homebrew, system)
  --exit-timeout <s>     seconds launchd waits after SIGTERM before SIGKILL (default 60)
  --print                print the plist instead of writing it`;

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Parses the command line; throws an Error with a message for bad input. */
export function parseArgs(argv, { cwd = process.cwd(), home = homedir(), execPath = process.execPath } = {}) {
  const opts = { nodeArgs: [], print: false };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq > 0) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const next = () => {
      if (value !== undefined) return value;
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} needs a value`);
      return v;
    };
    switch (arg) {
      case "--label": opts.label = next(); break;
      case "--entry": opts.entry = next(); break;
      case "--cwd": opts.cwd = next(); break;
      case "--env-file": opts.envFile = next(); break;
      case "--log-dir": opts.logDir = next(); break;
      case "--node": opts.node = next(); break;
      case "--node-arg": opts.nodeArgs.push(next()); break;
      case "--path": opts.path = next(); break;
      case "--exit-timeout": opts.exitTimeout = Number(next()); break;
      case "--print": opts.print = true; break;
      case "-h":
      case "--help": opts.help = true; break;
      default: throw new Error(`unknown argument ${arg}`);
    }
  }
  if (opts.help) return opts;
  if (!opts.label || !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(opts.label)) throw new Error("--label is required (letters, digits, dots, dashes)");
  if (!opts.entry) throw new Error("--entry is required");
  if (opts.exitTimeout !== undefined && !(Number.isInteger(opts.exitTimeout) && opts.exitTimeout > 0)) throw new Error("--exit-timeout must be a positive integer");
  const workDir = resolve(cwd, opts.cwd ?? ".");
  const node = opts.node ?? execPath;
  return {
    label: opts.label,
    entry: resolve(workDir, opts.entry),
    cwd: workDir,
    envFile: opts.envFile ? resolve(workDir, opts.envFile) : undefined,
    logDir: resolve(cwd, opts.logDir ?? join(home, "Library", "Logs", opts.label)),
    node,
    nodeArgs: opts.nodeArgs,
    path: opts.path ?? [dirname(node), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    exitTimeout: opts.exitTimeout ?? 60,
    print: opts.print,
    plistPath: join(home, "Library", "LaunchAgents", `${opts.label}.plist`),
  };
}

/** The plist XML: runs `node [--env-file=F] [node args] <entry>` in `cwd`, kept alive, logging to `logDir`. */
export function renderPlist(o) {
  const args = [o.node, ...(o.envFile ? [`--env-file=${o.envFile}`] : []), ...o.nodeArgs, o.entry];
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${xml(o.label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...args.map((a) => `    <string>${xml(a)}</string>`),
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  <string>${xml(o.cwd)}</string>`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>PATH</key>",
    `    <string>${xml(o.path)}</string>`,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>ThrottleInterval</key>",
    "  <integer>30</integer>",
    "  <key>ExitTimeOut</key>",
    `  <integer>${o.exitTimeout}</integer>`,
    "  <key>ProcessType</key>",
    "  <string>Background</string>",
    "  <key>StandardOutPath</key>",
    `  <string>${xml(join(o.logDir, "worker.log"))}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${xml(join(o.logDir, "worker.err.log"))}</string>`,
    "</dict>",
    "</plist>",
    "",
  ];
  return lines.join("\n");
}

/** What to run after writing the plist. */
export function loadCommands(o) {
  return [
    `launchctl bootout gui/$(id -u)/${o.label} 2>/dev/null || true`,
    `launchctl bootstrap gui/$(id -u) ${o.plistPath}`,
    `launchctl kickstart -k gui/$(id -u)/${o.label}   # restart after a deploy`,
    `tail -f ${join(o.logDir, "worker.log")}`,
  ];
}
