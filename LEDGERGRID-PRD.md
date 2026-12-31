# LEDGERGRID — Product Requirements Document
**Version:** 1.0 | **Status:** Approved design baseline proposed for implementation | **Date:** 31 December 2026

> Every transaction accounted for. Every failure recoverable.

## 1. Product vision
LEDGERGRID is an independently designed, cloud-native financial operations reliability laboratory and control plane. It simulates mortgage loan acquisition, approval, funding, repayments and servicing, then proves that financial processing remains correct despite duplicate messages, unavailable dependencies, worker crashes and failed releases.

The differentiator is business correctness, not another CPU/RAM monitoring dashboard: a system can be healthy at the infrastructure level while payments are missing, duplicated or unreconciled.

It is portfolio work inspired by publicly described financial operations, including mortgage lending, accounting, treasury, data analytics and technology services. It is not affiliated with FinacPlus or Toorak, does not integrate their systems, processes no actual money, and makes no regulatory-compliance claim.

## 2. Goals and non-goals
| Goals | Non-goals |
|---|---|
| Demonstrate reliable event-driven financial processing | Live banking, payments or credit decisions |
| Prevent duplicate financial effects | Rebuilding a full loan origination platform |
| Detect discrepancies against independently supplied expectations | Real customer data, KYC or PII |
| Recover failed processing with auditable, authorized replay | Automated money movement |
| Observe business-level SLIs/SLOs and test reliability | Claiming production readiness or fabricated performance |
| Run locally first and evolve to cloud with controlled cost | Paid cloud provisioning in initial phases |

## 3. Users and jobs
- **Operations analyst:** identify missing, duplicate, conflicting or mismatched transactions and understand the reason.
- **SRE/operator:** view queue lag, event completion, error budget, incidents and recovery evidence; run approved recovery against synthetic data.
- **Auditor/viewer:** trace an event from intake to journal and reconciliation; verify the audit chain without modifying records.
- **Developer/platform engineer:** deploy reproducibly, run failure experiments, inspect logs/traces, and verify changes before release.

## 4. Core modules
| ID | Module | Working behavior | Priority |
|---|---|---|---|
| F01 | Financial event intake | Validate synthetic events, accept idempotency key, return durable receipt | P0 |
| F02 | Event processor | Asynchronous processing by loan ID; enforce lifecycle and money invariants | P0 |
| F03 | Transaction journal | Balanced immutable entries in integer minor units; prevent duplicate postings | P0 |
| F04 | Reconciliation | Import independent expected manifest and compare against committed journal; report exceptions | P0 |
| F05 | Audit integrity | Append-only audit trail, hash-chain verification, trace identifiers | P0 |
| F06 | Failure recovery | Durable retry, dead-letter, explicit operator replay, no duplicate accounting effects | P0 |
| F07 | Observability | Prometheus metrics, structured logs, traces, Grafana business dashboard | P1 |
| F08 | Control plane | React UI: overview, loans, events, reconciliation, exceptions, audit, incidents | P1 |
| F09 | Platform engineering | Jenkins, Helm/K3s, Argo CD, Terraform GCP, progressive rollout | P2 |
| F10 | Failure laboratory | Repeatable load, controlled fault injection, recovery and restore tests | P1 |

## 5. Workflow
1. Simulator submits a synthetic acquisition/approval/funding/repayment event with a unique immutable event ID and idempotency key.
2. API validates the envelope and atomically records the command and outbox message; acknowledges acceptance, not completion.
3. Publisher sends messages to Kafka; worker consumes them and checks the lifecycle, business reference and journal invariants.
4. In one PostgreSQL transaction, worker updates loan state, inserts journal postings where applicable, records audit event and completion. It acknowledges broker offset only after durable outcome.
5. Independent expected batch manifest is reconciled against journal records. Missing, unexpected, amount mismatch and conflict exceptions are classified.
6. Operator diagnoses incidents via evidence, fixes permitted mock fault, replays eligible failed events, and reruns reconciliation.
7. Dashboard and reports show actual measured results and clearly mark synthetic workloads.

## 6. Financial invariants
- Money stored as signed integer minor units with explicit currency; input amounts positive, checked for overflow. MVP supports one currency per loan.
- Supported state flow: ACQUIRED → APPROVED → FUNDED → CLOSED (when remaining principal reaches zero). Repayments occur only after funding; no negative outstanding balance or unsupported transition.
- Funding and principal repayment produce balanced journal entries; approval/acquisition do not create accounting postings. No interest, fees or real payment settlement in MVP.
- Journal transaction legs sum to zero in their own currency; one business reference cannot create two postings. No direct edits or deletes; corrections in later scope use explicit reversal events.
- Broker delivery may be at least once; financial effects must be idempotent, not falsely described as end-to-end exactly-once transport.
- Accepted, processed, rejected, retryable and dead-lettered data must be queryable; never report a rejected event as a success.
- An audit hash chain is tamper-evident, not tamper-proof; privileged rewriters remain outside the MVP trust guarantees.

## 7. Requirements and acceptance
| Requirement | Acceptance evidence |
|---|---|
| Durable intake | 202 returned only after command/outbox commit; invalid command returns 4xx |
| Retry safety | Same key and same canonical payload return original receipt; changed payload returns 409 |
| Duplicate effect prevention | Repeat same event, and submit same business reference under a different event ID; only one journal transaction |
| Concurrency | Simultaneous payments never cause overpayment, double posting or lost updates |
| Atomicity | Force rollback between journal and state operations; both unchanged, no partial financial effect |
| Worker restart | Crash after DB commit before offset acknowledgement; redelivery yields no duplicate effect |
| Broker outage | Accepted command remains durable; publication resumes after broker recovery |
| DB outage | No false processing success; bounded, observable retries and recovery |
| Reconciliation | Independent manifest exposes missing, unexpected and amount/currency mismatch; clean fixture produces no remaining exceptions |
| Audit | Correct chain verifies; alteration detected in controlled disposable test data |
| Recovery | Eligible replay generates an audit record; previously committed financial effect is never repeated |
| Reproducibility | Clean checkout, documented setup, smoke test and fixtures work; no hidden credentials |
| UI | Shows API-backed states, latency, exceptions, and audit; no invented live data |

## 8. Business success measurements (targets, not achieved results)
- **Correctness:** zero duplicate financial effects and zero unbalanced journals in every automated scenario. These are invariants, not percentage SLOs.
- **Completion SLI:** fraction of valid accepted commands completed within 60 seconds, target 99% under a defined synthetic baseline.
- **Processing latency:** p50/p95/p99 from acceptance to completion; initial p95 target ≤ 2 seconds at 10 events/s in a healthy local environment.
- **Reconciliation:** 100% detection of seeded exceptions; report detection latency and unresolved count.
- **Recovery:** demonstrate backlog catch-up and observed service recovery after a controlled 60-second worker pause. Record time and number of events.
- **Durability:** no loss of committed transactions in tested scenarios; later measure RPO and RTO from actual backup/restore exercises.
- Specify hardware, duration, data seed, failure conditions and raw results. Report unsuccessful experiments; replace estimates with measured values.

## 9. Delivery roadmap
- **P0 Foundation:** repository, specifications, Go API, PostgreSQL migration, synthetic data, journal invariants, unit/integration tests.
- **P0 Event processing:** Kafka, transactional outbox, workers, idempotency, redelivery and reconciliation.
- **P0 Recovery:** retry/exception handling, dead-letter evidence, replay, audit verification; local acceptance suite.
- **P1 Operational control plane:** Prometheus, Grafana, OpenTelemetry, React UI, deterministic scenario runner and incident runbooks.
- **P2 Platform delivery:** container image pipeline, Jenkins, K3s and Helm, Argo CD, rollout gates, Terraform for isolated GCP sandbox, backup/restore. No paid deployment unless separately authorized.

## 10. Deliverables
Working source, README, API specification, migration history, architecture decisions, synthetic fixtures, automated tests, runbooks, deployment manifests, actual experiment reports and demo recording instructions. Every claimed resume result must be linked to reproducible evidence.
