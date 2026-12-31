variable "project" {
  type        = string
  description = "Dedicated GCP sandbox project ID"
  nullable    = false
}
variable "region" {
  type    = string
  default = "us-central1"
}
variable "mode" {
  type    = string
  default = "foundation"
  validation {
    condition     = contains(["foundation", "vm", "gke"], var.mode)
    error_message = "Choose foundation, vm or gke."
  }
}
