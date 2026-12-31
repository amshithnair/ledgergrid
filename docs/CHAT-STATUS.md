# Ledgergrid hardening status

The active pilot uses synthetic INR loans. The [implementation checklist](checklist.md) tracks remaining engineering work. The [Phase 6 results](experiments/phase6.md) identify the revision tested by each historical build.

PR #1 adds operator request correlation, named accounts, typed responses and reconciliation regression coverage. Apply migrations 004 and 005 before rolling out the API. See the [operator runbook](runbooks/operations.md) for account configuration.

Release checks include the Jenkins pipeline, a local Argo CD sync and smoke testing against the candidate image. Record the tested SHA with results. A local sync uses the lab Git mirror and does not establish private GitHub access from the cluster.
