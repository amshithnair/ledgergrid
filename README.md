# LEDGERGRID

[Manual AWS pilot setup](docs/runbooks/aws.md) · [EKS values template](deploy/aws/example.yaml) · [Backups and alerts](deploy/aws/recovery.yaml)

**What happens if a worker records a repayment and crashes before it acknowledges Kafka?** LEDGERGRID lets you reproduce that failure window, inspect the redelivery, and verify that the loan balance and journal changed only once.

The lab runs a synthetic loan from acquisition through final repayment. PostgreSQL records financial effects, Kafka delivers commands, and an optional Temporal workflow coordinates the lifecycle. An independent manifest tells you whether the journal contains what you expected.

[Quick start](#quick-start) · [Architecture](#architecture) · [Temporal](#temporal) · [Console](#operations-console) · [Experiments](#reliability-experiments) · [API contract](api/openapi.yaml)

> **Local development only.** Use synthetic data. This project handles no real funds or personal information and has no affiliation with a financial institution. Keep the services on a trusted host.

## Quick start

Use Docker Desktop with Linux containers or Docker Engine with Compose v2+, and Node.js 22. The [Go module](go.mod) specifies Go 1.26.12 for host-side tests and the Temporal worker. The core services build inside Docker.

Run these commands from the repository root in PowerShell or an Ubuntu shell.

**1. Generate local credentials once.** Skip this step if you already have a `.env` file. Keep it with its database volume. The script refuses to overwrite an existing file.

```sh
node scripts/init.mjs
```

**2. Start the core.** The API, migration job, publisher, and worker share one image.

```sh
docker compose build api
docker compose up -d --no-build --wait
docker compose ps -a
```

The migration job should exit with code 0. PostgreSQL, Kafka, the API, publisher, and worker should report healthy. Check [API readiness](http://127.0.0.1:18080/health/ready) for HTTP 200. An empty response body is expected.

**3. Run a loan through the system.**

```sh
node scripts/smoke.mjs --recovery
```

The script prints a seed and loan ID. Save the ID to find the loan in the console. A successful run shows the following.

| Check | Expected result |
| --- | --- |
| Loan | `CLOSED` with zero principal outstanding |
| Journal | Three transactions and six balanced legs |
| Clean manifest | Three matches and zero exceptions |
| Deliberately incorrect manifest | `AMOUNT`, `CURRENCY`, `MISSING`, `UNEXPECTED` |
| Audit chain | `valid: true` |
| Recovery | `DLQ replay applied once` |

The four discrepancies are intentional. The recovery case submits funding before its prerequisites, waits for retry exhaustion, then supplies the missing events and requests an authorized replay.

For a shorter run, omit `--recovery` or use `./scripts/smoke.ps1` in PowerShell or `sh scripts/smoke.sh` on Ubuntu. Omit the seed to isolate each run. To reproduce a fixture in a clean database, pass its original seed as a positional argument.

## Architecture

```mermaid
flowchart LR
    S[Simulator] --> API[Go / Gin API]
    T[Temporal workflow] -->|Activities| API
    UI[React console] --> API
    API -->|Command + outbox| DB[(PostgreSQL 16)]
    DB -->|Due rows| P[Publisher]
    P -->|Loan ID key| K[Kafka]
    K --> W[Worker]
    W -->|State + journal + outcome + audit| DB
    M[Expected manifest] -->|Import via API| R[Reconciliation]
    DB -->|Journal snapshot| R
    R -->|Run and exceptions| DB
    API -->|Metrics| PM[Prometheus]
    PM --> G[Grafana]
    PM --> A[Alertmanager]
```

### How a repayment survives redelivery

1. **Intake** commits the command and outbox row together. HTTP `202` means the command is durable. Check its status to learn whether it applied.
2. **Publication** leases a due row and waits for Kafka acknowledgement. If the publisher stops before marking the row published, another attempt can send the same command again.
3. **Processing** locks the loan, checks its version and business reference, and commits the state, journal, terminal outcome, and audit record together. The worker commits the Kafka offset afterward.
4. **Redelivery** finds the durable outcome. A different event ID with the same source, event type, reference, and financial intent also produces no second posting. Changed intent under that reference is a conflict.
5. **Reconciliation** compares an independently supplied manifest with a repeatable-read snapshot. Each run preserves its results so a later recovery cannot erase the original evidence.

### Accounting model

The lifecycle is `ACQUIRED → APPROVED → FUNDED → CLOSED`. Each loan uses one currency, INR or USD, and integer minor units. Funding must equal principal. Repayments cannot exceed the outstanding amount. The final repayment closes the loan automatically.

| Operation | Debit | Credit |
| --- | --- | --- |
| Funding | LoanReceivable | CashClearing |
| Principal repayment | CashClearing | LoanReceivable |

Acquisition and approval create no postings. The [journal view](migrations/001_core.sql) derives both legs from one positive amount and currency. The audit chain can reveal changes, but a privileged administrator could rewrite it.

## Temporal

Start the core first. Launch both the headless development server and its separate web UI, then run one workflow.

```sh
docker compose -f compose.yaml -f compose.temporal.yaml up -d --wait temporal temporal-ui
node scripts/workflow.mjs
```

Open [Temporal Workflows](http://127.0.0.1:18233/namespaces/default/workflows) and select the workflow ID printed by the command. The Go worker imports the expected manifest, submits five commands, waits for each outcome, and checks for a closed loan with three matches.

- **Start a new loan** with `node scripts/workflow.mjs`.
- **Resume unfinished workflows** with `node scripts/workflow.mjs worker`. This starts a worker without submitting a new loan.
- **Investigate a failed workflow** in its activity history. A rejected or dead-lettered command requires review. Temporal does not automatically authorize replay.

The development server listens on `127.0.0.1:17233` for SDK traffic. The browser uses port **18233**. Workflow history lives in a named volume. See [Temporal orchestration decisions](docs/adr/003-temporal.md).

## Operations console

Start Vite in a separate terminal from the repository root.

```sh
cd web
npm ci
npm run dev -- --port 15174 --strictPort
```

Open [the operations console](http://127.0.0.1:15174/login) and enter `VIEWER_TOKEN` from the root `.env` file. Inspect an event to see its loan journal and audit history. Under **Audit**, select **Verify chain**. **Failure lab** displays recorded experiments. Refresh the other views to retrieve current API data.

### API access

The API base URL is `http://127.0.0.1:18080/api/v1`. Use `Authorization: Bearer <token>` and JSON request bodies. All three roles can read. Keep tokens out of source control, screenshots, and shared logs.

| Local credential | Capabilities |
| --- | --- |
| `VIEWER_TOKEN` | Inspect events, loans, journal entries, reconciliation runs, and audit records |
| `WRITER_TOKEN` | Submit commands to `POST /events` with an `Idempotency-Key` |
| `OPERATOR_TOKEN` | Import manifests, run reconciliation, and replay eligible dead letters with a reason |

Retry an uncertain submission with the same source, key, and body. An identical request returns the original receipt. Changing the body returns `409`. Follow the receipt with `GET /events/{event_id}` and inspect `GET /loans/{loan_id}/journal` for postings.

List endpoints return up to 100 rows. Pass the last UUID as `cursor`, using `event_id` for journal pages and `seq` for audit pages. See the [OpenAPI contract](api/openapi.yaml) and [working client example](scripts/smoke.mjs).

## Monitoring

```sh
docker compose -f compose.yaml -f compose.monitor.yaml up -d --no-build prometheus grafana alertmanager
```

| Service | What to inspect |
| --- | --- |
| [Grafana](http://127.0.0.1:13000/d/lg) | Sign in as `admin` using `GRAFANA_PASSWORD` from `.env` |
| [Prometheus](http://127.0.0.1:19090) | Query `ledgergrid_accepted`, `ledgergrid_pending`, or `ledgergrid_outbox_pending` |
| [Alertmanager](http://127.0.0.1:19093) | Inspect local alerts for overdue commands, dead letters, and reconciliation exceptions |

The API exposes metrics internally at `api:9090/metrics`. The overview covers the entire lab history. The 60-second completion calculation includes overdue pending commands, excludes rejected commands, and counts successful duplicate no-ops. Exception totals use the latest run per batch, including deliberately incorrect fixtures.

## Reliability experiments

### Recorded results

These are individual local trials on a shared Windows workstation. The [experiment report](docs/experiments/core.md) includes hardware, seeds, and limitations.

| Scenario | Observed result | Evidence |
| --- | --- | --- |
| Consumer redelivery and publisher retry | Kafka offsets `0, 0, 1` with three journal transactions for the full loan | [Race suite](docs/experiments/core.md) |
| Worker stopped for 60 seconds | All 10 queued acquisitions applied within 642 ms of the start command returning | [Interruption report](docs/experiments/interruptions.md) |
| Database unavailable | Intake returned `503`. Retrying the same command after restart succeeded. | [Interruption report](docs/experiments/interruptions.md) |
| k6 acquisition ramp | 299 applied, zero HTTP failures, p50 75 ms, p95 123 ms, p99 129 ms | [k6 output](docs/experiments/k6.txt) |

The separate [synthetic INR repayment run](docs/experiments/repayments.md) closed 120 loans in 120 iterations after a Kafka routing repair. The initial run dropped nine iterations. Recovery timings exclude the restart command duration and include polling.

### Run the tests

With the core running, execute these commands from the repository root.

```sh
go test ./...
go vet ./...
node scripts/check-openapi.mjs
docker compose -f compose.yaml -f compose.test.yaml run --build --rm proof
```

The proof suite runs Go race detection against a separate temporary PostgreSQL database and a unique Kafka topic. It exercises rollback, concurrent repayments, lease recovery, redelivery, and audit tampering. Run one proof at a time.

The smoke client also validates each exercised HTTP response against its OpenAPI schema and checks the `X-Request-ID` header. Run `node scripts/smoke.mjs` with the local lab running. For the console, run `npm run build` and `node check.mjs` from `web/` after installing dependencies and generating smoke data. The browser check uses installed Edge by default. Set `BROWSER_CHANNEL=chrome` to use installed Chrome.

### Interrupt one service

> Run these only in the dedicated local lab while no other work depends on it. Each command stops and restarts one service. Run them separately.

```sh
node scripts/interruption.mjs worker
node scripts/interruption.mjs kafka
node scripts/interruption.mjs db
```

If a test is interrupted, restore services with `docker compose start worker kafka db`. Check the [operations runbooks](docs/runbooks/operations.md) before replaying any command.

### Run the k6 profile

Choose a fresh seed for every measurement. In PowerShell use `$env:SEED='trial01'`. On Ubuntu use `export SEED=trial01`.

```sh
docker compose -f compose.yaml -f compose.load.yaml run --rm load
```

The profile holds 10 iterations per second for 15 seconds, then ramps to 20 over 10 seconds. Latency uses the database acceptance and update timestamps at millisecond precision. Reusing a seed measures duplicate receipts.

For the synthetic INR pilot, choose another fresh seed and set `$env:PROFILE='repayments'` in PowerShell or `export PROFILE=repayments` on Ubuntu before running the same command. Set the profile back to `intake` for the acquisition ramp.

The repayment profile starts one synthetic loan per second for two minutes. Each loan goes through acquisition, approval, ₹100 funding and two repayments of ₹35 and ₹65. The test waits for each command to apply and checks the final loan has closed with zero outstanding and six balanced journal legs. A complete run has 120 iterations and 600 applied commands. The completion trend measures individual commands across all five steps.

## Troubleshooting and shutdown

| Symptom | Next check |
| --- | --- |
| Temporal opens a blank page | Run `docker compose -f compose.yaml -f compose.temporal.yaml ps temporal temporal-ui`. Both services must be running. Use port 18233 and the standalone UI from the current Compose file. |
| API is unavailable | Run `docker compose ps -a` and `docker compose logs --tail 50 migrate api db`. Check that the original `.env` matches the database volume. |
| Events remain accepted | Run `docker compose logs --tail 50 publisher kafka worker`. Check pending age and broker readiness before retrying. |
| Compose warns about orphan containers | Optional services can appear as orphans when their Compose files are omitted. Leave them in place. |

Stop Vite and any foreground Temporal worker with Ctrl+C. Stop the lab without removing volumes.

```sh
docker compose -f compose.yaml -f compose.temporal.yaml -f compose.monitor.yaml -f compose.test.yaml stop
```

## Platform delivery

The [local deployment guide](docs/runbooks/platform.md) covers the dedicated kind cluster, Helm upgrades, smoke checks and rollback. The Kubernetes tier uses the existing Compose database and broker. Check host disk space before building or starting another cluster.

| Task | Implementation | Verification |
| --- | --- | --- |
| Release and rollback | [Helm chart](deploy/helm/ledgergrid) and [kind script](scripts/kind.ps1) | [Four local release revisions](docs/experiments/phase6.md) |
| Recovery | [Disposable restore](scripts/restore-proof.mjs) and [WAL recovery drill](docs/runbooks/recovery.md) | Matched 13 table fingerprints and verified a named recovery point |
| Delivery pipeline | [Jenkinsfile](Jenkinsfile) and [manual Argo CD sync](deploy/argocd) | Argo CD synced locally and the managed API passed its smoke test. [Evidence](docs/experiments/phase6.md) |
| Cloud sandbox | [Terraform modules and cost assumptions](deploy/terraform/gcp/README.md) | Validated locally with mock plans, no resources provisioned |

## Project documentation

- [Product requirements](docs/PRD.md) and [technical design](docs/TRD.md) describe the intended scope.
- [Architecture](docs/adr/001-architecture.md), [transactional integrity](docs/adr/002-integrity.md), and [Temporal](docs/adr/003-temporal.md) explain the implementation choices.
- [Implementation checklist](docs/checklist.md) distinguishes verified features from remaining work, including offsite recovery and external alert delivery.

The lab uses a single broker, a single database, and an unauthenticated Temporal development server. Internal connections assume a trusted Docker network. Do not expose the lab publicly.
