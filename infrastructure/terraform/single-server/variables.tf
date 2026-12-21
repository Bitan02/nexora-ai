variable "account_id" {
  description = "Your 12-digit AWS account number. Terraform refuses to touch any other account."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Must be 12 digits."
  }
}

variable "region" {
  description = "Mumbai is about a third cheaper than N. Virginia for this size."
  type        = string
  default     = "ap-south-1"
}

variable "domain" {
  description = "Address of the site, for example nexora.example.com. You need to own it."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.domain))
    error_message = "A plain domain name in small letters, without https:// or a path."
  }
}

variable "alert_email" {
  description = "Gets warnings about costs, a broken server and failed backups. AWS asks you to confirm it once."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Warnings are sent at 50, 80 and 100 % of this. AWS does not stop anything by itself."
  type        = number
  default     = 20
}

variable "instance_type" {
  description = "x86 with 2 GB, the same kind of processor the images are tested on."
  type        = string
  default     = "t3a.small"
}

variable "disk_gb" {
  type    = number
  default = 20
}

variable "github_repository" {
  description = "owner/name, to let the Release workflow of exactly this repository deploy. Empty = only from your PC."
  type        = string
  default     = ""
}
