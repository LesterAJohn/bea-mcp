import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

import { buildInventory, TOOL_NAME_PATTERN } from "../scripts/inventory-lib.js";

const rootDir = process.cwd();

test("inventory covers all required BEA operations with valid tool names", () => {
  const inventory = buildInventory();

  assert.equal(inventory.coverage.excluded, 0);
  assert.equal(
    inventory.coverage.implemented + inventory.coverage.implementedViaGenericGetData,
    inventory.coverage.requiredOperations
  );

  const operationIds = inventory.operations.map((operation) => operation.operationId);
  assert.equal(new Set(operationIds).size, operationIds.length, "operation ids must be unique");

  for (const operation of inventory.operations) {
    assert.match(operation.toolName, TOOL_NAME_PATTERN);
    assert.equal(operation.httpMethod, "GET", "all BEA operations are read-only GETs");
    assert.equal(operation.classification, "read-only");
    assert.ok(operation.tests.length > 0);
  }

  const datasetNames = inventory.datasets.map((dataset) => dataset.name);
  for (const expected of [
    "NIPA", "NIUnderlyingDetail", "MNE", "FixedAssets", "ITA", "IIP", "InputOutput",
    "IntlServTrade", "IntlServSTA", "GDPbyIndustry", "Regional", "UnderlyingGDPbyIndustry",
    "APIDatasetMetaData"
  ]) {
    assert.ok(datasetNames.includes(expected), `dataset inventory must include ${expected}`);
  }
});

test("inventory:check passes against the committed artifacts", () => {
  const output = execFileSync(process.execPath, [path.join(rootDir, "scripts", "inventory-check.js")], {
    cwd: rootDir,
    encoding: "utf8"
  });
  assert.match(output, /Inventory check passed/);
});
