#!/usr/bin/env node
// See ../src/deploy-status.mjs for what this prints and the flags (--json, --report, --heal).
import { loadConfigOrExit } from "../src/config.mjs";
import { main } from "../src/deploy-status.mjs";

main(loadConfigOrExit("deploy-status").config);
