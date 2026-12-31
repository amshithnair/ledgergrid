# Synthetic INR repayment workload

On 31 December 2026 the local lab ran the [repayment profile](../../README.md#run-the-k6-profile) through the Compose API with shared PostgreSQL and Kafka. Compose and both Kubernetes application tiers were running. The lab used the existing deployment images. Jenkins tested the new worker separately on an isolated broker and database.

| Measurement | Initial run | After bridge refresh |
| --- | ---: | ---: |
| Seed | `inr-011b050bee` | `inr-recovery-1231b` |
| Completed iterations | 111 | 120 |
| Dropped iterations | 9 | 0 |
| Command completion p95 | 4.71 s | 115.04 ms |
| Command completion p99 | 16.7 s | 123.01 ms |
| k6 result | Failed | Passed |

After a Docker restart the broker had moved from 172.21.0.2 to 172.21.0.4. Both Kubernetes Kafka EndpointSlices still pointed at the old address. An unpublished command showed four lease attempts after 58 seconds. The first workload hit the 15 virtual user limit. Its partial iterations are excluded from the successful cohort.

After updating the Argo CD Application and both namespaces, Argo CD reported Synced and Healthy. The repeat run passed 1,440 of 1,440 checks, with zero HTTP failures. Median command completion was 73.5 ms and maximum was 157 ms. The p95 lifecycle time was 2.61 seconds including polling. PostgreSQL confirmed 600 applied commands, 120 closed loans with zero outstanding, 720 journal legs and zero net imbalance.

These two runs measure one local machine with a target of one loan per second for two minutes. They do not establish a production capacity or isolate every cause of latency.
