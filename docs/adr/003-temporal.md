# 003 Temporal orchestration
Run the Temporal development server with its own named history volume and loopback-only ports. Keep the workflow worker outside the server. Use a versioned task queue and pinned SDK. One workflow represents one synthetic loan lifecycle. Import independent expectations first, submit each event with stable identity and expected version, wait via durable timers, then reconcile and verify closure.

All network calls happen in activities. Workflow histories contain synthetic IDs and results. Load credentials only into the local process. No replay activity is registered. On DLQ, rejection or polling exhaustion the workflow fails for operator review. A new invocation creates a new loan. Resume an interrupted workflow by starting worker-only mode.

PostgreSQL owns command, financial and reconciliation effects. Temporal retries use deterministic command, batch and run IDs. A repeated batch must match the manifest hash and a run ID must belong to the same batch. Kafka remains at least once. The development server is unauthenticated and trusts local clients. Do not connect untrusted workers or expose ports externally.
