# 002 Integrity and recovery
Canonicalize the typed event in Go with UTC time before hashing. Include identity in receipt comparison. Compare loan, currency and amount within source/type/reference for monetary intent before checking stale state. Approval carries zero or omitted amount. Closure is automatic. USD and INR only.

Lock the command, then serialize absent loans with transaction advisory locks and existing rows with FOR UPDATE. Serialize references too. A positive single journal amount projects exactly two opposite legs by construction. No independent writable leg exists. Only a terminal command enters processed_events. Use the most recent outbox ID after locking to fence redeliveries. Retry missing predecessors four times with jitter then require operator replay. A malformed broker record holds its offset for investigation.

Use one serialized audit head. Hash 32 previous bytes, big-endian byte length and PostgreSQL 16 UTF-8 JSONB text. Verify before database upgrades. A privileged administrator can rewrite history.

Each synthetic source represents one complete reconciliation population with distinct external references across types. Compare the full source at a repeatable-read snapshot. Report duplicate and conflicting attempts separately. Use a fresh source for independent experiments.
