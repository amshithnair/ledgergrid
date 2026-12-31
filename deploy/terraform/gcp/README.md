# Optional GCP sandbox

This directory was checked with Terraform 1.14.7 and the locked Google provider 7.10.0. It is not a deployment. No GCP account is needed for the offline checks. Run from this directory.

```sh
terraform fmt -recursive -check
terraform init -backend=false -input=false -lockfile=readonly
terraform validate
terraform test
```

The tests use a mock provider and plan operations only. They exercise all three modes and reject an unsupported mode. They do not test API access, quotas, policy constraints, network reachability or a real provider plan.

| Mode | Requested resources if provisioned |
|---|---|
| foundation | Custom VPC, private subnet with secondary ranges, three service identities and one immutable-tag Docker repository |
| vm | Foundation plus one private e2-medium instance with 20 GB boot disk and OS Login |
| gke | Foundation plus one private zonal Standard cluster with a single e2-standard-2 node and 30 GB disk |

The builder can write the repository. The node account can read it, with the default node service account role added in GKE mode. The runtime identity has no project grants. No account keys, internet-facing VM addresses, public Kubernetes endpoint, NAT, VPN, application data services, or workload bindings are provisioned here.

## Guardrails before a real plan

- Require explicit authorization and a separate sandbox project. Verify billing alerts, API enablement, organization policy, network ranges, region and zone availability. Use temporary credentials outside the checkout.
- Keep the local backend during validation. For approved shared state, call the standalone [state module](modules/state/main.tf) from a separately secured bootstrap root with an approved globally unique bucket name and location. Restrict bucket IAM to the automation identity and recovery operators. The module enables versioning, public access prevention, uniform access, and destroy protection.
- Only after the bucket exists, review [backend.tf.example](backend.tf.example), enable it and supply the bucket through backend configuration. Review state migration separately. Never commit state, plans, tokens, or provider credentials.
- Plan with the approved project and one explicit mode. Check for replacement and deletion, calculate total cost, and confirm connectivity to private endpoints. GKE deletion protection requires a separate reviewed change before teardown. This repo contains no automatic apply step.

## Illustrative monthly budget

USD, 730 hours, us-central1, one GiB of billable repository storage. These are planning inputs, not quotes or incurred charges. No credits or discounts are assumed. The CPU allowances below are deliberately rounded assumptions. Replace them with the current regional [Compute Engine calculator](https://cloud.google.com/products/calculator) estimate before approval.

| Scenario | Assumed components | Subtotal |
|---|---|---:|
| Foundation | 1 GiB registry | $0.10 |
| VM | Foundation + 730 × $0.04 assumed hourly VM + 20 GiB × $0.10 disk allowance | $31.30 |
| GKE | Foundation + 730 × ($0.08 assumed hourly node + $0.10 management) + 30 GiB × $0.10 disk allowance | $134.50 |

References for [registry storage](https://cloud.google.com/artifact-registry/pricing), [GKE management](https://cloud.google.com/kubernetes-engine/pricing), and [disks](https://cloud.google.com/compute/disks-image-pricing). Excludes state versions, logging, network transfer, security scanning, backups, taxes, and any connectivity services. These subtotals are not spending limits.
