# LEDGERGRID
Local reliability lab for a synthetic principal-only loan journal. No affiliation with any financial institution. No real funds or personal data.

## Run on Windows PowerShell or Ubuntu
Use Docker Desktop with Linux containers or Docker Engine with Compose v2+, Node 22 and Go 1.26.5. From the repo root run the following. Skip init if .env exists. Keep it with its database volume. The script refuses to overwrite secrets.

```
node scripts/init.mjs
docker compose build api
docker compose up -d --no-build --wait
docker compose ps
go test ./...
node scripts/smoke.mjs --recovery
docker compose -f compose.yaml -f compose.test.yaml run --build --rm proof
```

All processes share one local image. Build once before starting them. For the shorter lifecycle smoke use `./scripts/smoke.ps1` in PowerShell or `sh scripts/smoke.sh` in Ubuntu. Supply a new seed argument per run. An omitted seed generates a fresh namespace, printed for reproduction in a clean database. The recovery variant waits for four scheduled retries and exhaustion before replay. The proof command uses a separate tmpfs database, a dedicated Kafka topic per run and Go race detection. Run one proof at a time. Stop with `docker compose -f compose.yaml -f compose.test.yaml stop`. No volume deletion needed.

## Inspect
Open http://127.0.0.1:18080/health/ready or /health/live. Use the [OpenAPI contract](api/openapi.yaml) under /api/v1. Send the appropriate local token from .env as a Bearer credential. All roles can read. WRITER submits events with Idempotency-Key. OPERATOR imports manifests, runs reconciliation and replays eligible DLQ records with a reason. Never use real identifiers. For list pagination pass the last UUID as cursor, or seq for audit. Journal pages use event_id. Read event status after acceptance. A 202 receipt does not guarantee application.

Use [requirements](docs/PRD.md), [technical design](docs/TRD.md), [delivery status](docs/checklist.md) and [decisions](docs/adr/). Source specifications describe targets. This is a single-host development system. PostgreSQL and Kafka use private Compose networking without TLS. Treat the Docker host and network as trusted. Do not expose them externally.

## Temporal
Start the core first. In the repository root run

```
docker compose -f compose.yaml -f compose.temporal.yaml up -d --wait temporal
node scripts/workflow.mjs
```

Open http://127.0.0.1:18233 for workflow history. The command starts a Go worker, imports independent expectations, executes one new loan and verifies closure and reconciliation. To resume outstanding workflows without starting another use `node scripts/workflow.mjs worker`. See [ADR 003](docs/adr/003-temporal.md). Treat Temporal as a trusted local dev service. It has no production authentication. Workflow errors require investigation. Operator replay remains explicit.

## Console and telemetry
```
docker compose -f compose.yaml -f compose.monitor.yaml up -d --no-build prometheus grafana alertmanager
cd web
npm ci
npm run build
node check.mjs
npm run dev
```

The optional viewer test requires Edge and populated smoke data. Set BROWSER_CHANNEL to chrome for installed Chrome. Use the local Vite URL with VIEWER_TOKEN. Tokens live in React memory. Grafana runs on http://127.0.0.1:13000/d/lg with user admin and GRAFANA_PASSWORD. Prometheus uses port 19090 and Alertmanager uses 19093. Alerts stay local. The API serves internal metrics on port 9090. Overview values cover all lab history. Pending commands past 60 seconds count against completion until rejected. Duplicate no-ops count as completed. Latest discrepancies sum each batch's newest run, including deliberate test exceptions.

## Interruption tests
Only on the dedicated local lab with no other work in progress, run `node scripts/interruption.mjs worker`, `node scripts/interruption.mjs kafka` or `node scripts/interruption.mjs db` separately. Each stops and restarts one service, leaving volumes intact. If interrupted, run `docker compose start worker kafka db`. See [runbooks](docs/runbooks/operations.md) and [observations](docs/experiments/core.md). Compose may report optional services as orphans when using different file sets. Do not remove them. Stop all lab services with

```
docker compose -f compose.yaml -f compose.temporal.yaml -f compose.monitor.yaml -f compose.test.yaml stop
```

## Load
With the lab healthy, set a fresh alphanumeric SEED environment variable before each run. In PowerShell use `$env:SEED='trial01'` or on Ubuntu `export SEED=trial01`. Then run

```
docker compose -f compose.yaml -f compose.load.yaml run --rm load
```

The acquisition-only profile holds 10 iterations/s for 15 seconds, then ramps to 20/s over 10 seconds. Each iteration waits for durable application. Completion latency uses the API's database timestamps rounded to milliseconds. Reusing a seed exercises duplicate receipts and invalidates a fresh workload measurement.
