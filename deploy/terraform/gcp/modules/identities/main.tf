variable "project" { type = string }
variable "gke" { type = bool }
resource "google_service_account" "account" {
  for_each   = toset(["builder", "node", "runtime"])
  account_id = "ledgergrid-${each.key}"
}
resource "google_project_iam_member" "gke_node" {
  count   = var.gke ? 1 : 0
  project = var.project
  role    = "roles/container.defaultNodeServiceAccount"
  member  = "serviceAccount:${google_service_account.account["node"].email}"
}
output "builder" { value = google_service_account.account["builder"].email }
output "node" { value = google_service_account.account["node"].email }
output "runtime" { value = google_service_account.account["runtime"].email }
