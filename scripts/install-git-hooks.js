#!/usr/bin/env node
// Enables the version-controlled git hooks in .githooks/.
// Documented setup command: npm run hooks:install

import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
chmodSync(join(rootDir, ".githooks", "pre-push"), 0o755);
execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: rootDir, stdio: "inherit" });
console.log("Git hooks enabled: core.hooksPath=.githooks (pre-push runs inventory:check and npm test).");
