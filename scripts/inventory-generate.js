#!/usr/bin/env node
// Regenerates the committed, deterministic BEA API inventory artifacts:
//   inventory/bea-api-inventory.json  (machine-readable)
//   inventory/COVERAGE.md             (human-readable endpoint-to-tool report)
// CI runs this and fails when regeneration changes tracked files.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCoverageMarkdown, buildInventory } from "./inventory-lib.js";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const inventoryDir = join(rootDir, "inventory");
mkdirSync(inventoryDir, { recursive: true });

const inventory = buildInventory();
writeFileSync(join(inventoryDir, "bea-api-inventory.json"), `${JSON.stringify(inventory, null, 2)}\n`);
writeFileSync(join(inventoryDir, "COVERAGE.md"), buildCoverageMarkdown(inventory));

console.log(
  `Inventory generated: ${inventory.coverage.requiredOperations} operations ` +
    `(${inventory.coverage.implemented} dedicated, ${inventory.coverage.implementedViaGenericGetData} via generic GetData, ` +
    `${inventory.coverage.excluded} excluded).`
);
