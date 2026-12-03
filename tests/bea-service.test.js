import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { BeaServiceClient, isValidBeaUserId, redactBeaUserId } from "../src/services/beaService.js";
import { BeaCredentialStore, getBeaCredentialPath } from "../src/services/beaCredentials.js";

const VALID_USER_ID = "ABCD1234-ABCD-1234-ABCD-1234ABCD5678";
const OTHER_USER_ID = "EFGH5678-EFGH-5678-EFGH-5678EFGH1234";

function startMockBea(handler) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      requests.push({ url, params: Object.fromEntries(url.searchParams.entries()) });
      handler({ req, res, url, count: requests.length });
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({
        server,
        requests,
        baseUrl: `http://127.0.0.1:${server.address().port}/api/data`,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

function jsonResponse(res, body, status = 200, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

test("isValidBeaUserId enforces the documented 36-character key shape", () => {
  assert.equal(isValidBeaUserId(VALID_USER_ID), true);
  assert.equal(isValidBeaUserId("short"), false);
  assert.equal(isValidBeaUserId("!".repeat(36)), false);
  assert.equal(isValidBeaUserId(`${VALID_USER_ID}0`), false);
});

test("redactBeaUserId masks credentials in URLs and messages", () => {
  const input = `https://apps.bea.gov/api/data?UserID=${VALID_USER_ID}&method=GetData`;
  const output = redactBeaUserId(input);
  assert.equal(output.includes(VALID_USER_ID), false);
  assert.ok(output.includes("UserID=REDACTED"));
});

test("request injects the resolved UserID, uses GET, and redacts the returned URL", async (t) => {
  const mock = await startMockBea(({ req, res }) => {
    assert.equal(req.method, "GET");
    jsonResponse(res, { BEAAPI: { Results: { Dataset: [] } } });
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl });
  const result = await client.getDataSetList({ userId: VALID_USER_ID });

  assert.equal(mock.requests[0].params.UserID, VALID_USER_ID);
  assert.equal(mock.requests[0].params.method, "GetDataSetList");
  assert.equal(mock.requests[0].params.ResultFormat, "JSON");
  assert.equal(result.credentialConfigured, true);
  assert.equal(result.url.includes(VALID_USER_ID), false);
  assert.ok(result.url.includes("UserID=REDACTED"));
  assert.equal(JSON.stringify(result).includes(VALID_USER_ID), false);
});

test("request rejects unknown methods and caller-supplied UserID/method params", async () => {
  const client = new BeaServiceClient({ baseUrl: "http://127.0.0.1:9/api/data" });

  await assert.rejects(client.request({ method: "DeleteEverything" }), { status: 400 });
  await assert.rejects(
    client.request({ method: "GetData", params: { UserID: VALID_USER_ID } }),
    { status: 400 }
  );
  await assert.rejects(
    client.request({ method: "GetData", params: { userid: VALID_USER_ID } }),
    { status: 400 }
  );
  await assert.rejects(
    client.request({ method: "GetData", params: { method: "GetDataSetList" } }),
    { status: 400 }
  );
});

test("BEA error envelopes raise typed errors with redacted messages", async (t) => {
  const mock = await startMockBea(({ res }) => {
    jsonResponse(res, {
      BEAAPI: {
        Results: {
          Error: {
            APIErrorCode: "1",
            APIErrorDescription: `Invalid API UserId for UserID=${VALID_USER_ID}`
          }
        }
      }
    });
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl });
  await assert.rejects(
    client.getData({ datasetName: "NIPA", parameters: { TableName: "T10101" }, userId: VALID_USER_ID }),
    (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.beaErrorCode, 1);
      assert.equal(error.message.includes(VALID_USER_ID), false);
      return true;
    }
  );
});

test("dataset errors map to 400 with the documented code", async (t) => {
  const mock = await startMockBea(({ res }) => {
    jsonResponse(res, {
      BEAAPI: {
        Results: {
          Error: {
            APIErrorCode: "204",
            APIErrorDescription: "No data was returned",
            ErrorDetail: { Description: "Invalid year requested" }
          }
        }
      }
    });
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl });
  await assert.rejects(
    client.getData({ datasetName: "GDPbyIndustry", parameters: {}, userId: VALID_USER_ID }),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.beaErrorCode, 204);
      assert.match(error.message, /Invalid year requested/);
      return true;
    }
  );
});

test("429 throttling is retried a bounded number of times honoring RETRY-AFTER", async (t) => {
  const mock = await startMockBea(({ res, count }) => {
    if (count < 3) {
      res.writeHead(429, { "retry-after": "0" });
      res.end();
      return;
    }
    jsonResponse(res, { BEAAPI: { Results: { Data: [] } } });
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl, maxRetries: 2 });
  const result = await client.getData({
    datasetName: "Regional",
    parameters: { TableName: "CAINC1", LineCode: "3", GeoFips: "DE" },
    userId: VALID_USER_ID
  });
  assert.equal(result.retries, 2);
  assert.equal(mock.requests.length, 3);
});

test("429 throttling surfaces a 429 error when retries are exhausted", async (t) => {
  const mock = await startMockBea(({ res }) => {
    res.writeHead(429, { "retry-after": "0" });
    res.end();
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl, maxRetries: 1 });
  await assert.rejects(client.getDataSetList({ userId: VALID_USER_ID }), { status: 429 });
  assert.equal(mock.requests.length, 2);
});

test("requests time out with a 504 classification", async (t) => {
  const mock = await startMockBea(() => {
    // Never respond.
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl, timeoutMs: 100 });
  await assert.rejects(client.getDataSetList({ userId: VALID_USER_ID }), { status: 504 });
});

test("healthCheck reports reachable-but-unauthenticated on API error 1", async (t) => {
  const mock = await startMockBea(({ res }) => {
    jsonResponse(res, {
      BEAAPI: { Results: { Error: { APIErrorCode: "1", APIErrorDescription: "Invalid API UserId" } } }
    });
  });
  t.after(() => mock.close());

  const client = new BeaServiceClient({ baseUrl: mock.baseUrl });
  const health = await client.healthCheck();
  assert.equal(health.reachable, true);
  assert.equal(health.authenticated, false);
});

test("constructor validates base URL, result format, and env UserID", () => {
  assert.throws(() => new BeaServiceClient({ baseUrl: "ftp://apps.bea.gov" }));
  assert.throws(() => new BeaServiceClient({ baseUrl: "https://apps.bea.gov/api/data", resultFormat: "CSV" }));
  assert.throws(() => new BeaServiceClient({ baseUrl: "https://apps.bea.gov/api/data", userId: "not-a-key" }));
  const client = new BeaServiceClient({ baseUrl: "https://apps.bea.gov/api/data", userId: VALID_USER_ID });
  assert.equal(client.getConnectionInfo().envUserIdConfigured, true);
  assert.equal(JSON.stringify(client.getConnectionInfo()).includes(VALID_USER_ID), false);
});

function createVaultMock() {
  const secrets = new Map();
  return {
    secrets,
    async getSecret(path) {
      if (!secrets.has(path)) throw Object.assign(new Error("not found"), { statusCode: 404 });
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

test("credential paths derive from MCP_SERVER_NAME and tenant/principal scope", () => {
  assert.equal(
    getBeaCredentialPath("bea-mcp", { tenantId: "Tenant-A", userId: "User-1" }),
    "bea-mcp/tenants/tenant-a/users/user-1/service/bea/credential"
  );
  assert.equal(
    getBeaCredentialPath("bea-mcp", { tenantId: "Tenant-A", accountId: "Acct-1" }),
    "bea-mcp/tenants/tenant-a/accounts/acct-1/service/bea/credential"
  );
});

test("credential store isolates tenants and resolves with documented fallback order", async () => {
  const vault = createVaultMock();
  const store = new BeaCredentialStore({
    vaultService: vault,
    mcpServerName: "bea-mcp",
    defaultScope: { tenantId: "default", principalType: "user", principalId: "default" },
    envUserId: ""
  });

  const tenantA = { tenantId: "tenant-a", userId: "user-1" };
  const tenantB = { tenantId: "tenant-b", userId: "user-1" };

  await store.set(tenantA, { userId: VALID_USER_ID, label: "a" });

  const resolvedA = await store.resolve(tenantA);
  assert.equal(resolvedA.userId, VALID_USER_ID);
  assert.equal(resolvedA.source, "vault-scoped");

  // Cross-tenant isolation: tenant B must not see tenant A's credential.
  const resolvedB = await store.resolve(tenantB);
  assert.equal(resolvedB.userId, "");
  assert.equal(resolvedB.source, null);

  // Default-scope fallback.
  await store.set({ tenantId: "default", userId: "default" }, { userId: OTHER_USER_ID });
  const fallbackB = await store.resolve(tenantB);
  assert.equal(fallbackB.userId, OTHER_USER_ID);
  assert.equal(fallbackB.source, "vault-default");

  // Environment fallback when Vault holds nothing.
  const envStore = new BeaCredentialStore({
    vaultService: createVaultMock(),
    mcpServerName: "bea-mcp",
    envUserId: VALID_USER_ID
  });
  const envResolved = await envStore.resolve(tenantB);
  assert.equal(envResolved.source, "env");
});

test("credential store status and lifecycle metadata are redacted", async () => {
  const vault = createVaultMock();
  const store = new BeaCredentialStore({
    vaultService: vault,
    mcpServerName: "bea-mcp",
    defaultScope: { tenantId: "default", principalType: "user", principalId: "default" }
  });
  const scope = { tenantId: "default", userId: "default" };

  const created = await store.set(scope, { userId: VALID_USER_ID, label: "primary" });
  assert.equal(created.action, "created");
  assert.equal(JSON.stringify(created).includes(VALID_USER_ID), false);

  const status = await store.status(scope);
  assert.equal(status.configured, true);
  assert.equal(status.source, "vault-scoped");
  assert.equal(JSON.stringify(status).includes(VALID_USER_ID), false);

  const rotated = await store.rotate(scope, { userId: OTHER_USER_ID });
  assert.equal(rotated.action, "rotated");
  assert.equal(rotated.previousFingerprint, created.fingerprint);

  await assert.rejects(store.rotate(scope, { userId: OTHER_USER_ID }), { status: 400 });

  const deletion = await store.delete(scope);
  assert.equal(deletion.deleted, true);
  await assert.rejects(store.delete(scope), { status: 404 });
  const statusAfter = await store.status(scope);
  assert.equal(statusAfter.configured, false);
});
