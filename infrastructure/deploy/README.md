# Putting NEXORA on one AWS server

**Nothing has been created yet, and none of this runs by itself.** From step 3 on it costs money (see docs/AWS_ARCHITECTURE.md §0).

You need: an AWS account, a domain name, and on your PC Docker, Terraform and the AWS CLI.

1. **Sign in to AWS** in your own terminal with `aws login` or `aws configure sso`. Never paste keys into a chat.
2. **Fill in the settings**: copy `terraform.tfvars.example` to `terraform.tfvars` in `infrastructure/terraform/single-server`.
3. **Create the server.** Read the plan before you confirm it:

   ```
   terraform init
   terraform plan -out nexora.tfplan
   terraform apply nexora.tfplan
   ```

   Confirm the email from AWS, or warnings will not reach you. Keep a copy of `terraform.tfstate`.
4. **Point the domain** at the address `server_ip` (an A record). Wait until `nslookup` shows it; only then can the server get its certificate.
5. **Add the AI keys** in the AWS console under Systems Manager → Parameter Store: type *SecureString*, names `/nexora/env/GEMINI_API_KEY`,
   `/nexora/env/GROQ_API_KEY`, `/nexora/env/TAVILY_API_KEY`. Any name from `.env.production.example` works. The passwords and the master key are made by the server itself.
6. **Release** from Git Bash, with the values of `terraform output release_settings`:

   ```
   AWS_REGION=... ECR_REGISTRY=... DEPLOY_BUCKET=... INSTANCE_ID=... bash infrastructure/deploy/release.sh
   ```

   Or on GitHub: create the environment `production` with yourself as required reviewer, add the same values and `AWS_ROLE_ARN` as its variables,
   and start the workflow *Release* by hand. That needs `github_repository` in `terraform.tfvars`.
7. **Create your account.** Registration needs an invitation there, so the first account is made on the server:

   ```
   aws ssm start-session --target INSTANCE_ID
   sudo -i
   cd /opt/nexora
   docker compose -f docker-compose.prod.yml run --rm api node apps/api/src/create-account.js
   ```

   Everyone else gets an invitation link from you, under Workspace & members.

**What works differently on the server:** there is no local AI (private work is refused), no voice or video rendering, and no sandbox for projects.
A server with a graphics card would cost several hundred dollars a month. Keep using your PC for these.

**Stopping the costs:** remove `prevent_destroy` from the bucket and `disable_api_termination` from the server, then `terraform destroy`.
The disk of the server is kept on purpose; delete it by hand in the EC2 console, or it keeps costing about $2 a month.
