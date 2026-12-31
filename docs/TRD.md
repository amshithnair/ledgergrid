# LEDGERGRID — Technical Requirements Document
**Version:** 1.0 | **Date:** 31 December 2026 | **Companion:** LEDGERGRID-PRD.md

## 1. Architecture decision
Start as a Go modular monorepo with separately executable API, worker, publisher and reconciliation commands. Shared domain modules and a single PostgreSQL source of truth reduce distributed transaction complexity. Event streaming is a real asynchronous boundary, not a fake in-memory queue. Add services only when justified by load or isolation. Synthetic business data only.

### Reference stack
| Layer | Technology | Role / phase |
|---|---|---|
| Language/API | Go, Gin | Core P0 |
| Database | PostgreSQL 16, pgx v5, SQL migrations (goose) | Durable transactions, locking, constraints P0 |
| Streaming | Apache Kafka (KRaft, single-node local), franz-go | Keyed command stream and consumer groups P0 |
| Cache | Redis | Optional read cache/rate limiting P1; never source of truth |
| UI | React, TypeScript, Vite, Tailwind CSS | Operations dashboard P1 |
| Contracts | OpenAPI 3.1, JSON Schema, versioned JSON event envelope | Interfaces P0 |
| Containers | Docker, Docker Compose v2 | Local reproducibility P0 |
| Testing | Go testing, race detector, real PostgreSQL/Kafka integration, k6 | Correctness and load P0/P1 |
| Telemetry | Prometheus, Grafana, Alertmanager, OpenTelemetry SDK/Collector | Business SLIs, logs, traces P1 |
| Security | Scoped opaque dev tokens initially; OIDC/RBAC later, TLS, secret management | Local auth, cloud hardening |
| CI/CD | Jenkins declarative pipeline, container registry, Trivy | Tests, scans and publishing P2 |
| Kubernetes | K3s/kind, Helm, Argo CD; progressive delivery later | Local platform and GitOps P2 |
| Cloud/IaC | GCP, Terraform (remote state only after approval), Artifact Registry; GKE optional | Isolated later sandbox P2 |
| Recovery | pg_dump/restore initially; PostgreSQL WAL/PITR and object storage later | Verified RPO/RTO P1/P2 |
| Logging | Go slog JSON + trace IDs; optional Loki | Evidence P0/P1 |

Choose compatible maintained versions from official docs when implementing. Pin image tags and dependency versions in lockfiles; do not use floating latest tags. Use a local single broker for development, not a claim of high availability. No cloud deployment, billing or registry push without explicit approval.

## 2. Component and data flow
```mermaid
flowchart LR
  S[Simulator / independent manifests] --> API[Go API]
  UI[React operations console] --> API
  API -->|atomic command + outbox| PG[(PostgreSQL)]
  P[Outbox publisher] -->|claim or lease rows| PG
  P -->|key loan ID| K[(Kafka)]
  K --> W[Go worker]
  W -->|atomic state + journal + audit| PG
  W -->|commit offset after DB outcome| K
  R[Reconciler] --> PG
  OP[Authorized replay API] --> PG
  PG -->|retry / DLQ outbox| P
  API --> M[Prometheus / OTel]
  W --> M
  P --> M
  R --> M
  M --> G[Grafana / alerting]
```

### Processing sequence
1. API validates syntactic envelope, authenticates role and canonicalizes semantic payload. INSERT command and outbox in one PostgreSQL transaction. RETURN 202 and event ID only after commit. Repeat (source, idempotency_key) with same hash returns original receipt; different hash => 409.
2. Publisher claims due rows with a short committed lease (FOR UPDATE SKIP LOCKED); publishes to ledgergrid.commands.v1, waits broker acknowledgement, then marks published. Crash in between can send duplicates, expected. Expired leases reclaimed. Keep durable history.
3. Worker consumes keyed by loan_id, validates schema and business rules. Begin transaction, reserve event via unique processed_event ID, lock loan row FOR UPDATE (create/acquire atomically), validate aggregate version/transition, and apply event. For financial events, reserve unique (source,event_type,business_ref) with business payload hash and insert balanced journal transaction + entries. Update loan state/version, audit and event completion atomically.
4. Commit DB first, then offset. One consumer may process a partition serially; do not commit later offsets beyond uncompleted earlier ones. On redelivery, existing successful event is a no-op. Duplicate business reference with identical semantic intent is recorded as duplicate/no-op; different amount/loan/currency is an explicit conflict, not silently accepted.
5. Invalid permanent events are durably rejected with reason and audit. Transient application failure uses bounded retry with due_at, attempt count, exponential delay+jitter; persist retry schedule/outbox before offset commitment. A DB outage prevents any offset commit; pause/backoff and retry. After exhaustion persist terminal DLQ state and DLQ outbox atomically. Replay only eligible failed/dead-lettered events, audited, same event ID, with concurrency guard. Never delete deduplication history or let replay create an additional financial effect.
6. Out-of-order commands: Kafka key is loan ID, but ordering across producers and retries is not guaranteed. State/version validation rejects stale/conflicting events; unmet predecessor may be retried with a strict cap. Do not rely solely on partition ordering for correctness.

## 3. Domain model and accounting
MVP single-currency loan, synthetic data; no interest or fees. Amounts int64 minor units; external JSON accepts bounded integer, UI must not round large values (use string or BigInt for large values). Require positive amounts, ISO-style currency code validation against MVP allowlist; use checked arithmetic before persistence.

| Event type | Precondition | Result | Accounting |
|---|---|---|---|
| LOAN_ACQUIRED | No existing loan | ACQUIRED, principal specified | None |
| LOAN_APPROVED | ACQUIRED | APPROVED | None |
| LOAN_FUNDED | APPROVED, amount = approved principal | FUNDED, outstanding = principal | Debit LoanReceivable, credit CashClearing |
| REPAYMENT_POSTED | FUNDED; amount ≤ outstanding | outstanding decreases; CLOSED at 0 | Debit CashClearing, credit LoanReceivable |
| LOAN_CLOSED | Optional explicit closure only when outstanding=0 | Audited closure/no-op if already closed | None |

Journal is double-entry simplified simulation. CashClearing is a synthetic account, not a bank balance. Entries share currency and positive minor-unit value; debit and credit totals must match. Validate inside same transaction and enforce via deferred database constraint trigger/controlled stored procedure or equivalent transaction validation. Use DB constraints for status, amount bounds, currencies and uniqueness. Never modify committed postings. Corrections/reversals are future explicit linked events.

## 4. Suggested PostgreSQL schema
| Table | Key fields and constraints |
|---|---|
| loans | loan_id UUID PK, currency, principal_minor BIGINT >0, outstanding_minor BIGINT ≥0 and ≤principal, status, version, timestamps |
| commands | event_id UUID PK, source, idempotency_key, payload_hash, loan_id, type, business_ref, expected_version nullable, payload JSONB, status, attempts, reason, timestamps; UNIQUE(source,idempotency_key) |
| outbox | id UUID PK, event_id FK, topic, key, payload, publish_state, attempts, next_attempt_at, lease_until, published_at; indexed due rows |
| processed_events | event_id PK, outcome, processed_at; inserted only for terminal applied/no-op/rejected results; retry/DLQ bookkeeping stays in commands |
| business_operations | source, event_type, business_ref, semantic_hash, event_id; composite UNIQUE |
| journal_transactions | journal_id UUID PK, event_id UNIQUE, loan_id, source, event_type, business_ref, currency, created_at |
| journal_entries | entry_id PK, journal_id FK, account, side DEBIT/CREDIT, amount_minor >0, currency |
| expected_batches | batch_id UUID PK, source, manifest_hash, received_at, status; immutable imported manifest |
| expected_records | batch_id FK, external_ref, loan_id, type, amount_minor, currency; UNIQUE(batch_id, external_ref) |
| reconciliation_runs | run_id PK, batch_id, as_of, status, counts, created_at |
| reconciliation_exceptions | exception_id PK, run_id FK, external_ref, category, expected/observed minor amounts, currency, status, resolution_reason |
| audit_events | audit_seq BIGINT, actor, event_id, action, timestamp, canonical_body, prev_hash, hash, chain_id; unique chain_id + sequence |
| audit_heads | chain_id PK, last_seq, last_hash; lock row to serialize each chain |
| replay_requests | id UUID PK, event_id, reason, nullable request_id and actor, created_at; the replay and its audit append share one transaction |

Use UTC timestamptz, foreign keys, indexes on status/due dates, loan ID, business ref and batch. Audit chain hash SHA-256(prev_hash + deterministic length-delimited canonical event), fixed canonical serialization version. Explicit genesis; verify complete sequence. Separate least-privileged runtime and migration roles; revoke UPDATE/DELETE on journal and audit from ordinary app roles. Document privileged admin limitations.

## 5. API contracts
Prefix /api/v1; application/json; structured errors {code,message,request_id}; cursor pagination capped at 100 records per response. Successful responses have typed schemas in [OpenAPI](../api/openapi.yaml), and `node scripts/check-openapi.mjs` checks references and response coverage. Authentication: scoped local bearer tokens; reads require an authenticated token, event submission requires WRITER, and replay/reconciliation mutations require OPERATOR. Named operator tokens identify configured accounts. Replay reason and request ID are persisted and included in the hash-chained audit detail. The fallback token is shared and cannot identify an individual. No financial data from real institutions.

| Method | Route | Behavior |
|---|---|---|
| POST | /events | Idempotency-Key + event body; 202 durable receipt; 409 conflict; 422 invalid domain fields |
| GET | /events/{event_id} | status, attempts, reason, timestamps |
| GET | /events | Filter status,type,loan_id and paginate |
| GET | /loans/{loan_id} | Loan state, outstanding, version |
| GET | /loans | Filter/paginate portfolio |
| GET | /loans/{loan_id}/journal | Read-only entries plus balance-check result |
| POST | /reconciliation/batches | Import independent manifest, validate schema/unique refs |
| POST | /reconciliation/runs | Request batch run against stable snapshot/watermark |
| GET | /reconciliation/runs/{run_id} | Counts and exceptions |
| POST | /events/{event_id}/replay | Operator role, mandatory reason, 202 if eligible; 409 otherwise |
| GET | /audit | Filter by event/loan, bounded pagination |
| GET | /audit/verify | Chain verification result and last verified sequence |
| GET | /health/live | Process liveness |
| GET | /health/ready | API DB readiness; worker broker + DB readiness; publisher separately reports broker availability |
| GET | /metrics | Prometheus scrape; internal only |

Example intake:
```json
{
  "event_id": "57a98a84-9465-4c04-8dad-947dcbe981cf",
  "schema_version": 1,
  "source": "synthetic-servicer-a",
  "event_type": "REPAYMENT_POSTED",
  "loan_id": "f8c30110-8f64-4bad-9387-80b2967d32af",
  "business_ref": "PAY-000123",
  "currency": "INR",
  "amount_minor": 250000,
  "expected_version": 3,
  "occurred_at": "2026-12-31T06:00:00Z"
}
```
Header Idempotency-Key: payment-000123. Example response 202:
```json
{"event_id":"57a98a84-9465-4c04-8dad-947dcbe981cf","status":"ACCEPTED"}
```
Distinguish correlation_id and traceparent from idempotency and business refs; never put high-cardinality event IDs into Prometheus labels. Preserve event ID on retries.

## 6. Kafka topology and delivery
- ledgergrid.commands.v1 (key loan_id), ledgergrid.dlq.v1 (key loan_id); optional ledgergrid.domain-events.v1 after core.
- Versioned envelopes with event ID, schema version, loan ID, source, type, occurred_at, payload hash and trace metadata. Immutable original body; retry metadata separate.
- Start one partition for deterministic demo, document safe partition scaling and consumer rebalances.
- Producer acknowledgements configured for durability appropriate to cluster; explicit offset commits after DB outcome. No claim of transport exactly-once.
- Retention sized for disposable lab; PostgreSQL is authoritative. Outbox and retry workers use bounded batches and lease reclamation; inspect lag and oldest unpublished age.

## 7. Reconciliation
Expected records are imported from a separate simulator-generated manifest representing expected external funding/repayment instructions, not generated from the processed ledger. Match by scoped business reference, type and currency; compare exact minor units. Run against a repeatable-read snapshot with documented cutoff; track accepted-but-pending separately from genuinely missing. Classify missing, unexpected, amount mismatch, currency/type mismatch, conflict/duplicate attempt (from intake evidence). Overlapping or repeated runs are immutable snapshots, not edits; after replay, rerun to measure resolution. Exclude unrecognized records only with explicit rules.

## 8. Observability and operations
Metric examples:
- ledgergrid_events_accepted_total{type}, ledgergrid_events_terminal_total{type,outcome}
- ledgergrid_processing_seconds histogram{type}, ledgergrid_end_to_end_seconds histogram
- ledgergrid_outbox_pending, ledgergrid_outbox_oldest_age_seconds, ledgergrid_consumer_lag
- ledgergrid_reconciliation_exceptions{category}, ledgergrid_audit_verification_failures_total
- ledgergrid_retries_total{reason_class}, ledgergrid_replays_total{outcome}
- ledgergrid_journal_invariant_violations_total (target always zero)

Use bounded labels, structured logs with request/event/trace IDs and redaction. The current implementation has request IDs but does not yet propagate OpenTelemetry trace context or measure consumer-group lag directly from Kafka offsets. Track SLO via cohort of valid accepted commands due within 60s; measure completions on deadline, not just successful requests. Dashboard: event throughput, success and latency, backlog age, exceptions, last verified audit, retry/dead-letter count, experimental incident timeline. Grafana provisioning checked in. Alerts for stalled outbox, aged pending, reconciliation mismatch, DLQ growth, invariant failure; actionable runbooks. Never invent metrics or label fixtures as production.

## 9. Repo layout
```
ledgergrid/
  cmd/{api,worker,publisher,reconciler,simulator}/
  internal/{domain,app,store,broker,outbox,audit,reconcile,observability,config,httpapi}/
  migrations/
  api/{openapi.yaml,schemas/}
  test/{integration,fixtures,scenarios}/
  scripts/{smoke.sh,smoke.ps1,seed,backup,restore}/
  docs/{PRD.md,TRD.md,adr,runbooks,experiments}/
  deploy/{compose,monitoring,helm,terraform/gcp,argocd}/
  web/
  Dockerfile  compose.yaml  .env.example  Jenkinsfile
  go.mod  go.sum  Makefile  README.md  .gitignore
```

## 10. Local development and deployment
First verify git, Go, Docker, Compose, Node/npm and WSL as relevant. Build local Linux containers on Windows through Docker Desktop/WSL2 or Ubuntu. Compose starts PostgreSQL, Kafka (KRaft), migration job, API, publisher, worker and reconciler; bind API to localhost, internal DB/Kafka only unless explicit dev profile. Configure health checks, Kafka listener addresses, persistent named volumes and dependency readiness. Example commands to implement and document:
```sh
cp .env.example .env
docker compose up -d --build
docker compose ps
go test ./...
go test -tags=integration ./test/integration/...
./scripts/smoke.sh
```
Also provide PowerShell equivalent and scripts. No default password beyond clearly documented disposable local setup; env excluded from Git. Never remove existing data with down -v without explicit authorization.

Later: Jenkins validates Go/race/integration, frontend, scan and build immutable images; Helm local K3s; Argo CD reconciles pinned manifests; readiness/rollback and release smoke tests. Terraform fmt/validate/plan, isolated GCP environment, least privilege, budget estimates and explicit apply gate; no implicit apply. Use backups, restore on disposable target, verify journal and manifest correctness before claiming RPO/RTO.

## 11. Test matrix and engineering proof
- Unit: state transitions, money overflow, journal balance, hash canonicalization, retry policy, schema validation.
- Real DB integration: migration clean install, rollback atomicity, concurrent funds/repayments, uniqueness, audit sequence, manifest exceptions.
- Broker integration: repeated publish, redelivery, worker restart after commit before ack, publisher lease expiry, broker unavailable then recovered, stale/out-of-order command, DLQ/replay.
- End-to-end: seed acquisition → approval → funding → multiple repayments → closure; compare independent expected manifest, query audit and ledger; assert zero duplicates and balanced postings.
- Controlled faults only against own disposable lab: stop worker, pause broker, restart DB, injected transaction error. Verify failed progress is visible and recovery does not duplicate/loss committed state.
- Load: baseline 10 events/s, then ramp with k6. Save exact seed, duration, environment, counts, p50/p95/p99, error rate, queue lag, recovery duration. Measure only; no fabricated benchmarks.
- Security: input limits, invalid auth/role replay, secret scan, no PII, update/delete denied for runtime journal role, dependency checks.
- Acceptance: clean clone setup + real tests pass, README step-by-step, unverified components clearly flagged. If Docker unavailable, run available Go/DB tests and mark broker/Compose verification pending; no substitute in-memory test presented as real integration.
