# Changelog

## 0.1.0

Initial release of `bea-mcp`, generated from
[LesterAJohn/skeleton-mcp](https://github.com/LesterAJohn/skeleton-mcp)
at commit `bfbf26a6939a3c3c387a34bd2461f1bb5d0b8eec` (standalone mode).

### Added

- BEA data API adapter (`src/services/beaService.js`): host-locked
  single-endpoint client with UserID injection/redaction, BEA error
  envelope mapping, bounded 429 retries honoring `RETRY-AFTER`, and
  explicit timeouts.
- Normalized, reviewed BEA operation inventory
  (`src/services/beaOperations.js`) grounded in the committed official
  user guide snapshot in `docs/`, plus reproducible inventory artifacts
  (`npm run inventory:generate` / `npm run inventory:check`) in
  `inventory/`.
- Dedicated MCP tools for every documented BEA operation: the five API
  methods (`bea_get_dataset_list`, `bea_get_parameter_list`,
  `bea_get_parameter_values`, `bea_get_parameter_values_filtered`,
  `bea_get_data`) and twelve typed per-dataset `GetData` tools, plus a
  generic host-locked `bea_request`.
- Vault-held BEA UserID service credential with tenant/principal
  scoping and lifecycle tools: `bea_credential_set`,
  `bea_credential_rotate`, `bea_credential_delete`,
  `bea_credential_status` (redacted metadata only), with
  scoped → default-scope → `BEA_API_USER_ID` resolution.
- BEA-oriented discovery/suggestion tools (`service_list_endpoints`
  with provenance/limits/deprecations, `service_query_suggestion`).
- CI with disposable Postgres/Vault integration enforcement and a
  version-controlled pre-push hook (`npm run hooks:install`).

### Fixed (relative to the skeleton source commit)

- Legacy `APP_NAME` config migration: copy `NULL` legacy `updated_at`
  values as `NOW()` instead of violating the namespaced config table's
  `NOT NULL` constraint (surfaced by the live Postgres integration
  test in CI).

### Preserved from the skeleton

- Multi-user/tenant identity, Vault secret persistence, Postgres
  configuration persistence, dual stdio/HTTP transports, HTTP auth
  modes (token/oauth2/both), Vault multi-user token index with
  default-user fallback, bearer/OAuth token seeding (CLI + MCP tools),
  Vault token lifecycle tools, Vault Agent integration and runtime
  resolution, rotation-time configuration, Raft persistence, managed
  unseal key flow and `vault-unseal-key-init` ordering, app-only
  external deployment mode, `MCP_SERVER_NAME` namespace derivation
  (with legacy `APP_NAME` migration), LangGraph agent runtime, A2A,
  deployment-time agent configuration tools, and pg-boss scheduling.
