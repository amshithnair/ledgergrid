variable "mode" { type = string }
variable "region" { type = string }
variable "project" { type = string }
variable "network" { type = string }
variable "subnet" { type = string }
variable "node" { type = string }
resource "google_compute_instance" "vm" {
  count        = var.mode == "vm" ? 1 : 0
  name         = "ledgergrid-sandbox"
  zone         = "${var.region}-a"
  machine_type = "e2-medium"
  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      size  = 20
    }
  }
  network_interface { subnetwork = var.subnet }
  metadata = { enable-oslogin = "TRUE", block-project-ssh-keys = "TRUE" }
  service_account {
    email  = var.node
    scopes = ["cloud-platform"]
  }
  shielded_instance_config { enable_secure_boot = true }
}
resource "google_container_cluster" "lab" {
  count               = var.mode == "gke" ? 1 : 0
  name                = "ledgergrid-sandbox"
  location            = "${var.region}-a"
  network             = var.network
  subnetwork          = var.subnet
  initial_node_count  = 1
  deletion_protection = true
  release_channel { channel = "REGULAR" }
  workload_identity_config { workload_pool = "${var.project}.svc.id.goog" }
  ip_allocation_policy {
    cluster_secondary_range_name  = "pods"
    services_secondary_range_name = "services"
  }
  private_cluster_config {
    enable_private_nodes    = true
    enable_private_endpoint = true
    master_ipv4_cidr_block  = "172.29.0.0/28"
  }
  node_config {
    service_account = var.node
    machine_type    = "e2-standard-2"
    disk_size_gb    = 30
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    workload_metadata_config { mode = "GKE_METADATA" }
    shielded_instance_config { enable_secure_boot = true }
  }
}
