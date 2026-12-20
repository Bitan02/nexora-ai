# NEXORA AI — AWS Architecture

> Design only. **No AWS resources have been created.** Nothing in this repo applies
> Terraform automatically. Deployment requires explicit approval and a cost review.

## 0. Starting plan: single low-cost server (current choice)

The owner has $200 of AWS credits and wants the lowest cost. Until there are paying
users, run everything on **one instance** instead of the full topology below:

| Item | Approx. monthly |
|---|---|
| EC2 `t4g.small` (2 vCPU burst, 2 GB, ARM) — or a Lightsail 2 GB plan if credits apply to it | ~$12 |
| 20 GB gp3 disk | ~$2 |
| Public IPv4 address | ~$3.6 |
| Nightly `pg_dump` to S3 (lifecycle: 14 days) | < $1 |
| **Total** | **~$15–20 → $200 lasts ~10–12 months** |

* Same `docker-compose.yml` (`app` profile) plus a Caddy container for HTTPS (free certificates).
* Images built in GitHub Actions or locally and pulled from a registry; the 2 GB box should not build Next.js.
* Postgres and Redis run as containers with volumes on the disk; port 5432/6379 never exposed publicly (security group: 80/443 only, SSH from your IP or SSM).
* Secrets in an `.env` file on the server with `chmod 600`, or SSM Parameter Store (free tier).
* AWS Budgets alert at $10/$15/$20 per month.
* No NAT gateway, ALB, CloudFront, WAF, RDS or ElastiCache at this stage.
* Trade-offs: single point of failure, manual scaling, restore from nightly dumps (RPO ≤ 24 h).
* Move to the topology below when uptime or load requires it; the app code doesn't change.

Prices are estimates; confirm with the AWS Pricing Calculator before deploying.

## 1. Topology (per environment) — scale-up target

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
