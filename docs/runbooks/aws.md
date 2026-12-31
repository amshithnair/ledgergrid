# Ledgergrid on AWS

This is a manual deployment guide for synthetic INR workloads. The example uses Mumbai (ap-south-1), an internal endpoint and a separate AWS account for the pilot. The checked-in examples do not create resources on their own.

## 1. Choose the starting capacity

The [local repayment exercise](../experiments/repayments.md) closed 120 loans at one new loan per second for two minutes. That test ran on a laptop. The following sizes are estimates for a pilot with redundancy. Benchmark before setting a capacity target. Check regional availability and the [AWS calculator](https://calculator.aws/) before provisioning. Budget alerts do not cap spending.

| Resource | Starting allocation | What to watch |
|---|---|---|
| EKS managed node group | Two Linux amd64 m6i.large nodes, 2 vCPU and 8 GiB each, 40 GiB gp3 root disks, across two or more AZs | Reserve space for EKS add-ons. Allow up to four nodes with an autoscaler. Investigate pending pods or sustained CPU above 70%. |
| Ledgergrid | Two API, two publisher and two worker pods. Each requests 250m CPU and 256 MiB and is capped at 1 CPU and 512 MiB. | Six pods request 1.5 vCPU and 1.5 GiB total. Watch API latency, oldest outbox age and lag separately. |
| PostgreSQL | RDS PostgreSQL 16 Multi-AZ, db.m6g.large, 50 GiB encrypted gp3, storage autoscaling limit 200 GiB | Watch CPU, connections, free storage, WAL volume and audit head lock waits. Size for rolling upgrades as well as normal operation. |
| Kafka | MSK Provisioned Standard, three kafka.m7g.large brokers across three AZs, 100 GiB per broker | Start with six command partitions, replication factor 3, minimum in-sync replicas 2. More than six active consumers will leave workers idle. |
| Traces | Two collector pods, 100m CPU and 128 MiB requested each | Watch rejected spans, collector restarts and X-Ray ingestion costs. |

EKS, MSK, RDS, private networking, NAT, the ALB, logging and cross-region storage carry ongoing costs. For occasional demos, keep using the local lab until the AWS budget is agreed.

To repeat the local worker interruption exercise, build the reviewed commit as `ledgergrid-local:<40-character SHA>` and run `node scripts/worker-crash.mjs ledgergrid-local:<40-character SHA>`. It uses a separate temporary Compose project with two workers, three partitions and four concurrent synthetic clients. It kills and restarts workers at three intake thresholds. Run on a local development machine only.

## 2. Build the private network

1. Use IAM Identity Center and MFA. Set billing alerts. Create a VPC with private subnets in three AZs, private DNS and enough free pod IPs. Give the nodes controlled outbound HTTPS for public image pulls and Cognito key retrieval. Configure VPC endpoints or NAT for AWS APIs. Keep databases and brokers private.
2. Create EKS with a private control plane and the managed node group above. Use a workstation connected by VPN or a managed host in the VPC. Install the VPC CNI with network policy support, CoreDNS, kube-proxy, EKS Pod Identity Agent, AWS Load Balancer Controller and External Secrets Operator. Use a dedicated cluster context and the namespace `ledgergrid`. Restrict who can read Secrets or create pods and jobs there.
3. Allow only trusted client CIDRs to the internal ALB on 443. Allow the ALB security group to reach the API on 8080, including /health/ready. Limit 9090 to monitoring. Allow database TCP 5432 and broker TCP 9096 only from the application network security group and authorized administration hosts. Allow collector TCP 4318 only from the application pods. Use an ACM certificate and Route 53 private alias for the internal API hostname.

## 3. Data services and credentials

1. Create the RDS database named `ledgergrid`. Enable deletion protection, encryption with a customer-managed KMS key, forced SSL and 14 days of automated backups. Choose a native backup window outside 04:00–05:30 UTC. Do not create lg_runtime manually. The first schema job creates it. The migration administrator must own the database and have permission to create that role.
2. Use the [RDS CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html) and the actual RDS DNS endpoint. Download the global PEM from AWS on the provisioning workstation. In the AWS context run `kubectl -n ledgergrid create configmap ledgergrid-rds-ca --from-file=global-bundle.pem`. Rotate the bundle before certificate expiry. The app uses verify-full.
3. Create MSK with encryption in transit and SASL/SCRAM-SHA-512 authentication. Follow the [MSK secret association procedure](https://docs.aws.amazon.com/msk/latest/developerguide/msk-password-tutorial.html). Use a customer-managed key and an AmazonMSK_ secret. Copy the private SCRAM bootstrap string into the broker setting. Pre-create ledgergrid.commands.v1 and ledgergrid.dlq.v1 with the replication settings above. Grant the application principal the required topic reads and writes, group access for ledgergrid-v1 and metadata access for lag measurements. Restrict administrative permissions separately. Verify topic access with an authenticated client before rollout.
4. Store secrets in Secrets Manager. Scope the secrets controller role to the specific ARNs and KMS keys. Map the following values via External Secrets Operator into two local Kubernetes Secrets. Keep secret values out of Git and Helm values. Use short-lived migration access and remove its sync object and Secret after a successful install. Restore them before a schema upgrade.

| Kubernetes Secret | Keys |
|---|---|
| ledgergrid-runtime | PGPASSWORD for lg_runtime, generated as 48 random alphanumeric characters. KAFKA_USERNAME and KAFKA_PASSWORD from the associated MSK secret. |
| ledgergrid-migration | PGUSER and PGPASSWORD for the migration administrator |

The hook sets the runtime password from the runtime Secret. Coordinate password changes with a rolling restart. Secret environment variables refresh when pods restart. An app rollback cannot reverse a database migration.

## 4. User authentication

Create a Cognito user pool with self-registration disabled, MFA required, and a dedicated app client using authorization code with PKCE. Use exact HTTPS callback URLs. Create WRITER, VIEWER and OPERATOR groups. Give each synthetic account exactly one of these roles. Use the [access token](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html) as a Bearer token. The issuer is the pool issuer URL, not the hosted login domain. The API validates RS256 signatures, issuer, expiry, client_id, token_use and group membership. The existing console accepts a token manually.

## 5. Deploy traces and backups

1. Create an EKS Pod Identity association for service account ledgergrid-adot in namespace ledgergrid with permission to publish X-Ray traces. Review the [collector release](https://github.com/aws-observability/aws-otel-collector/releases/tag/v0.52.0) and pin the verified image digest in your deployment copy. Apply [adot.yaml](../../deploy/aws/adot.yaml) in that namespace. Adjust AWS_REGION if needed. Verify both replicas and trace ingestion. OTLP is cluster-internal HTTP. Use mTLS via a service mesh if required by the network security model.
2. Create an AWS Backup vault in a second supported Region with appropriate KMS permissions. Enable RDS protection in AWS Backup. Create the AWS Backup service role with backup permissions. In CloudFormation in the source Region, upload [recovery.yaml](../../deploy/aws/recovery.yaml). Supply the DB instance ARN, backup role ARN, secondary vault ARN, MSK cluster name and notification email. Review the change set before creating the stack.
3. Confirm the SNS subscription. The plan takes daily snapshots at 04:00 UTC and retains copies for 35 days. The event rule reports regional account backup and copy failures. Check [MSK offset lag](https://docs.aws.amazon.com/msk/latest/developerguide/metrics-details.html) after a consumer commits offsets. The alarm treats missing data as a breach. Test notification delivery. Verify a completed copy in the second Region and perform an isolated restore before relying on it.

## 6. Release the candidate

Use an immutable ECR repository with scanning enabled. Run the following from the repository root in a shell with AWS access. Substitute the actual account and verify the active AWS and Kubernetes identities. Use the exact reviewed revision. The commands are for the operator and have not been run against AWS.

```sh
set -eu
aws sts get-caller-identity
kubectl config current-context
region=ap-south-1
account=$(aws sts get-caller-identity --query Account --output text)
registry="$account.dkr.ecr.$region.amazonaws.com"
rev=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"
aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "$registry"
docker buildx build --platform linux/amd64 --load -t "$registry/ledgergrid:$rev" .
trivy image --scanners vuln --severity HIGH,CRITICAL --exit-code 1 "$registry/ledgergrid:$rev"
docker push "$registry/ledgergrid:$rev"
aws ecr describe-images --region "$region" --repository-name ledgergrid --image-ids imageTag="$rev" --query 'imageDetails[0].imageDigest' --output text
```

Copy [example.yaml](../../deploy/aws/example.yaml) to the ignored path `.local/aws.yaml`. Replace every example, including the ECR repository and digest, ACM ARN, host, Cognito issuer and client, RDS hostname and MSK bootstrap hosts. Confirm the namespace, secrets and CA ConfigMap exist. Keep the schema hook enabled when migrations are needed.

```sh
helm lint deploy/helm/ledgergrid -f .local/aws.yaml
helm template lg deploy/helm/ledgergrid -f .local/aws.yaml | kubectl -n ledgergrid apply --dry-run=server -f -
helm upgrade --install lg deploy/helm/ledgergrid -n ledgergrid -f .local/aws.yaml --atomic --timeout 10m
kubectl -n ledgergrid get deployments,pods,pdb,ingress
```

Create the private DNS alias after the controller provisions the internal ALB. Do not point the local kind Argo CD Application at AWS. If using GitOps instead of Helm ownership, use a dedicated AWS Application with read-only repository credentials, the reviewed commit and private deployment values. Never let two controllers own the same release.

## 7. Acceptance and rollback

- Verify TLS, 401 without credentials, 403 on a viewer write and a successful synthetic writer request. Use the API contract and fixture files. The local smoke script targets localhost and shared tokens.
- Reconcile the funded loan and repayments, verify the audit chain, balanced legs and zero outstanding amount. Look up the trace in X-Ray. Check lag returns to zero and an external alert arrives.
- Scale on measured throughput. Start at one synthetic loan per second and measure command completion p95 and p99, CPU, connection counts, Kafka lag and outstanding command age before each increase. Stop increasing if lag grows or commands exceed their 60-second deadline.
- For an application regression, pause new writes and use Helm history and rollback to a compatible digest. Preserve the database and journal. For data loss follow the [restore runbook](recovery.md), including comparison with independent receipts and Kafka offsets. Record the recovered position and actual recovery time.
