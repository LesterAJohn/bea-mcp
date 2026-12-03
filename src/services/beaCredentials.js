import { createHash } from "node:crypto";
import {
  normalizeAppName,
  normalizePrincipalIdForPath,
  normalizeTenantIdForPath,
  resolveTenantPrincipalScope
} from "../config/vaultAuthTokenIndex.js";
import { isValidBeaUserId } from "./beaService.js";

function fingerprintUserId(userId) {
  return createHash("sha256").update(String(userId)).digest("hex").slice(0, 12);
}

function notFound(error) {
  return Number(error?.statusCode ?? error?.response?.statusCode ?? error?.status) === 404;
}

export function getBeaCredentialPath(mcpServerName, scope = {}) {
  const resolved = resolveTenantPrincipalScope(scope);
  const principalSegment = resolved.principalType === "account" ? "accounts" : "users";
  return (
    `${normalizeAppName(mcpServerName)}/tenants/${normalizeTenantIdForPath(resolved.tenantId)}` +
    `/${principalSegment}/${normalizePrincipalIdForPath(resolved.principalId)}/service/bea/credential`
  );
}

/**
 * Vault-backed lifecycle for the BEA API UserID service credential.
 *
 * Secrets live only in Vault under the MCP_SERVER_NAME-derived namespace,
 * scoped by tenant and principal. Resolution for data calls:
 *   1. the authenticated tenant/principal's credential,
 *   2. the configured default tenant/principal's credential,
 *   3. the BEA_API_USER_ID environment fallback (development/single-user).
 * Raw UserID values are never returned by status/inspection methods.
 */
export class BeaCredentialStore {
  constructor({ vaultService, mcpServerName, defaultScope = {}, envUserId = "" }) {
    this.vaultService = vaultService;
    this.mcpServerName = mcpServerName;
    this.defaultScope = {
      tenantId: defaultScope.tenantId ?? "default",
      principalType: defaultScope.principalType ?? "user",
      principalId: defaultScope.principalId ?? "default"
    };
    this.envUserId = String(envUserId ?? "").trim();
  }

  pathFor(scope) {
    return getBeaCredentialPath(this.mcpServerName, scope);
  }

  assertValidUserId(userId) {
    if (!isValidBeaUserId(userId)) {
      throw Object.assign(
        new Error("userId must be the registered 36-character BEA UserID"),
        { status: 400 }
      );
    }
  }

  async read(scope) {
    try {
      return await this.vaultService.getSecret(this.pathFor(scope));
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  }

  async set(scope, { userId, label = "" }) {
    this.assertValidUserId(userId);
    const existing = await this.read(scope);
    const now = new Date().toISOString();
    const entry = {
      userId: String(userId).trim(),
      label: String(label ?? "").slice(0, 256),
      fingerprint: fingerprintUserId(String(userId).trim()),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      rotatedAt: existing ? now : null,
      previousFingerprint: existing?.fingerprint ?? null
    };
    await this.vaultService.setSecret(this.pathFor(scope), entry);
    return this.describe(entry, existing ? "rotated" : "created");
  }

  async rotate(scope, { userId, label }) {
    const existing = await this.read(scope);
    if (!existing) {
      throw Object.assign(
        new Error("No BEA credential exists for this scope; use bea_credential_set first"),
        { status: 404 }
      );
    }
    this.assertValidUserId(userId);
    if (String(userId).trim() === existing.userId) {
      throw Object.assign(
        new Error("Rotation requires a different BEA UserID"),
        { status: 400 }
      );
    }
    const now = new Date().toISOString();
    const entry = {
      userId: String(userId).trim(),
      label: label !== undefined ? String(label ?? "").slice(0, 256) : existing.label ?? "",
      fingerprint: fingerprintUserId(String(userId).trim()),
      createdAt: existing.createdAt ?? now,
      updatedAt: now,
      rotatedAt: now,
      previousFingerprint: existing.fingerprint ?? null
    };
    await this.vaultService.setSecret(this.pathFor(scope), entry);
    return this.describe(entry, "rotated");
  }

  async delete(scope) {
    const existing = await this.read(scope);
    if (!existing) {
      throw Object.assign(
        new Error("No BEA credential exists for this scope"),
        { status: 404 }
      );
    }
    await this.vaultService.deleteSecret(this.pathFor(scope));
    return { deleted: true, path: this.pathFor(scope) };
  }

  /** Redacted metadata only; never includes the stored UserID. */
  describe(entry, action = undefined) {
    if (!entry) return { configured: false };
    return {
      configured: true,
      ...(action ? { action } : {}),
      label: entry.label ?? "",
      fingerprint: entry.fingerprint ?? null,
      previousFingerprint: entry.previousFingerprint ?? null,
      createdAt: entry.createdAt ?? null,
      updatedAt: entry.updatedAt ?? null,
      rotatedAt: entry.rotatedAt ?? null,
      userIdLength: entry.userId ? String(entry.userId).length : 0
    };
  }

  async status(scope) {
    const scoped = await this.read(scope);
    if (scoped) {
      return { source: "vault-scoped", path: this.pathFor(scope), ...this.describe(scoped) };
    }
    const resolvedDefault = await this.read(this.defaultScope);
    if (resolvedDefault) {
      return {
        source: "vault-default",
        path: this.pathFor(this.defaultScope),
        fallback: true,
        ...this.describe(resolvedDefault)
      };
    }
    if (this.envUserId) {
      return {
        source: "env",
        fallback: true,
        configured: true,
        fingerprint: fingerprintUserId(this.envUserId),
        userIdLength: this.envUserId.length
      };
    }
    return { source: null, configured: false };
  }

  /**
   * Resolve the effective UserID for an upstream call. Returns
   * { userId, source } where source is vault-scoped | vault-default | env,
   * or { userId: "", source: null } when nothing is configured.
   */
  async resolve(scope) {
    const scoped = await this.read(scope);
    if (scoped?.userId) return { userId: scoped.userId, source: "vault-scoped" };
    const fallback = await this.read(this.defaultScope);
    if (fallback?.userId) return { userId: fallback.userId, source: "vault-default" };
    if (this.envUserId) return { userId: this.envUserId, source: "env" };
    return { userId: "", source: null };
  }
}
