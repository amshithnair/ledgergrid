variable "region" { type = string }
variable "reader" { type = string }
variable "writer" { type = string }
resource "google_artifact_registry_repository" "images" {
  location      = var.region
  repository_id = "ledgergrid"
  format        = "DOCKER"
  docker_config { immutable_tags = true }
}
resource "google_artifact_registry_repository_iam_member" "access" {
  for_each   = { reader = var.reader, writer = var.writer }
  location   = var.region
  repository = google_artifact_registry_repository.images.repository_id
  role       = "roles/artifactregistry.${each.key}"
  member     = "serviceAccount:${each.value}"
}
output "repository" { value = google_artifact_registry_repository.images.id }
