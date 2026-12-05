#!/usr/bin/env node
// See ../src/mobile-release.mjs: on a merge to main, an over-the-air update or a TestFlight build.
import { loadConfigOrExit } from "../src/config.mjs";
import { main } from "../src/mobile-release.mjs";

const { config, root } = loadConfigOrExit("mobile-release");
process.exitCode = main(config, root);
