import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { VaultService } from "../src/services/vault.js";
import { BeaCredentialStore } from "../src/services/beaCredentials.js";

// Opt-in integration test against a disposable Vault dev server.
// Set MCP_VAULT_TEST_ADDR and MCP_VAULT_TEST_TOKEN (for example from the
// vault service started by CI or `docker compose up vault`).
const vaultAddr = process.env.MCP_VAULT_TEST_ADDR;
const vaultToken = process.env.MCP_VAULT_TEST_TOKEN;

test("opt-in Vault integration covers BEA credential persistence, rotation, deletion, and isolation", {
  skip: !vaultAddr || !vaultToken
}, async () => {
  const suffix = randomBytes(5).toString("hex");
  const mcpServerName = `bea-mcp-test-${suffix}`;
  const vaultService = new VaultService({
    endpoint: vaultAddr,
    token: vaultToken,
    kvMount: process.env.MCP_VAULT_TEST_KV_MOUNT ?? "secret"
  });
  const store = new BeaCredentialStore({
    vaultService,
    mcpServerName,
    defaultScope: { tenantId: "default", principalType: "user", principalId: "default" }
  });

  const userIdA = `${randomBytes(16).toString("hex").slice(0, 32)}AAAA`.slice(0, 36).padEnd(36, "A");
  const userIdB = `${randomBytes(16).toString("hex").slice(0, 32)}BBBB`.slice(0, 36).padEnd(36, "B");
  const tenantA = { tenantId: "tenant-a", userId: "user-1" };
  const tenantB = { tenantId: "tenant-b", userId: "user-1" };

  try {
    // Create and persist.
    const created = await store.set(tenantA, { userId: userIdA, label: "integration" });
    assert.equal(created.action, "created");

    // Persistence across a fresh service instance (restart simulation).
    const restartedStore = new BeaCredentialStore({
      vaultService: new VaultService({
        endpoint: vaultAddr,
        token: vaultToken,
        kvMount: process.env.MCP_VAULT_TEST_KV_MOUNT ?? "secret"
      }),
      mcpServerName,
      defaultScope: { tenantId: "default", principalType: "user", principalId: "default" }
    });
    const resolved = await restartedStore.resolve(tenantA);
    assert.equal(resolved.userId, userIdA);
    assert.equal(resolved.source, "vault-scoped");

    // Tenant isolation.
    const other = await restartedStore.resolve(tenantB);
    assert.equal(other.source, null);

    // Rotation keeps metadata and changes fingerprint.
    const rotated = await restartedStore.rotate(tenantA, { userId: userIdB });
    assert.equal(rotated.action, "rotated");
    assert.equal(rotated.previousFingerprint, created.fingerprint);
    const afterRotate = await restartedStore.resolve(tenantA);
    assert.equal(afterRotate.userId, userIdB);

    // Redacted status.
    const status = await restartedStore.status(tenantA);
    assert.equal(status.configured, true);
    assert.equal(JSON.stringify(status).includes(userIdB), false);

    // Deletion.
    const deleted = await restartedStore.delete(tenantA);
    assert.equal(deleted.deleted, true);
    const gone = await restartedStore.resolve(tenantA);
    assert.equal(gone.source, null);
  } finally {
    await store.delete(tenantA).catch(() => undefined);
  }
});
