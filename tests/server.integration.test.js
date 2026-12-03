import assert from "node:assert/strict";
import test from "node:test";

import { createMcpServer } from "../src/mcp/server.js";
import { BEA_DATASETS, BEA_METHODS, listOperations } from "../src/services/beaOperations.js";

const VALID_USER_ID = "ABCD1234-ABCD-1234-ABCD-1234ABCD5678";
const OTHER_USER_ID = "EFGH5678-EFGH-5678-EFGH-5678EFGH1234";

function setEnv(updates) {
  const previous = {};
  for (const [key, value] of Object.entries(updates)) {
    previous[key] = process.env[key];
    if (value === undefined || value === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }

  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}

function createServiceClientMock() {
  const calls = { requests: [] };

  const client = {
    envUserId: "",
    getConnectionInfo() {
      return {
        baseUrl: "https://apps.bea.gov/api/data",
        timeoutMs: 30000,
        resultFormat: "JSON",
        envUserIdConfigured: false
      };
    },
    listKnownEndpoints() {
      return listOperations();
    },
    async healthCheck({ userId } = {}) {
      return {
        reachable: true,
        authenticated: Boolean(userId),
        credentialConfigured: Boolean(userId),
        status: 200
      };
    },
    async request(payload) {
      calls.requests.push({ api: "request", ...payload });
      return { method: payload.method, status: 200, data: { BEAAPI: {} } };
    },
    async getDataSetList(payload = {}) {
      calls.requests.push({ api: "GetDataSetList", ...payload });
      return { method: "GetDataSetList", status: 200, data: { BEAAPI: {} } };
    },
    async getParameterList(payload) {
      calls.requests.push({ api: "GetParameterList", ...payload });
      return { method: "GetParameterList", status: 200, data: { BEAAPI: {} } };
    },
    async getParameterValues(payload) {
      calls.requests.push({ api: "GetParameterValues", ...payload });
      return { method: "GetParameterValues", status: 200, data: { BEAAPI: {} } };
    },
    async getParameterValuesFiltered(payload) {
      calls.requests.push({ api: "GetParameterValuesFiltered", ...payload });
      return { method: "GetParameterValuesFiltered", status: 200, data: { BEAAPI: {} } };
    },
    async getData(payload) {
      calls.requests.push({ api: "GetData", ...payload });
      return { method: "GetData", status: 200, data: { BEAAPI: {} } };
    }
  };

  return { client, calls };
}

function createVaultServiceMock(initialSecrets = {}) {
  const secrets = new Map(Object.entries(initialSecrets));
  return {
    secrets,
    async getSecret(path) {
      if (!secrets.has(path)) {
        throw Object.assign(new Error(`Status 404: ${path}`), { statusCode: 404 });
      }
      return secrets.get(path);
    },
    async setSecret(path, value) {
      secrets.set(path, value);
      return { ok: true, path };
    },
    async deleteSecret(path) {
      secrets.delete(path);
      return { ok: true, path };
    }
  };
}

function buildServer({ adminKey = "", vaultService = createVaultServiceMock() } = {}) {
  const { client, calls } = createServiceClientMock();
  const server = createMcpServer({
    name: "bea-mcp",
    version: "0.1.0",
    serviceClient: client,
    vaultService
  });
  return { server, client, calls, vaultService };
}

async function invokeTool(server, name, args = {}) {
  const registeredTools = server._registeredTools;
  assert.ok(registeredTools[name], `Expected tool ${name} to be registered`);
  const result = await registeredTools[name].handler(args);
  const payload = JSON.parse(result.content[0].text);
  return { result, payload };
}

test("every inventoried BEA operation maps to a registered MCP tool", () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const { server } = buildServer();
    const registered = new Set(Object.keys(server._registeredTools));
    for (const operation of listOperations()) {
      assert.ok(
        registered.has(operation.toolName),
        `Inventory operation ${operation.operationId} expects tool ${operation.toolName}`
      );
    }
    for (const dataset of BEA_DATASETS.filter((entry) => entry.toolName)) {
      assert.ok(registered.has(dataset.toolName), `Dataset tool ${dataset.toolName} missing`);
    }
    for (const method of BEA_METHODS) {
      assert.ok(registered.has(method.toolName), `Method tool ${method.toolName} missing`);
    }
    for (const credentialTool of [
      "bea_credential_set",
      "bea_credential_rotate",
      "bea_credential_delete",
      "bea_credential_status"
    ]) {
      assert.ok(registered.has(credentialTool), `${credentialTool} missing`);
    }
  } finally {
    restoreEnv();
  }
});

test("service_health_check reports reachability without a configured credential", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "", BEA_API_USER_ID: "" });
  try {
    const { server } = buildServer();
    const { payload } = await invokeTool(server, "service_health_check");

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(payload.data.reachable, true);
    assert.equal(payload.data.authenticated, false);
    assert.equal(payload.data.credentialSource, null);
  } finally {
    restoreEnv();
  }
});

test("BEA data tools resolve the Vault credential and never echo it", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "admin-key" });
  try {
    const vaultService = createVaultServiceMock();
    const { server, calls } = buildServer({ vaultService });

    const seeded = await invokeTool(server, "bea_credential_set", {
      userId: VALID_USER_ID,
      label: "primary",
      authorizationKey: "admin-key"
    });
    assert.equal(seeded.payload.ok, true);
    assert.equal(seeded.payload.status, 201);
    assert.equal(seeded.payload.data.configured, true);
    assert.equal(JSON.stringify(seeded.payload).includes(VALID_USER_ID), false);

    const datasetList = await invokeTool(server, "bea_get_dataset_list", {});
    assert.equal(datasetList.payload.ok, true);
    assert.equal(datasetList.payload.data.credentialSource, "vault-scoped");
    assert.equal(JSON.stringify(datasetList.payload).includes(VALID_USER_ID), false);
    assert.equal(calls.requests.at(-1).userId, VALID_USER_ID);

    const regional = await invokeTool(server, "bea_get_data_regional", {
      TableName: "CAINC1",
      LineCode: 3,
      GeoFips: "DE",
      Year: "2014"
    });
    assert.equal(regional.payload.ok, true);
    const regionalCall = calls.requests.at(-1);
    assert.equal(regionalCall.api, "GetData");
    assert.equal(regionalCall.datasetName, "Regional");
    assert.equal(regionalCall.parameters.TableName, "CAINC1");
    assert.equal(regionalCall.userId, VALID_USER_ID);
  } finally {
    restoreEnv();
  }
});

test("dataset tools enforce documented required parameters", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const { server } = buildServer();
    const tool = server._registeredTools.bea_get_data_nipa;
    assert.ok(tool);
    const parsed = tool.inputSchema.safeParse({ Frequency: "A", Year: "2024" });
    assert.equal(parsed.success, false, "TableName must be required for NIPA");
    const valid = tool.inputSchema.safeParse({ TableName: "T10101", Frequency: "A", Year: "2024" });
    assert.equal(valid.success, true);
  } finally {
    restoreEnv();
  }
});

test("credential lifecycle: set, status, rotate, delete with admin authorization", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });
  try {
    const vaultService = createVaultServiceMock();
    const { server } = buildServer({ vaultService });

    const unauthorized = await invokeTool(server, "bea_credential_set", {
      userId: VALID_USER_ID
    });
    assert.equal(unauthorized.result.isError, true);
    assert.equal(unauthorized.payload.status, 401);

    const created = await invokeTool(server, "bea_credential_set", {
      userId: VALID_USER_ID,
      authorizationKey: "super-secret"
    });
    assert.equal(created.payload.data.action, "created");

    const status = await invokeTool(server, "bea_credential_status", {});
    assert.equal(status.payload.data.configured, true);
    assert.equal(status.payload.data.source, "vault-scoped");
    assert.equal(status.payload.data.userIdLength, 36);
    assert.equal(JSON.stringify(status.payload).includes(VALID_USER_ID), false);

    const sameRotation = await invokeTool(server, "bea_credential_rotate", {
      userId: VALID_USER_ID,
      authorizationKey: "super-secret"
    });
    assert.equal(sameRotation.result.isError, true);
    assert.equal(sameRotation.payload.status, 400);

    const rotated = await invokeTool(server, "bea_credential_rotate", {
      userId: OTHER_USER_ID,
      authorizationKey: "super-secret"
    });
    assert.equal(rotated.payload.data.action, "rotated");
    assert.ok(rotated.payload.data.previousFingerprint);
    assert.equal(JSON.stringify(rotated.payload).includes(OTHER_USER_ID), false);

    const deleted = await invokeTool(server, "bea_credential_delete", {
      authorizationKey: "super-secret"
    });
    assert.equal(deleted.payload.data.deleted, true);

    const afterDelete = await invokeTool(server, "bea_credential_status", {});
    assert.equal(afterDelete.payload.data.configured, false);

    const missingRotate = await invokeTool(server, "bea_credential_rotate", {
      userId: VALID_USER_ID,
      authorizationKey: "super-secret"
    });
    assert.equal(missingRotate.result.isError, true);
    assert.equal(missingRotate.payload.status, 404);
  } finally {
    restoreEnv();
  }
});

test("credential mutations fail closed when no admin key is configured in key mode", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const { server } = buildServer();
    const denied = await invokeTool(server, "bea_credential_set", { userId: VALID_USER_ID });
    assert.equal(denied.result.isError, true);
    assert.equal(denied.payload.status, 503);
  } finally {
    restoreEnv();
  }
});

test("invalid BEA UserID values are rejected and not echoed", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "admin-key" });
  try {
    const { server } = buildServer();
    const invalid = await invokeTool(server, "bea_credential_set", {
      userId: "!".repeat(36),
      authorizationKey: "admin-key"
    });
    assert.equal(invalid.result.isError, true);
    assert.equal(invalid.payload.status, 400);
    assert.equal(invalid.payload.error.includes("!".repeat(36)), false);
  } finally {
    restoreEnv();
  }
});

test("bea_request rejects caller-supplied UserID forwarding attempts", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const vaultService = createVaultServiceMock();
    const { server, client } = buildServer({ vaultService });
    client.request = async ({ params }) => {
      // Mirror the real client guard so the tool path is exercised end to end.
      for (const key of Object.keys(params ?? {})) {
        if (key.toLowerCase() === "userid") {
          throw Object.assign(new Error("UserID must not be supplied by the caller"), { status: 400 });
        }
      }
      return { status: 200, data: {} };
    };

    const rejected = await invokeTool(server, "bea_request", {
      method: "GetData",
      parameters: { UserID: VALID_USER_ID, DatasetName: "NIPA" }
    });
    assert.equal(rejected.result.isError, true);
    assert.equal(rejected.payload.status, 400);
  } finally {
    restoreEnv();
  }
});

test("service_query_suggestion recommends BEA workflow tools and schemas", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const { server } = buildServer();

    const { payload } = await invokeTool(server, "service_query_suggestion", {
      intent: "fetch regional personal income data",
      operationType: "data",
      dataset: "Regional"
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.data.summary.operationIsMutating, false);
    const recommendedTools = payload.data.recommendedOrder.map((item) => item.tool);
    assert.ok(recommendedTools.includes("service_connection_info"));
    assert.ok(recommendedTools.includes("service_health_check"));
    assert.ok(recommendedTools.includes("bea_get_parameter_list"));
    assert.ok(recommendedTools.includes("bea_get_data_regional"));

    const schemaTools = payload.data.toolSchemas.map((item) => item.name);
    for (const expected of [
      "service_connection_info",
      "service_scope_info",
      "service_list_endpoints",
      "service_health_check",
      "bea_get_dataset_list",
      "bea_get_parameter_list",
      "bea_get_parameter_values",
      "bea_get_parameter_values_filtered",
      "bea_get_data",
      "bea_get_data_regional",
      "bea_request",
      "bea_credential_set",
      "bea_credential_rotate",
      "bea_credential_delete",
      "bea_credential_status"
    ]) {
      assert.ok(schemaTools.includes(expected), `toolSchemas should include ${expected}`);
    }
  } finally {
    restoreEnv();
  }
});

test("service_query_suggestion flags credential operations as mutating when admin auth is enabled", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });
  try {
    const { server } = buildServer();
    const { payload } = await invokeTool(server, "service_query_suggestion", {
      operationType: "credential"
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.data.summary.operationIsMutating, true);
    assert.equal(payload.data.summary.adminAuthorizationKeyRequired, true);
    const recommendedTools = payload.data.recommendedOrder.map((item) => item.tool);
    assert.ok(recommendedTools.includes("bea_credential_status"));
    assert.ok(recommendedTools.includes("bea_credential_set"));
  } finally {
    restoreEnv();
  }
});

test("service_list_endpoints returns the normalized inventory with provenance", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });
  try {
    const { server } = buildServer();
    const { payload } = await invokeTool(server, "service_list_endpoints");

    assert.equal(payload.ok, true);
    assert.ok(payload.data.provenance.documentationSnapshot.includes("docs/bea-api-user-guide.pdf"));
    assert.ok(payload.data.endpoints.length >= BEA_METHODS.length + BEA_DATASETS.length);
    assert.ok(payload.data.deprecatedDatasets.some((entry) => entry.name === "RegionalData"));
    assert.equal(payload.data.usageLimits.requestsPerMinute, 100);
  } finally {
    restoreEnv();
  }
});
