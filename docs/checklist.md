# Implementation gates

See [reproduction steps](../README.md), [core evidence](experiments/core.md), [interruptions](experiments/interruptions.md), [load output](experiments/k6.txt) and [runbooks](runbooks/operations.md).

|Phase|Checked locally|Open verification or work|
|---|---|---|
|0|Git initialized, Go tests and vet, Docker build, migrations on two databases, readiness|Independent fresh clone on Ubuntu, full version-support and security review|
|1|HTTP acceptance and conflict, transitions, closure, semantic duplicates, race-tested concurrent overpayment, injected rollback and journal balance|Further lifecycle fuzzing beyond INR repayment boundaries, explicit auth hardening, complete response schemas|
|2|Real PostgreSQL and Kafka, marker failure after broker acknowledgement, expired lease, consumer restart without offset commit, duplicate offset, malformed record quarantine and redelivery, DB and broker interruptions|Full process kill and extended rebalance tests|
|3|Independent clean and seeded manifests, stable concurrent snapshots, chain checks, bounded predecessor retries and operator replay|Additional pending/type classification and high-contention runs|
|Temporal|Real five-step workflow with pre-imported manifest, three matches, closed loan, Go SDK tests|Extended activity outages, worker upgrade and replay compatibility|
|4|React console, API stats, Prometheus, Grafana provisioning, local Alertmanager receipt of ReconciliationExceptions, viewer browser checks, SDK trace continuity|External trace delivery, external notification drills, richer operator and incident flows|
|5|k6 acquisition ramp, [two-minute INR repayment run](experiments/repayments.md), worker, broker and DB trials|Longer saturation trials and repeated recovery distribution|
|6|[kind deployment, Helm upgrade and rollback, patched multi-stage build and Trivy scan, isolated restore and WAL point-in-time recovery, live Argo CD sync and smoke test, all five Jenkins stages at `8a75b44`](experiments/phase6.md)|Verify each release candidate in Jenkins and Argo CD. Private GitHub access from Argo CD, cloud planning, offsite recovery and live cutover remain open|

## Design and operation limits
The mock lifecycle has no interest, settlement, partial funding, reversal or standalone close command. Broker, database and Temporal are single-node local services. External Compose images use pinned digests. Local application images use release tags. Runtime roles trust internal application code. Audit checks detect ordinary changes and cannot protect against a privileged rewrite. Audit appends serialize globally. Delayed predecessor commands alone use the domain retry schedule. Database failures hold offsets. Malformed JSON and invalid envelopes are quarantined with an audit entry before offset commit. A valid envelope without a corresponding command still holds the partition for investigation.

Statistics are whole-lab aggregates. The acquisition ramp and synthetic repayment profile use separate cohorts. The dashboard reports a point-in-time snapshot. Console detail views currently show the first page of related records. The console failure lab presents dated recorded evidence. Use the command line to reproduce it. Review OpenAPI together with the schema constraints and tests before integrating another client.
