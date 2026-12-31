# Implementation gates

See [reproduction steps](../README.md), [core evidence](experiments/core.md), [interruptions](experiments/interruptions.md), [load output](experiments/k6.txt) and [runbooks](runbooks/operations.md).

|Phase|Checked locally|Open verification or work|
|---|---|---|
|0|Git initialized, Go tests and vet, Docker build, migrations on two databases, readiness|Independent fresh clone on Ubuntu, full version-support and security review|
|1|HTTP acceptance and conflict, transitions, closure, semantic duplicates, race-tested concurrent overpayment, injected rollback and journal balance|Broader fuzzing, explicit auth hardening, complete response schemas|
|2|Real PostgreSQL and Kafka, marker failure after broker acknowledgement, expired lease, consumer restart without offset commit, duplicate offset, DB and broker interruptions|Full process kill and extended rebalance tests, poison message handling|
|3|Independent clean and seeded manifests, stable concurrent snapshots, chain checks, bounded predecessor retries and operator replay|Additional pending/type classification and high-contention runs|
|Temporal|Real five-step workflow with pre-imported manifest, three matches, closed loan, Go SDK tests|Extended activity outages, worker upgrade and replay compatibility|
|4|React console, API stats, Prometheus, Grafana provisioning, local Alertmanager, viewer browser checks|OpenTelemetry, direct Kafka lag, alert delivery drills, richer operator and incident flows|
|5|k6 acquisition ramp and worker, broker and DB trials|Sustained monetary workload and repeated recovery distribution|
|6|[kind deployment, Helm upgrade and rollback, patched multi-stage build and Trivy scan, isolated restore, live Argo CD sync and smoke test, Jenkins source, console and infrastructure stages](experiments/phase6.md)|Jenkins race and image stages on an approved Docker-capable agent, Argo CD access to the private GitHub remote, real cloud plan, PITR and live cutover|

## Design and operation limits
The mock lifecycle has no interest, settlement, partial funding, reversal or standalone close command. Broker, database and Temporal are single-node local services. External Compose images use pinned digests. Local application images use release tags. Runtime roles trust internal application code. Audit checks detect ordinary changes and cannot protect against a privileged rewrite. Audit appends serialize globally. Delayed predecessor commands alone use the domain retry schedule. Database failures hold offsets. An invalid Kafka envelope stalls the partition and requires investigation.

Statistics are whole-lab aggregates. The k6 cohort was synthetic acquisitions only. The dashboard reports a point-in-time snapshot. Console detail views currently show the first page of related records. The console failure lab presents dated recorded evidence. Use the command line to reproduce it. Review OpenAPI together with the schema constraints and tests before integrating another client.
