# Local platform operations

Use a trusted local Docker engine with sufficient free storage for Kubernetes, Go caches, image layers and scanner databases. Check free host space before building. Never prune a shared Docker engine or delete persistent volumes to make room. Run the [Compose quick start](../../README.md#quick-start) first, including migrations and one smoke run.

## Deployment boundary

The [Helm chart](../../deploy/helm/ledgergrid) runs the API, outbox publisher and Kafka worker on Kubernetes. The lab profile reuses PostgreSQL and Kafka on the Ledgergrid Docker network. No extra ledgers or topics are required. The Compose and kind workers share a consumer group. A successful request through the Kubernetes API does not identify which worker processed the event. For a Kubernetes-only application tier, stop only the Compose application processes during an approved lab window and restore them after testing.

Use PowerShell 7.3+, kind, kubectl, Helm 3 and Node 22. The tested environment used kind 0.32, Kubernetes 1.36.1 and Helm 3.14. Run these from the root in separate processes, which keeps the default kubeconfig unchanged.

```powershell
docker compose build api
pwsh -NoProfile -File scripts/kind.ps1
pwsh -NoProfile -File scripts/kind-smoke.ps1
pwsh -NoProfile -File scripts/kind.ps1 -Action status
```

The script creates only the ledgergrid-phase6 cluster, using a pinned node image, and stores its kubeconfig in ignored .local/kind.yaml. The private Docker bridge resolves db and kafka using Kubernetes Services and EndpointSlices. Rerun deploy after a database or broker container changes IP. A mismatch in cluster identity aborts the script. The smoke test forwards port 18081 on 127.0.0.1 temporarily and releases it afterward.

The chart expects an existing ledgergrid-runtime Secret containing PGPASSWORD and the three scoped token keys. The local script supplies it from .env over standard input. Only the API receives token keys. No pod receives database administrator credentials. Restart deployments after rotating any environment-backed Secret. Migrations run via Compose before deployment. Require backward-compatible schema changes before a rolling update. Helm rollback does not undo migrations, commands or journal entries.

## Rollout and rollback

Build a candidate from a different reviewed source revision and give it a unique local tag. Use only a compatible release. These commands exercise a real upgrade and then intentionally restore the release that preceded the trial.

```powershell
docker build -t ledgergrid-local:trial-02 .
kind load docker-image ledgergrid-local:trial-02 --name ledgergrid-phase6
pwsh -NoProfile -File scripts/kind.ps1 -Action rollback-test -Tag trial-02
```

The test checks every deployment image, submits a synthetic lifecycle, rolls back in a finally block, verifies the restored images and repeats the lifecycle. Upgrade readiness failures use Helm atomic rollback. Verify history and audit again after any interruption.

```powershell
helm --kubeconfig .local/kind.yaml history lg -n ledgergrid
kubectl --kubeconfig .local/kind.yaml -n ledgergrid get pods
kubectl --kubeconfig .local/kind.yaml -n ledgergrid logs deploy/lg-worker --tail=30
```

The lab's normal release is 0.2.0. Do not promote the old test images built with Go 1.26.5. To suspend the Kubernetes tier without deleting resources, scale down the three deployments, then stop only the dedicated node. The Compose lab stays online.

```powershell
kubectl --kubeconfig .local/kind.yaml -n ledgergrid scale deployment lg-api lg-worker lg-publisher --replicas=0
docker stop ledgergrid-phase6-control-plane
```

After freeing adequate disk space, resume only the dedicated node. Export its kubeconfig again in case the local API port changed.

```powershell
docker start ledgergrid-phase6-control-plane
kind export kubeconfig --name ledgergrid-phase6 --kubeconfig .local/kind.yaml
kubectl --kubeconfig .local/kind.yaml wait --for=condition=Ready node/ledgergrid-phase6-control-plane --timeout=180s
pwsh -NoProfile -File scripts/kind.ps1
kubectl --kubeconfig .local/kind.yaml -n ledgergrid scale deployment lg-api lg-worker lg-publisher --replicas=1
pwsh -NoProfile -File scripts/kind.ps1 -Action status
pwsh -NoProfile -File scripts/kind-smoke.ps1
```

## Recover the combined lab after Docker restarts

Wait for Compose PostgreSQL and Kafka to become healthy. When both the Helm and Argo CD deployments are installed, run `pwsh -File scripts/kind.ps1 -Action refresh-bridge` from the repository root. This refreshes the two EndpointSlices in each namespace and updates the local Argo CD Application's inline bridge values. Check the Helm release values before a future rollback, which can restore an old IP. Verify both namespaces and check unpublished commands before resuming load.

## Jenkins

The [pipeline](../../Jenkinsfile) requires a trusted, disposable Linux agent labeled ledgergrid-linux with Git, Go 1.26.12, Node 22, npm, Docker with Compose 2.24.4+ and BuildKit, Trivy, Helm 3, kubectl and Terraform 1.14.7. Use a clean checkout without .env. Restrict Docker daemon access to trusted jobs. The pipeline runs unit checks, tests the console build, renders deployment configuration, executes offline Terraform checks, runs the Kafka/PostgreSQL race suite, builds a commit-tagged image and scans for HIGH and CRITICAL findings. Reports live in .local/reports. There is no publish or deploy stage.

Run sh scripts/ci-proof.sh only in that disposable agent context. It generates ephemeral credentials, uses an isolated Compose project and tears down only its own containers and network. Do not run Jenkins against the laptop's live Docker socket.

### Local WSL agent

The [launcher](../../scripts/ci/isolated-jenkins.sh) targets a dedicated Ubuntu 24.04 WSL2 distribution named `LedgergridCI`. Use systemd, disable Windows drive automount, interop and Docker Desktop integration for this distribution, and keep a WSL session open during builds. The controller and worker share this distribution. Docker group members have effective root access inside it. Run trusted local code only.

Install Git, curl, CA certificates, OpenJDK 21 headless, libharfbuzz0b, fontconfig, fonts-dejavu-core, build-essential and docker.io. Create separate users `lgcontroller` and `lgagent` with home directories. Add only the agent to the Docker group. Give each user its own directory at `/srv/lg-controller` or `/srv/lg-agent`. Install the Pipeline and Timestamper plugins with dependencies under the controller's `plugins` directory and create `init.groovy.d`.

Stage verified tools in `/opt/lg-tools` with Jenkins 2.596 as `jenkins.war`, Go under `go`, Node under `node-v22.23.2-linux-x64`, Helm, kubectl, Terraform and Trivy in `bin`, and docker-compose and docker-buildx in `cli-plugins`. On the host, run `git bundle create .local/ledgergrid.bundle main`. Transfer only that bundle to `/opt/lg-tools/ledgergrid.bundle` and the launcher to the distribution, using LF line endings for the launcher.

Run the launcher as root inside the distribution with both Jenkins units stopped. It fast-forwards the workspace, starts an authenticated controller on loopback port 18087 and connects one WebSocket agent. Each controller startup queues a build. Check the revision in the build log and the reports under `.local/reports`. After any interrupted build, review its status and Docker project before retrying. Stop the transient units with `systemctl stop ledgergrid-jenkins-agent ledgergrid-jenkins` only when the queue is idle.

## Argo CD

The [Argo CD resources](../../deploy/argocd) use manual sync and restrict workloads to ledgergrid-gitops. Render with kubectl kustomize deploy/argocd. Install the controller separately. Give it read-only repository access, and provision the namespace and runtime Secret. Supply reachable, already migrated db and kafka services in that namespace and check the broker's advertised listener. Do not use two controllers for the same resources.

When using the local Helm bridge with Argo CD Core 3.6.7, remove the EndpointSlice exclusion for the discovery.k8s.io API group from argocd-cm resource.exclusions on the dedicated controller. Preserve the other exclusions, restart the application controller, refresh the Application and sync. The AppProject permits EndpointSlices, and the controller must track them for the db and kafka Services to have endpoints. Check that both db-lab and kafka-lab exist, that all three deployments are Ready, and that the Application is Synced and Healthy.

The local profile expects the preloaded image on every node. To pull a published artifact, explicitly set image.repository, image.digest and image.pullPolicy in the reviewed environment configuration. The chart rejects registry pulls without a SHA-256 digest. No registry push or cluster synchronization is automated. See the [GCP sandbox guidance](../../deploy/terraform/gcp/README.md) for infrastructure boundaries.
