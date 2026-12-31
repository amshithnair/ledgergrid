# Local incident checks
Use docker compose ps and docker compose logs --tail 100 with the service name. Record the seed, UTC interval, event ID and audit sequence before recovery. Keep existing volumes.

## Publisher stall
Inspect unpublished rows ordered by due and lease_until. Check publisher readiness, broker metadata and acknowledgements. Restart only the lab publisher after correcting connectivity. Wait at least 15 seconds for leases. Confirm unpublished count falls and trace affected IDs.

## Broker unavailable
Check Kafka logs, KRaft listener and volume capacity. Restore the same broker with docker compose start kafka if it was stopped. Check both worker and publisher health. Follow pending age to zero and reconcile affected sources.

## Database failure
Expect 503 on writes. Stop submitting load. Inspect database logs, disk and readiness. Restore connectivity to the existing volume. Retry uncertain receipts with identical body and key. Check command and journal counts before resuming.

## DLQ
Inspect event reason, expected version and predecessors. After applying the missing predecessor use an operator token and give a reason. Verify generation, terminal state, one business operation and audit. Never replay permanent rejections or delete deduplication records.

## Audit failure
Pause lab writers and workers. Preserve an independent copy of database and logs. Identify the first failing sequence using verification and compare with trusted evidence. Escalate suspected privileged changes. Do not regenerate hashes as a repair.

## Reconciliation
Retrieve the immutable run and source manifest. Check pending commands and compare scoped references, type, currency, loan and amount. Resolve eligible predecessor failures. Rerun the batch and preserve both IDs. An incorrect manifest requires a new batch.
