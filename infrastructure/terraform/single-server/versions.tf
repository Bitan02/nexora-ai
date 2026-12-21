terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  # The state is a local file (ignored by git) and holds no passwords. Keep a copy of it: it is how Terraform
  # recognises what it made. To share it, create a private bucket by hand and use:
  # backend "s3" { bucket = "...", key = "nexora/single-server.tfstate", region = "...", use_lockfile = true }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
  default_tags { tags = { Project = "nexora", ManagedBy = "terraform" } }
}
