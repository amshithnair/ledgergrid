# Local proof · 2026-12-31

Host Windows amd64, Docker Desktop Linux engine 29.6.1, Compose 5.2.0, Go 1.26.5. Single-node Kafka and PostgreSQL on separate Docker volumes. No load claims.

## API through Kafka
Command run from repository root

    node scripts/smoke.mjs --recovery

Observed output

    seed 88450726-ecbf-4a15-80b3-c451d5d97603
    loan c7dadb31-e694-3c7b-59da-96c7d69619b2
    clean matched 3 categories []
    exceptions matched 0 categories [ AMOUNT, CURRENCY, MISSING, UNEXPECTED ]
    CLOSED legs 6 audit valid true last_verified 56
    DLQ replay applied once

The audit watermark covers the shared lab up to the check before replay. The smoke script also asserted three concurrent snapshot runs, same-key replay, changed-body 409, semantic duplicate and conflicting reference, role denial and ineligible replay. A fresh seed is necessary for each new import.

## Race and crash windows

    docker compose -f compose.yaml -f compose.test.yaml run --build --rm proof

    001_core.sql OK
    002_reconcile.sql OK
    topic proof-1f847f1a-03d9-466f-9e4f-d4c8f7a907b5 offsets 0 0 1
    PASS TestProof (2.44s)
    PASS TestLifecycle (0.00s)

The isolated proof test injected a failed state update after inserting funding, then observed no postings and zero outstanding. Two concurrent repayments of 70 against 100 left 30 outstanding. The test failed a publish marker after acknowledgement, checked lease exclusion, advanced lease expiry and republished. Closing a Kafka client without committing after the database transaction produced offset 0 twice. The second publication arrived at offset 1. Final outstanding was zero with three journal transactions. This exercises the commit boundaries without killing a process.

## Failures during validation
Repeated GETs initially nested the result because the handler mutated a shared query. Use request-local SQL. Concurrent audit writes caused PostgreSQL 40001 during repeatable-read reconciliation. Retry the complete transaction up to five attempts. Both regression scenarios passed on rerun. A build that overlapped a source edit failed and was rerun after edits. Two overlapping Compose recreations collided on a container name. Serial startup with --wait restored health. Run one deployment at a time.

## Temporal and console
Host processor AMD Ryzen AI 9 465, 16,267,464,704 bytes of physical memory. Shared workstation running other containers. No performance baseline inferred.

    node scripts/workflow.mjs
    Workflow workflow-309e7152-be4f-4437-a6d7-2a80779a63ed 01a2cae1-894d-72c3-844b-2310c7701419
    CLOSED {Loan:309e7152-be4f-4437-a6d7-2a80779a63ed Run:81f6283d-b7fa-5b5f-8390-e743eedb0c03 Matched:3}

Five APPLIED events confirmed via HTTP. Temporal CLI dev server 1.4.1 reported that SDK worker heartbeating was unsupported. Workflow execution completed. The first volume path was unwritable. The named volume is mounted at /tmp in that server.

Earlier viewer-only run in web with node check.mjs exercised 24 events, 6 loans, 8 reconciliation runs and 68 audit rows. Edge opened event detail, verified the audit chain and passed a 390px overview width check. Prometheus query ledgergrid_accepted returned 24, matching the API at the point of observation. Grafana logged dashboard provisioning completion and Alertmanager readiness returned 200.

## k6 acquisition profile
Seed core-1231-a. k6 1.0.0 held 10 iterations/s for 15 seconds and ramped to 20/s over the next 10 seconds. See [tool output](k6.txt). The run completed 299 acquisition iterations at 11.742691/s overall, zero dropped iterations, 598/598 checks and zero HTTP failures. Database acceptance-to-update timestamps yielded p50 75 ms, p95 123 ms and p99 129 ms. These figures combine both stages. The test submits no funding or repayment. It cannot characterize monetary posting throughput or establish a sustained SLO.

## Evidence-backed portfolio wording
- Built a local Go, PostgreSQL and Kafka loan simulator and demonstrated idempotent posting across a forced publish-marker failure and consumer redelivery, with observed offsets 0, 0, 1.
- Orchestrated a five-command synthetic lifecycle in Temporal, closed the loan and reconciled three expected journal transactions against an independent manifest.

Post-load SQL confirmed 299 distinct loans and 299 applied commands for load-core-1231-a. Across the local database, grouping journal legs by event and currency returned zero invalid groups and grouping transactions by source, type and reference returned zero duplicates. The audit endpoint verified through sequence 702.

Final race suite rerun passed TestOrchestration (APPLIED, REJECTED and DLQ), TestProof and TestLifecycle. Proof topic proof-d006b330-5bce-423f-b054-50477d6a4c19 returned offsets 0, 0, 1. The disposable proof database detected an altered audit body via the HTTP handler and verified again after restoration.
