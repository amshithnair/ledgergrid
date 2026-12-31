# Phase 6 local delivery evidence

Windows amd64, Docker Desktop Linux engine, isolated single-node kind 0.32.0 cluster ledgergrid-phase6, Kubernetes v1.36.1. The node joined only the Ledgergrid lab's dependency network in addition to kind networking. The existing Compose application tier was also running. The API port-forward was specific to the Helm deployment. Both tiers used the same database, Kafka topic and consumer group.

## Helm release lg in namespace ledgergrid

|Revision|Action|Image tag|Synthetic smoke seed|Last audit sequence|
|---|---|---|---|---:|
|1|Deploy|phase6-a|05fdd6fa-65dc-4fef-901d-12181b199856|723|
|2|Upgrade|phase6-b|27a09118-3f63-4658-8b8b-3d2a4030abdd|744|
|3|Rollback to 1|phase6-a|bc5ce7fb-2d45-4be3-8d99-209eb8aaea28|765|
|4|Patched release|0.2.0|ab2116ce-63fd-4418-b197-115955ebbeb7|786|

Each trial returned HTTP 200 readiness and CLOSED with six balanced legs, three expected matches, zero clean exceptions, and four intentionally seeded categories. All three deployments reported successful rollout. Revision 3 restored the image tags and pod template revision. This was a planned rollback, not an automatic rollback after a failed production deployment. Revision 4 superseded the older builds.

## Smoke test with only the Kubernetes application tier running

The API, publisher and worker each had one Ready replica in kind. The three corresponding Compose services were stopped for the test. PostgreSQL and Kafka stayed running and healthy in Compose.

Ran `pwsh -NoProfile -File scripts/kind-smoke.ps1` through a loopback port forward to the Kubernetes API. The synthetic seed was `91d3fa07-df75-466e-b0bb-e3ccf7788bf3` and the loan ID was `882a00d1-adce-cf13-9b5c-9eeda5abcef4`.

| Check | Observed result |
| --- | --- |
| Kubernetes API readiness | HTTP 200 |
| Kafka processing | Kubernetes worker logged seven durable outcomes |
| Loan and journal | `CLOSED` with six balanced journal legs |
| Clean manifest | Three matches and zero exceptions |
| Deliberately incorrect manifest | `AMOUNT`, `CURRENCY`, `MISSING`, `UNEXPECTED` |
| Audit chain | Valid through sequence 828 |

After the smoke test, all three Compose application services restarted and reported healthy. The Compose API readiness endpoint returned HTTP 200.

## Build and scan

The initial multi-stage builds used Go 1.26.5. Trivy 0.69.3 flagged HIGH or CRITICAL findings in that standard library. The replacement build pinned Go 1.26.12 and its official builder manifest. Local disk pressure prevented rebuilding a full additional Docker builder layer. We compiled the Linux amd64 static binary on D: with the verified Go 1.26.12 toolchain, using the Dockerfile's nomsgpack, trimpath, buildvcs and stripping settings. We packaged the binary and migrations into the same non-root scratch layout, and deployed that exact local image to both tiers.

- Local image index sha256:0ea4a0d4a91ef1f588cb366cf32b71e8e3118b7952d572e21e76b3e482df1895
- Trivy image scan, vulnerability scanner only, HIGH and CRITICAL filter, one Go binary, zero matching findings. This does not establish that every dependency or service is secure.
- The earlier core race report predates the new toolchain.

The follow-up built the complete patched multi-stage image with Go 1.26.12. Trivy returned zero High or Critical findings for its Go binary. The live API smoke test with `--reconciliation-reference` confirmed that funding and repayment can share a business reference without producing a false `TYPE` exception. The funding manifest matched once and the unlisted repayment appeared as `UNEXPECTED`.

## Restore

The [restore exercise](../../scripts/restore-proof.mjs) returned the following values.

```json
{
  "counts": "13|7|702",
  "verifiedTables": 12,
  "archiveBytes": 175050,
  "markerGapMs": 2420,
  "missingPostSnapshotMarkers": 1,
  "restoreAndCheckMs": 2356
}
```

Counts represent journal transactions, expected batches and audit events. All table fingerprints matched and no unbalanced entries were found. The two marker timestamps were 2.420 seconds apart. Exactly one post-snapshot marker was absent. The restore took 2.356 seconds through checks in an already-running offline PostgreSQL container. This is a snapshot boundary experiment, not a production RPO or end-to-end RTO.

## Remaining verification

Go 1.26.12 passed go test and go vet with the nomsgpack build tag and go mod verify. After the rollout, the lab host had under 300 MB free on C:. The three kind deployments were scaled to zero and only ledgergrid-phase6-control-plane was stopped. The Compose API, publisher and worker remained healthy, and the API readiness and Temporal web URLs both returned HTTP 200. See the [resume procedure](../runbooks/platform.md).

The follow-up reran Terraform formatting, validation, and all four mock plans successfully using the installed Terraform 1.14.7 on D:.

Terraform 1.14.7 initialized locally with the signed Google 7.10.0 provider and backend disabled. Validation passed. All four mock plans passed for foundation, VM, GKE and invalid mode. No cloud credentials, remote plan, apply, registry push, or paid infrastructure were used. The optional state module is outside the sandbox root.

Helm lint and kubectl kustomize succeeded. The CI shell passed Bash syntax checking and its merged Compose configuration parsed. The initial Windows deployment failed with a /dev/stdin path error before creating the Secret. Passing JSON to kubectl over standard input fixed it.

## Earlier Jenkins controller attempts (before the isolated LedgergridCI run)

These results came from a Jenkins controller separate from the dedicated `LedgergridCI` controller documented below; their build numbers are independent. In this earlier run, Build #1 passed module verification, Go vet, Go tests, the Trivy secret-scan stage, the frontend build, Helm lint and rendering, and Argo CD manifest rendering. It failed at Terraform validation because the Windows-generated provider lock lacked the Linux package hash. Commit `dedcaee` added the signed Linux checksum. Terraform validation and all four offline mock plans then passed in the Linux Jenkins workspace.

Earlier Build #2 at `dedcaee` passed the source and unit checks, console build, and infrastructure stage, including all four Terraform mock plans. It reached the PostgreSQL/Kafka race stage and failed to connect to Docker at `/var/run/docker.sock`. Jenkins skipped its image build and vulnerability scan stage.

The controller had no host Docker socket. Automatic approval review rejected mounting that socket into a root Jenkins container because it would grant the pipeline broad host control. The PostgreSQL/Kafka race and Docker build stages require a separate approved Docker-capable agent for a full Jenkins pass. The independently built patched runtime and its scan are recorded above.

### Earlier Windows-host checks (before the isolated WSL run)

Before the isolated WSL controller was provisioned, the Windows host had no Jenkins, Java, Terraform, or Trivy installation. No pipeline was run on that host, and the integration stage was not run against the shared Docker engine; the runbook requires a disposable Linux agent for `scripts/ci-proof.sh`. This is historical host-only evidence, superseded by the successful isolated run below.

The safe local stages were checked independently:

- Go 1.26.12: `go mod verify`, `go vet -tags nomsgpack ./...`, and `go test -tags nomsgpack ./...` passed.
- Console: `npm ci` in the working tree stopped with `EPERM` unlinking the existing Lightning CSS native module. In a clean scratch copy of `web`, `npm ci` installed 41 packages, reported zero audit findings, and `npm run build` passed with Vite 8.4.6.
- Helm 3.14 lint passed (one chart, zero failures), and `kubectl kustomize deploy/argocd` rendered successfully.

These were local stage checks, not a Jenkins build. The later isolated run below completed the PostgreSQL/Kafka proof, Terraform stage, secret scan, and patched multi-stage Docker build.

## Argo CD local verification (2026-12-31)

The follow-up verified a live sync from commit `6cffa119005ecbb6c55fc6d6d2dec8a3a5fd3d1b` in the dedicated kind cluster. The repo-server fetched a local Git bundle through its loopback Git mirror. The test used the existing local runtime Secret and the Compose PostgreSQL and Kafka endpoints.

The first sync skipped the two EndpointSlices because Argo CD Core 3.6.7 excludes that resource by default. Pods returned HTTP 503 on readiness. After allowing EndpointSlice in the AppProject and removing its controller exclusion, a manual resync succeeded. Argo CD reported `Synced` and `Healthy`, the API, publisher, and worker each reported 1/1 Ready, and both `db-lab` and `kafka-lab` EndpointSlices pointed to the running lab dependencies. [Controller configuration procedure](../runbooks/platform.md#argo-cd)

A smoke test through the Argo CD-managed API closed loan `7af4ec50-48ce-b4ee-7927-27c36b345595` with six balanced legs, three clean matches, four seeded discrepancies, and audit verification through record 901. The Compose and Helm application tiers were also running during this test.

### Initial private-remote check (before the local bundle mirror)

The dedicated kind cluster had the Argo CD 3.6.7 application controller, repo server, ApplicationSet controller, and Redis all Ready (4/4 pods). The Argo CD CRDs were installed, but there were zero `Application` resources, so no sync was in progress or verified.

The configured repository is private: the unauthenticated GitHub repository API returned HTTP 404. The local Git client can read it using host credentials, but no repository credential was configured in Argo CD, and none was copied into the cluster. I did not create an Application or attempt a sync that could not fetch its source. The later successful sync used a local Git bundle and loopback mirror; it does not demonstrate direct Argo CD access to the private GitHub remote.

## Isolated Jenkins run on 31 December 2026

Build 2 on the dedicated LedgergridCI controller finished with **SUCCESS** on revision `8a75b440a715133af8d96d3dcdb6edc191b85010`. The Jenkins API reported a 571,923 ms duration (9m 31.923s). Build 1 ended `ABORTED`: its agent went offline, Jenkins waited for `ledgergrid-isolated` to reconnect, and `ledgergrid-admin` then aborted the build. This controller has its own build numbering. The [setup instructions](../runbooks/platform.md#local-wsl-agent) describe the Docker engine and WebSocket agent. No Windows drive was mounted in the build distribution.

| Stage | Evidence |
| --- | --- |
| Source and unit tests | Module verification, vet, Go tests, 116,852 repayment fuzz executions in ten seconds and Trivy secret scan passed |
| Console | npm clean install, TypeScript and Vite build passed |
| Infrastructure | Helm lint and render, Argo CD manifest rendering, Terraform formatting and validation passed. Four Terraform tests passed |
| PostgreSQL and Kafka race suite | TestProof passed in 3.49 seconds with offsets 0, 0, 1. The test also exercised malformed deliveries, repeat processing, audit deduplication and a following valid delivery |
| Candidate image | Trivy vulnerability scan reported zero HIGH or CRITICAL findings for target `lg`. Image ID was `sha256:f187d6ecb773d12f54d561702d9d154c64936edc4e2ec5b4d0c67bd11fab6e35` |

The Jenkins API confirmed `SUCCESS` and the archived `revision.txt` matched `8a75b440a715133af8d96d3dcdb6edc191b85010`. The archived `trivy.json` had one target (`lg`) and zero findings in the configured HIGH/CRITICAL severity filter; its image ID matched `image-id.txt`. The race log recorded `TestProof` passing in 3.49 seconds with offsets `0, 0, 1`. The controller archived `revision.txt`, `gitops.yaml`, `helm.yaml`, `race.log`, `image-id.txt` and `trivy.json`. The build used a local Git bundle. The later [repayment load profile](repayments.md) and bridge refresh were exercised separately. No image was published or deployed by Jenkins.

### Revision boundary

The successful Jenkins result applies to revision `8a75b440a715133af8d96d3dcdb6edc191b85010`, not to every later checkout. At review time, local `main` was at `01c27f32ba0659301e7e7870896ea41e2c4ab2f9`. Commits after the tested revision changed the repayment load profile, WSL runbook, kind bridge refresh, and experiment documentation. `Jenkinsfile` and Go source were unchanged across that range, but those later load and deployment changes were not part of Build 2. Rerun Jenkins at the newer checkout before claiming that revision itself passed.

The local Argo CD Application reported Synced and Healthy after the Kafka address repair. This verifies the existing local deployment, separate from the candidate image. Promtool validated six rules. Local Alertmanager listed ReconciliationExceptions for the ledgergrid job. External notification delivery was not exercised.
