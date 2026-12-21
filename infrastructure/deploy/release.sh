#!/bin/bash
# Builds the images of the current commit, uploads them and starts them on the server. This changes the live site.
# Run it from Git Bash with an AWS sign-in, or let the "Release" workflow on GitHub do it.
# Needs (all shown by "terraform output"): AWS_REGION, ECR_REGISTRY, DEPLOY_BUCKET, INSTANCE_ID
set -euo pipefail
: "${AWS_REGION:?}" "${ECR_REGISTRY:?}" "${DEPLOY_BUCKET:?}" "${INSTANCE_ID:?}"
export AWS_DEFAULT_REGION="$AWS_REGION"
cd "$(dirname "$0")/../.."
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first: a release is always one commit" >&2; exit 1; }
TAG="$(git rev-parse --short=12 HEAD)"

aws ecr get-login-password | docker login --username AWS --password-stdin "$ECR_REGISTRY"
for name in migrate api worker web; do
  docker build --platform linux/amd64 --provenance=false -f "infrastructure/docker/$name.Dockerfile" -t "$ECR_REGISTRY/nexora/$name:$TAG" .
done
for name in migrate api worker web; do docker push -q "$ECR_REGISTRY/nexora/$name:$TAG"; done

for path in docker-compose.prod.yml infrastructure/docker/Caddyfile infrastructure/docker/postgres/init-prod.sh infrastructure/docker/postgres/backup.sh \
  infrastructure/deploy/deploy.sh infrastructure/deploy/backup-to-s3.sh; do
  aws s3 cp --only-show-errors "$path" "s3://$DEPLOY_BUCKET/deploy/$path"
done

id="$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript --comment "NEXORA $TAG" --timeout-seconds 600 \
  --parameters "commands=[\"aws s3 sync --only-show-errors s3://$DEPLOY_BUCKET/deploy/ /opt/nexora/ && bash /opt/nexora/infrastructure/deploy/deploy.sh $TAG\"]" \
  --query Command.CommandId --output text)"
status=Pending
for _ in $(seq 90); do
  sleep 10
  status="$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" --query Status --output text)"
  case "$status" in Pending|InProgress|Delayed) ;; *) break ;; esac
done
aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" --query '[StandardOutputContent,StandardErrorContent]' --output text
[ "$status" = Success ] || { echo "Deployment: $status" >&2; exit 1; }
