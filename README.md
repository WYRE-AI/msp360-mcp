# MSP360 MCP Server

MCP server for [MSP360](https://www.msp360.com/)'s Managed Backup Service API (formerly CloudBerry Lab) - companies, managed computers, backup plans, monitoring, and licenses, for AI assistants and the WYRE Conduit gateway.

## Deployment models

### Behind Conduit (supported)

Conduit runs msp360-mcp as a container sidecar and calls it through the Conduit gateway. The gateway signs every `/mcp` request with `X-Gateway-S2S`. Behind Conduit, `CONDUIT_S2S_SECRET` is the per-vendor key Conduit issues, not a shared master secret. This is the supported production path.

### Self-hosted Node container (supported, with S2S)

Set `MCP_TRANSPORT=http` and provide `CONDUIT_S2S_SECRET`. Use `AUTH_MODE=env` with `MSP360_USERNAME` and `MSP360_PASSWORD`, or use `AUTH_MODE=gateway` for per-request credentials. Every `/mcp` request must carry a valid `X-Gateway-S2S` header signed with `CONDUIT_S2S_SECRET`. When the secret is missing, the HTTP server refuses to start unless you set `MCP_ALLOW_INSECURE_DEV=1` for local development only.

Use `GET /health` for a health check (no credentials required).

### Self-hosted Cloudflare Worker

Not supported. This repo does not ship a Cloudflare Workers entry.

### Durable Objects

This repo does not ship a Durable Object entry.

## Authentication

Provide the Managed Backup Service provider-portal `UserName`/`Password` pair. This server exchanges it for a short-lived bearer token via `POST /api/Provider/Login` and caches it, re-authenticating automatically whenever the vendor rejects the cached token (HTTP 401) - callers only ever need to supply the long-lived username/password.

## Configuration

| Env var | Description |
|---|---|
| `MSP360_USERNAME` | MSP360 provider-portal username. |
| `MSP360_PASSWORD` | MSP360 provider-portal password. |
| `MCP_TRANSPORT` | `stdio` (default) or `http`. |
| `AUTH_MODE` | `env` (default, reads the vars above) or `gateway` (credentials arrive per-request via `X-MSP360-Username` / `X-MSP360-Password` headers, injected by the Conduit gateway). Unset or empty selects `env`. Other values prevent HTTP startup. |
| `CONDUIT_S2S_SECRET` | HTTP signing keys must be at least 32 characters after trimming whitespace. Known placeholders and shorter non-empty keys prevent startup even with `MCP_ALLOW_INSECURE_DEV=1`. |
| `MCP_ALLOW_INSECURE_DEV` | Set to `1` only for local development. With an empty or unset secret, HTTP skips signature checks and binds only to `127.0.0.1`, ignoring `MCP_HTTP_HOST`. With a real secret, signature checks remain required. |
| `LOG_LEVEL` | `debug` \| `info` (default) \| `warn` \| `error`. |

### Request limits

- HTTP request bodies are capped at 256 KiB (262144 bytes). After the `X-Gateway-S2S` check passes, a `Content-Length` above the cap returns 413 with a JSON-RPC error; bodies without `Content-Length` are capped by the MCP SDK transport. Missing or invalid signatures return 401 before the body size check.
- `tools/call` arguments are capped at 10,000 elements (every array item and object key at any depth). Larger inputs return an `isError` tool result and are never dispatched.

These limits address CVE-2026-111768 / GHSA-46jr-4wx8-v453 (memory exhaustion during validation) and GHSA-f897-62hf-6gxq (no request body / batch cap).

## Tools

### Companies
- `msp360_list_companies` - list companies (customer organizations) under this provider account.
- `msp360_get_company` - get a single company by ID.

### Computers
- `msp360_list_computers` - paginated list of managed computers (endpoints).
- `msp360_get_computer` - get a single computer by HID.

### Backup Plans
- `msp360_list_plans` - list backup/restore plans on a computer.
- `msp360_get_plan` - get a single plan by ID.
- `msp360_get_plan_info` - get status/info for a plan.
- `msp360_get_plan_history` - get run history for a plan, optionally filtered to a date.
- `msp360_start_plan` - start a backup run for a plan.
- `msp360_stop_plan` - stop a currently running backup for a plan.

### Monitoring
- `msp360_get_monitoring` - status data for the latest plan runs on all endpoints.
- `msp360_get_monitoring_for_user` - status data for the latest plan runs, filtered by user.

### Licenses
- `msp360_list_licenses` - list available licenses, optionally filtered to unassigned ones.
- `msp360_get_license` - get a single license by ID.

## Scope

This is a v1 / MVP surface covering the core "what's backed up and is it healthy" MSP workflow. Explicitly out of scope for now: Administrators, Billing, Builds, Packages, Destinations/Accounts (storage-provisioning config), Users/Authenticate, and License Grant/Release/Revoke (mutating license assignment) and computer authorization/de-authorization - these are provider/reseller-admin-console-level operations with real billing/access consequences, distinct from day-to-day MSP monitoring, and worth a deliberate separate decision later rather than bundling into v1.

## Development

```bash
npm install
npm run build
npm test
npm run lint   # tsc --noEmit
```

## Docker

Export the signing key and MSP360 credentials in your shell before running the container.

```bash
docker build -t msp360-mcp .
docker run -p 8080:8080 -e AUTH_MODE=env -e CONDUIT_S2S_SECRET -e MSP360_USERNAME -e MSP360_PASSWORD msp360-mcp
```

## Verifying the image

Release images on `ghcr.io/wyre-ai/msp360-mcp` are signed with
[cosign](https://docs.sigstore.dev/cosign/overview/) keyless signing (Sigstore,
GitHub OIDC) by the shared
[release workflow](https://github.com/WYRE-AI/reusable-workflows#verifying-the-image).
Releases published before signing was turned on are not signed.

**cosign v3 or later is required.** Images are signed with cosign v3, which uses
the new Sigstore bundle format; cosign v2 does not find the signature.

Resolve the tag to a digest, then verify the digest:

```bash
IMAGE=ghcr.io/wyre-ai/msp360-mcp
DIGEST=$(docker buildx imagetools inspect "$IMAGE:latest" --format '{{json .Manifest.Digest}}' | tr -d '"')

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp '^https://github\.com/WYRE-AI/reusable-workflows/\.github/workflows/mcp-server-release\.yml@.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository WYRE-AI/msp360-mcp \
  --certificate-github-workflow-ref refs/heads/main \
  --certificate-github-workflow-trigger push
```

Deploy by the `@sha256:...` digest, not a tag. Each release's workflow summary
prints the digest and this command with the values filled in.
