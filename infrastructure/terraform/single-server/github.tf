# Lets the Release workflow of one repository sign in for a few minutes, without a stored key. Off while github_repository is empty.

locals {
  github = var.github_repository != "" ? 1 : 0
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = local.github
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "release" {
  count = local.github
  name  = "nexora-release"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github[0].arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "repo:${var.github_repository}:environment:production"
      } }
    }]
  })
}

resource "aws_iam_role_policy" "release" {
  count = local.github
  name  = "release"
  role  = aws_iam_role.release[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = [for r in aws_ecr_repository.image : r.arn]
      },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${aws_s3_bucket.main.arn}/deploy/*" },
      { Effect = "Allow", Action = "ssm:SendCommand", Resource = [aws_instance.server.arn, "arn:aws:ssm:${var.region}::document/AWS-RunShellScript"] },
      { Effect = "Allow", Action = "ssm:GetCommandInvocation", Resource = "*" },
    ]
  })
}
