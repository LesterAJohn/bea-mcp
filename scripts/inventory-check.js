#!/usr/bin/env node
// Validates the committed BEA API inventory:
//  - committed artifacts match a fresh deterministic regeneration (stale check),
//  - every operation maps to a valid, unique tool contract,
//  - every mapped tool is actually registered by the MCP server,
//  - every referenced test file exists,
//  - no required operation is uncovered.
// Exits non-zero on any failure; used by CI and the pre-push hook.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCoverageMarkdown, buildInventory, TOOL_NAME_PATTERN } from "./inventory-lib.js";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const inventoryDir = join(rootDir, "inventory");
const failures = [];

const inventory = buildInventory();
const expectedJson = `${JSON.stringify(inventory, null, 2)}\n`;
const expectedMarkdown = buildCoverageMarkdown(inventory);

for (const [file, expected] of [
  ["bea-api-inventory.json", expectedJson],
  ["COVERAGE.md", expectedMarkdown]
]) {
  const path = join(inventoryDir, file);
  if (!existsSync(path)) {
    failures.push(`Missing inventory artifact: inventory/${file}. Run npm run inventory:generate.`);
    continue;
  }
  if (readFileSync(path, "utf8") !== expected) {
    failures.push(`Stale inventory artifact: inventory/${file}. Run npm run inventory:generate and commit the result.`);
  }
}

const seenOperationIds = new Set();
for (const operation of inventory.operations) {
  if (seenOperationIds.has(operation.operationId)) {
    failures.push(`Duplicate operation id: ${operation.operationId}`);
  }
  seenOperationIds.add(operation.operationId);

  if (!TOOL_NAME_PATTERN.test(operation.toolName)) {
    failures.push(`Invalid tool name for ${operation.operationId}: ${operation.toolName}`);
  }
  if (!["implemented", "implemented-via-generic-getdata"].includes(operation.implementationStatus)) {
    failures.push(`Uncovered required operation: ${operation.operationId} (${operation.implementationStatus})`);
  }
  if (!Array.isArray(operation.tests) || operation.tests.length === 0) {
    failures.push(`Operation has no mapped tests: ${operation.operationId}`);
  }
  for (const testFile of operation.tests ?? []) {
    if (!existsSync(join(rootDir, testFile))) {
      failures.push(`Mapped test file does not exist: ${testFile} (for ${operation.operationId})`);
    }
  }
}

// Verify that every mapped tool is registered by the actual MCP server.
process.env.MCP_SERVER_NAME = process.env.MCP_SERVER_NAME || "bea-mcp";
const { createMcpServer } = await import("../src/mcp/server.js");
const server = createMcpServer({
  name: process.env.MCP_SERVER_NAME,
  version: "0.0.0-inventory-check",
  serviceClient: {
    getConnectionInfo: () => ({}),
    listKnownEndpoints: () => [],
    healthCheck: async () => ({ reachable: true })
  }
});
const registeredTools = new Set(Object.keys(server._registeredTools));
for (const operation of inventory.operations) {
  if (!registeredTools.has(operation.toolName)) {
    failures.push(`Inventory maps ${operation.operationId} to unregistered tool ${operation.toolName}`);
  }
}
for (const credentialTool of [
  "bea_credential_set",
  "bea_credential_rotate",
  "bea_credential_delete",
  "bea_credential_status"
]) {
  if (!registeredTools.has(credentialTool)) {
    failures.push(`Required credential lifecycle tool is not registered: ${credentialTool}`);
  }
}

if (failures.length > 0) {
  console.error("Inventory check failed:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `Inventory check passed: ${inventory.coverage.requiredOperations} operations covered, ` +
    `${inventory.coverage.excluded} exclusions, artifacts up to date.`
);
process.exit(0);
