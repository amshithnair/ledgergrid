# Local interruption report · 31 December 2026

Single-node development lab on the workstation described in core.md. The script submitted synthetic acquisitions, with no monetary postings. Each run stopped only one Compose service. No volumes were removed.

|Service|Source seed|Observed stopped interval, ms|Applied|Time from start command return to observed application, ms|
|---|---|---:|---:|---:|
|worker|43992586-2e91-46e7-8a8a-5226fb6f05d1|60007.634|10|642|
|kafka|9d3e6bbf-d9fd-40c2-bc31-1ff6b723ec1c|5011.2893|1|16241|
|db|18219e6d-a28b-4a68-a3a3-230f4a20b35d|8095.6708|1|3939|

## Worker backlog
Ten receipts stayed ACCEPTED while the consumer was stopped. The database and broker remained reachable. The worker consumed the backlog on restart. The 60 second pause exhausted the completion deadline for part of this cohort. Inspect oldest pending age even when the API is healthy.

## Broker outage
Intake accepted a command during the outage. Kafka startup and producer reconnection precede processing. The observed catch-up took longer than the stopped interval. Publication leases last 15 seconds, but this test does not isolate how much of the delay came from leases, consumer group rebalancing or broker readiness. Check the outbox before resubmission.

## Database outage
The API returned 503 while PostgreSQL was stopped. The client retried the identical event and key after restart, then observed APPLIED. The stopped interval includes failed HTTP request time. Keep database errors distinct from permanent business rejections.

## Limits
Recovery measurements start after docker compose start returns. They exclude the start command duration and include polling. These observations are single trials, not RTO guarantees. No backup recovery or disk loss was attempted. The independent journal and redelivery tests are reported separately.
