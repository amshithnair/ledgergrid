# Intended for an independent bootstrap root, never called by the sandbox.
variable "bucket" { type = string }
variable "location" { type = string }
resource "google_storage_bucket" "state" {
  name                        = var.bucket
  location                    = var.location
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  versioning { enabled = true }
  lifecycle { prevent_destroy = true }
}
