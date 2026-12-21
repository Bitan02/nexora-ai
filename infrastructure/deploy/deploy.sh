#!/bin/bash
# Runs on the server: deploy.sh <image tag>. Called by release.sh; needs /opt/nexora/server.conf, which Terraform writes.
# Backs up, starts the new version, and goes back to the previous one when the new one does not get healthy.
set -euo pipefail
TAG="${1:?usage: deploy.sh <image tag>}"
[[ "$TAG" =~ ^[A-Za-z0-9._-]{1,100}$ ]] || { echo "Not a valid tag" >&2; exit 2; }
cd /opt/nexora
source ./server.conf # DOMAIN, AWS_REGION, REGISTRY, BUCKET, ALERTS
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"
umask 077
exec 9> /run/nexora-deploy.lock
flock -n 9 || { echo "Another deployment is running" >&2; exit 1; }

# Secrets are made here once and live only in Parameter Store (encrypted) and in .env on this disk.
ensure() {
  aws ssm get-parameter --name "/nexora/env/$1" > /dev/null 2>&1 && return
  # Fails instead of replacing when the value exists but could not be read: a new key would lock us out of our own data.
  aws ssm put-parameter --name "/nexora/env/$1" --type SecureString --value "$2" > /dev/null
}
ensure POSTGRES_PASSWORD "$(openssl rand -hex 24)"
ensure APP_DB_PASSWORD "$(openssl rand -hex 24)"
ensure NEXORA_MASTER_KEY "$(openssl rand -base64 32)"

settings() {
  echo "SITE_ADDRESS='$DOMAIN'"
  echo "WEB_ORIGIN='https://$DOMAIN'"
  echo "IMAGE_PREFIX='$REGISTRY/nexora/'"
  echo "IMAGE_TAG='$1'"
  echo "BACKUP_DIR='/opt/nexora/backups'"
  aws ssm get-parameters-by-path --path /nexora/env --with-decryption --query 'Parameters[].[Name,Value]' --output text |
    while IFS=$'\t' read -r name value; do
      [[ "$value" != *"'"* ]] || { echo "${name##*/}: must not contain a quote" >&2; exit 1; }
      echo "${name##*/}='$value'"
    done
}
compose() { docker compose -f docker-compose.prod.yml "$@"; }
start() { settings "$1" > .env.new && mv .env.new .env && compose pull -q && compose up -d --wait --wait-timeout 240 --remove-orphans; }

mkdir -p backups
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" > /dev/null
PREVIOUS="$(cat current-tag 2>/dev/null || true)"
if [ -n "$PREVIOUS" ]; then bash infrastructure/deploy/backup-to-s3.sh; fi

if start "$TAG"; then
  echo "$TAG" > current-tag
  docker image prune -af --filter 'until=72h' > /dev/null
  echo "NEXORA $TAG is running at https://$DOMAIN"
else
  compose ps -a; compose logs --tail 40 api worker web migrate || true
  if [ -n "$PREVIOUS" ]; then echo "Going back to $PREVIOUS" >&2; start "$PREVIOUS"; fi
  exit 1
fi
