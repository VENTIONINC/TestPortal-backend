# Dev retrieval worker

The public HTTP API (PORT, default 3001) serves /api only. Its ALB health
check stays on /api/v2/status. The catalog and snapshots exist only on a
separate HTTPS listener in the same process, on TCP 8443 (TLS 1.2 or newer).
Allow inbound 8443 only from the Search worker security group on the task ENI.
Keep this port off the public load balancer. The listener binds all IPv4
interfaces, so network isolation depends on those rules.

## Backend configuration

Enable only in dev with both NODE_ENV=development and RETRIEVAL_ENV=dev.
Other environments start just the public API. When enabled the following
runtime secrets are required before the application can listen:

- RETRIEVAL_TLS_CERT: PEM server certificate followed by any intermediate
  certificates. Include the private backend DNS name in its subjectAltName.
- RETRIEVAL_TLS_KEY: matching PEM private key for this server only.
- RETRIEVAL_EXPORT_TOKEN: dedicated worker bearer token.

Inject PEM values with actual line breaks. Keep the CA signing key offline.
Replace certificates and restart the backend before expiry. The worker uses
BACKEND_ORIGIN=https://backend.dev.testportal.internal:8443 and
RETRIEVAL_CA_FILE pointing to its mounted public CA bundle. It validates the
certificate and hostname. This is server TLS with bearer authentication.
Send Authorization: Bearer <token> on each GET. Use a separate credential
for related queries. To rotate, stop the worker, replace the secret on both
sides, restart the backend, verify the old credential gets 401 and the new one
gets 200, then restart the worker for immediate reconciliation.

## Acceptance checks

From the worker network, GET /internal/v1/retrieval/projects over HTTPS with the
trusted CA must return 401 without a token and 200 with the worker credential.
Verify the worker rejects an untrusted CA and a mismatched hostname. Accessing
the same path on HTTP 3001 must return 404 even with valid authorization.
GET /api/v2/status returns 200 on HTTP and 404 on the export listener.

## Wire format

GET /internal/v1/retrieval/projects returns {"projectIds":[...]} ordered by UUID.
GET /internal/v1/retrieval/projects/{projectId}/snapshot returns 404 for an
unknown project and 400 for malformed UUIDs. Accept only 200 responses.

The UTF-8 NDJSON header is the benchmark v2 manifest with projectionVersion 1,
projectId, UTC snapshotTime, scenarioCount, sha256 and contentDigest. After its
LF, hash all remaining bytes including each record's LF using SHA-256, lowercase
hex. Both digests equal this hash because the serializer fixes field order,
orders records and suites by UUID and excludes the clock from records. Empty
projects have zero bytes after the header. Require each record's project to
match, unique scenario IDs, matching count and both digests before import.
See TestPortal-search/tests/backend.ndjson for a backend-generated example.
