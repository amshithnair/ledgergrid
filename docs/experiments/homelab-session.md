# Homelab session and landing verification

Verified on 1 January 2027 against application revision `81ff25585a079fbcdb85238e90d423a18e755054`.

## Release

The public landing uses the Obsidian reference composition with Ledgergrid's forest and mint palette. Navigation and favicon share `web/public/ledgergrid.svg`. Product graphics and repayment simulation are illustrative; they do not expose live records. The GitHub repository is private, so source links require authorized GitHub access.

The homelab gateway image was built from the committed Dockerfile with a digest-pinned Node base. The build includes the UI component and utility directories and normalizes static-file permissions for the non-root runtime. The gateway runs with a read-only filesystem, no Linux capabilities, no-new-privileges, a 192 MiB memory limit and a 0.5 CPU limit. A single idle sample measured 78.21 MiB and 0.00% CPU; this is not a load-capacity result. The existing API, publisher, worker, database and Kafka were retained.

## Measured checks

- TypeScript/Vite build and Node gateway integration test passed locally.
- Desktop and 390px phone rendering were inspected. The phone document width was 375px within a 390px viewport, with no horizontal overflow.
- The client-only repayment simulation reached reconciliation MATCH after commit, interruption and redelivery, retaining one posting and balanced INR 400.00 debit and credit.
- The gateway image built successfully on the homelab.
- Internal and public HTTPS checks passed for both operator and viewer: login, authenticated overview, role authorization and logout revocation.
- Signed-out API access returned 401; viewer replay returned 403. Operator replay of a nonexistent synthetic event returned the backend's 409, demonstrating authorized routing without mutating a real event.
- Cross-origin login and writes returned 403. The cookie included Secure, HttpOnly, SameSite=Strict and Path=/.
- The landing, login page and SVG favicon returned 200. The browser displayed the public landing and proper sign-in form without a native authentication popup.
- Previous gateways were stopped and retained after successful verification. No volumes were removed.

## Operational boundaries

The public landing is intentionally accessible without login. Dashboard data and API requests require a session. Sessions are in memory and expire after eight hours; a gateway restart requires signing in again. This is a single-node synthetic homelab deployment, not a live lending release.

Jenkins runs in the isolated `LedgergridCI` WSL distribution. Keep a WSL session open during builds. Build 10 was interrupted when that distribution stopped and was explicitly aborted; it is not successful release evidence. Final pipeline results and the tested head are recorded in PR #4.

## Private dashboards

- Jenkins: http://127.0.0.1:18087/job/ledgergrid/ while the isolated controller and agent are running. Username: `ledgergrid-admin`. Retrieve its password privately with `wsl.exe -d LedgergridCI -u root --exec cat /srv/lg-controller/local-admin.secret`.
- Argo CD Core dashboard: resume Docker Desktop, verify the kind cluster is running, then run `.local/argocd.exe --kubeconfig .local/kind.yaml admin dashboard --namespace argocd --address 127.0.0.1 --port 18089`. Open http://127.0.0.1:18089/ while the command remains active.

Neither administration dashboard is exposed through the public hostname. Argo CD manages the separate local Kubernetes lab; the homelab release uses Docker Compose and its session gateway. Docker Desktop was manually paused during this verification, so a fresh Argo CD sync has not yet been claimed.

If Windows cannot reach Jenkins despite the controller running inside WSL, run `node scripts/ci/jenkins-dashboard.mjs` in PowerShell and keep it open. The optional bridge binds only Windows loopback, connects to WSL loopback as `lgcontroller`, and retains Jenkins authentication. It does not expose a new LAN listener or read credentials. Stop it with Ctrl+C when finished. The dashboard login page was verified through this bridge.
