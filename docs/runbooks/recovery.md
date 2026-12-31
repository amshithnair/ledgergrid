# PostgreSQL recovery exercise

Run a smoke test first so journal entries, manifests and audit rows exist. From the repository root on the trusted local lab run

```sh
node scripts/restore-proof.mjs
```

The script reads a custom-format dump of the lab without writing to it. It starts a unique network-disabled PostgreSQL container using the pinned server image and temporary memory-backed storage. Only this offline container uses trust authentication. The source dump and backup stay in process memory. The test creates a fixture database, adds a marker, takes a new dump, writes another marker, and restores into a fresh database. It compares ordered data fingerprints across 12 tables and checks the journal and marker boundary. The container stops on exit.

The backup buffer is bounded to 128 MiB and the temporary database volume to 384 MiB. Use only small synthetic fixtures. This is not a retained backup or a complete disaster recovery system. Do not treat the marker gap as a guaranteed RPO. The measured restore interval includes creation of the destination database and verification. It excludes infrastructure startup, failure detection, service cutover and consumer recovery.

## Recovery design beyond the lab

1. Define retention, recovery point and recovery time objectives with an owner. Keep encrypted base backups plus continuous WAL archives outside the failure domain. Restrict archive deletion separately from backup writes and test restore permissions.
2. Restore the base backup into an isolated PostgreSQL 16 instance. Replay WAL to the chosen timestamp or LSN before the incident. Record the requested and actual recovery positions, archive gaps and restore duration. Preserve the original cluster.
3. Keep publishers and consumers stopped during validation. Verify migration versions, roles, sequences, audit head and complete chain against trusted evidence, journal balance per currency, outstanding principal, outbox state and imported expectations. Compare accepted IDs against independent client receipts.
4. Kafka offsets and Temporal histories can be ahead of the restored database. Do not resume the group blindly. Identify commands missing from the recovered snapshot, quarantine unknown deliveries, and recover original IDs and bodies from authorized evidence. Use an isolated replay group with explicit offsets. Keep existing business deduplication and require operator approval for replay.
5. Reconcile independently, document any lost commands and get approval before cutover. Fence old writers, switch traffic once, and monitor aged pending work and accounting invariants. Measure elapsed recovery through the first verified end-to-end transaction.

Continuous WAL archival, PITR and live cutover are design work only.
