#!/bin/bash
# Runs on the server, every night (see cloud-init.yaml) and before each deployment: tested backup, then a copy to S3.
# The server can add backups there but not delete them. Sends an email when something goes wrong.
set -euo pipefail
cd /opt/nexora
source ./server.conf
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"
problem() { aws sns publish --topic-arn "$ALERTS" --subject "NEXORA backup failed" --message "The backup on the server failed. Look with: journalctl -u nexora-backup" > /dev/null || true; }
trap problem ERR
name="$(docker compose -f docker-compose.prod.yml exec -T postgres sh /scripts/backup.sh create | tail -n 1)"
[[ "$name" =~ ^nexora-[0-9-]+\.dump$ ]]
aws s3 cp --only-show-errors "backups/$name" "s3://$BUCKET/backups/$name"
echo "Saved $name to S3"
