# Local incident checks
Use docker compose ps and docker compose logs --tail 100 with the service name. Record the seed, UTC interval, event ID and audit sequence before recovery. Keep existing volumes.

## Publisher stall
Inspect unpublished rows ordered by due and lease_until. Check publisher readiness, broker metadata and acknowledgements. Restart only the lab publisher after correcting connectivity. Wait at least 15 seconds for leases. Confirm unpublished count falls and trace affected IDs.

## Broker unavailable
Check Kafka logs, KRaft listener and volume capacity. Restore the same broker with docker compose start kafka if it was stopped. Check both worker and publisher health. Follow pending age to zero and reconcile affected sources.

## Database failure
Expect 503 on writes. Stop submitting load. Inspect database logs, disk and readiness. Restore connectivity to the existing volume. Retry uncertain receipts with identical body and key. Check command and journal counts before resuming.

## DLQ

Compose reads OPERATOR_ACCOUNTS from its environment. Helm reads the optional key of the same name from the runtime Secret for the API only. Keep the legacy token configured for compatibility with older deployments. Use separate credentials for named accounts. Restart the API after any credential change.
Inspect event reason, expected version and predecessors. After applying the missing predecessor use an operator token and give a reason. Verify generation, terminal state, one business operation and audit. Never replay permanent rejections or delete deduplication records.

Set OPERATOR_ACCOUNTS on the API from a secret containing a JSON object mapping unique synthetic account names to distinct bearer credentials of at least 32 characters. Named accounts replace OPERATOR_TOKEN when configured. Without this setting the legacy token is attributed to operator:shared-lab. Apply migrations 004 and 005 first. Match X-Request-ID to replay_requests.request_id and compare replay_requests.actor with the audit actor. Earlier rows may have null attribution. Account names identify credentials and must never contain personal data.

## Malformed Kafka records

Apply migration 003 before upgrading workers and metrics endpoints. Check the latest entries with

```sql
SELECT recorded_at, topic, partition_id, record_offset, reason, encode(value_sha256,'hex')
FROM broker_quarantine ORDER BY recorded_at DESC LIMIT 20;
```

Match the coordinates and digest to the QUARANTINED audit detail. Investigate the publishing client and compare the original command with the retained Kafka record in a restricted environment. The database stores a digest only. A quarantine entry leaves balances and command status untouched. Reconcile pending commands before authorizing recovery. Database errors still hold the offset.

## Audit failure
Pause lab writers and workers. Preserve an independent copy of database and logs. Identify the first failing sequence using verification and compare with trusted evidence. Escalate suspected privileged changes. Do not regenerate hashes as a repair.

## Reconciliation
Retrieve the immutable run and source manifest. Check pending commands and compare scoped references, type, currency, loan and amount. Resolve eligible predecessor failures. Rerun the batch and preserve both IDs. An incorrect manifest requires a new batch.

## Observability and access

Set OTEL_EXPORTER_OTLP_ENDPOINT in Compose or otlpEndpoint in Helm to a reachable OTLP HTTP collector base URL. Export is disabled when unset. Apply migration 006 before enabling the new binaries. Verify an accepted event produces an API span, an outbox.publish span and a command.consume span on one trace. Only traceparent crosses the database and broker boundary.

The API reports ledgergrid_kafka_lag_records for ledgergrid-v1 on ledgergrid.commands.v1. A missing or failed offset query sets ledgergrid_kafka_lag_available to zero and omits the count. Check broker reachability and group permissions first. Investigate a sustained backlog using pending age, worker logs and blocked offsets. Do not advance offsets manually.

After provisioning distinct OPERATOR_ACCOUNTS credentials, set REQUIRE_NAMED_OPERATORS=true in Compose or requireNamedOperators=true in Helm to reject shared fallback credentials. Verify the new accounts before rotating the old secret. The synthetic demo defaults to shared mode.
