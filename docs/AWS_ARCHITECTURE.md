# NEXORA AI — AWS Architecture

> Design only. **No AWS resources have been created.** Nothing in this repo applies
> Terraform automatically. Deployment requires explicit approval and a cost review.

## 0. Starting plan: single low-cost server (current choice, files ready)

Files: `infrastructure/terraform/single-server`, `infrastructure/deploy`, `docker-compose.prod.yml`. Steps: [infrastructure/deploy/README.md](../infrastructure/deploy/README.md).
Checked: `terraform validate`, the whole stack on the owner's PC, the server script with stand-ins for AWS. **Not checked: a real `terraform apply` and a real release.**

| Item | Mumbai, a month | N. Virginia, a month |
|---|---|---|
| EC2 `t3a.small` (2 vCPU with limited endurance, 2 GB) | ~$9 | ~$14 |
| 20 GB disk | ~$2 | ~$2 |
| Public IPv4 address | ~$3.7 | ~$3.7 |
| Backups (30 days), images, Parameter Store, warnings | ~$1 | ~$1 |
| **Total** | **~$16** | **~$20** |

* Estimates of December 2026 without tax. The Mumbai price of the server is derived from its smaller and its ARM sister. Confirm with the AWS Pricing Calculator.
  A domain name costs extra (often $10–15 a year). AI use is separate.
* **The $200 credits have an end date.** AWS's own pages name 6 months or 12 months after the account was opened. The Credits page in the Billing console shows yours.
  In 6 months this server uses about $100, so the date can matter more than the amount: open the account only when you are ready to use it.
* A budget sends warnings at 50, 80 and 100 % of $20. AWS does not switch anything off by itself.
* Everything is on one machine: if it breaks, NEXORA is offline until it is replaced (RUNBOOK §4). Up to 24 hours of data can be lost.
* Capacity: the six containers use about 270 MB when idle. On the owner's PC, 120 people clicking at once got 95 % of answers within 150 ms, without errors.
  With the containers limited to 0.7 of a core together, 10 people got no errors, but the slowest 5 % of API answers took over 1.6 s, more than the
  goal of 0.5 s. This server can keep up only about 0.4 of a core all day and more for short times. Enough for you and a small team; for more, use the next size.
* Not on this server: local AI (private work is refused), videos, voices and the project sandbox.
* **Staging**: `docker-compose.prod.yml` on the PC is the staging system (RUNBOOK §5). A second server would double the cost; for one that lives for a day,
  copy the Terraform folder with its own state and other names.

## 1. Topology (per environment) — scale-up target

Sections 1 to 7 are a design for later, when uptime or load needs it. There are no Terraform files for them.

```
Route 53 ─> CloudFront (+ WAF) ─> ALB (public subnets)
                                   ├─ /api/*  → ECS service: api
                                   └─ /*      → ECS service: web
Private app subnets: ECS services api, web, worker (Fargate)
Private data subnets: RDS PostgreSQL 16 (pgvector), ElastiCache Redis 7
Isolated sandbox subnets: ECS cluster "sandbox" — no route to data subnets,
                          egress via NAT only through an allow-list proxy
S3: nexora-<env>-documents, -artifacts, -backups (KMS, versioning, lifecycle)
Secrets Manager: DB creds, provider keys, session/encryption master keys
CloudWatch: logs, metrics, alarms; OpenTelemetry collector sidecar → X-Ray/CloudWatch
ECR: nexora/web, nexora/api, nexora/worker, nexora/sandbox-runner
```

## 2. Services

| Service | Scaling | Notes |
|---|---|---|
| web | 1–4 tasks, CPU target 60% | stateless |
| api | 1–6 tasks, CPU/requests | stateless, SSE via Redis pub/sub |
| worker | 0/1–10 tasks, scale on BullMQ queue depth (custom CloudWatch metric) | graceful SIGTERM drain (stopTimeout 120s) |
| sandbox | on-demand RunTask per build | separate cluster, separate task role, no secrets |

## 3. IAM (least privilege)

* `api-task-role`: S3 get/put on documents/artifacts prefixes, Secrets Manager read
  for its own secrets, KMS decrypt for those keys.
* `worker-task-role`: as api + `ecs:RunTask` scoped to the sandbox task definition.
* `sandbox-task-role`: `s3:PutObject` on `artifacts/sandbox/*` only. Nothing else.
* Execution roles: ECR pull + CloudWatch logs only.
* GitHub Actions: OIDC role per environment; production role requires the
  `production` GitHub environment with required reviewers.

## 4. Terraform layout

```
infrastructure/terraform/
  modules/ network, security-groups, iam, kms, ecr, ecs-cluster, ecs-service,
           rds, elasticache, s3, secrets, alb, cloudfront, waf, cloudwatch, budgets
  environments/dev | staging | production   (each: main.tf, variables.tf, backend.tf)
```

Remote state: S3 + DynamoDB lock table (bootstrapped manually, documented).

## 5. Environments and indicative monthly cost (us-east-1, on-demand, rough)

| Item | dev | staging | production (starter) |
|---|---|---|---|
| Fargate (web+api+worker) | ~$30 (0.25 vCPU each, 1 task) | ~$60 | ~$180–300 |
| RDS PostgreSQL | db.t4g.micro single-AZ ~$15 | db.t4g.small ~$30 | db.t4g.medium Multi-AZ ~$130 |
| ElastiCache Redis | cache.t4g.micro ~$12 | ~$12 | cache.t4g.small w/ replica ~$50 |
| NAT Gateway | ~$35 (1) | ~$35 | ~$70 (2 AZ) |
| ALB | ~$20 | ~$20 | ~$25 |
| CloudFront + WAF | ~$10 | ~$10 | ~$25+ |
| S3, CloudWatch, Secrets, KMS | ~$10 | ~$15 | ~$40 |
| **Approx. total** | **~$130** | **~$180** | **~$550–650** |

AI provider spend is **separate** and tracked in-app via `AIUsage`. Numbers are
planning estimates, to be re-checked with the AWS Pricing Calculator before any
deployment. Dev can drop the NAT gateway (VPC endpoints + public-subnet tasks) to
save ~$35.

## 6. Cost controls

AWS Budgets with 50/80/100% alerts per environment; worker scale-to-zero in dev;
S3 lifecycle (artifacts → IA after 30d, delete sandbox scratch after 7d);
CloudWatch log retention 14d dev / 90d prod.

## 7. Backup & DR

RDS automated backups (7d dev, 35d prod) + PITR; monthly snapshot copy to a second
region in prod; S3 versioning; documented restore drill in Phase 12.
RPO ≤ 5 min (PITR), RTO target ≤ 2 h for production.
