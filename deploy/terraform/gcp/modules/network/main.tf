variable "region" { type = string }
resource "google_compute_network" "lab" {
  name                    = "ledgergrid"
  auto_create_subnetworks = false
}
resource "google_compute_subnetwork" "lab" {
  name                     = "ledgergrid-private"
  region                   = var.region
  network                  = google_compute_network.lab.id
  ip_cidr_range            = "10.72.0.0/20"
  private_ip_google_access = true
  secondary_ip_range {
    range_name    = "pods"
    ip_cidr_range = "10.73.0.0/16"
  }
  secondary_ip_range {
    range_name    = "services"
    ip_cidr_range = "10.74.0.0/20"
  }
}
output "vpc" { value = google_compute_network.lab.id }
output "subnet" { value = google_compute_subnetwork.lab.id }
