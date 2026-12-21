output "server_ip" {
  description = "Point an A record of your domain at this address."
  value       = aws_eip.server.public_ip
}

output "release_settings" {
  description = "For release.sh, and as variables of the GitHub environment \"production\"."
  value = {
    AWS_REGION    = var.region
    ECR_REGISTRY  = local.registry
    DEPLOY_BUCKET = local.bucket
    INSTANCE_ID   = aws_instance.server.id
    AWS_ROLE_ARN  = one(aws_iam_role.release[*].arn)
  }
}
