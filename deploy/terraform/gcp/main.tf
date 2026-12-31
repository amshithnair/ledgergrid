module "network" {
  source = "./modules/network"
  region = var.region
}
module "identities" {
  source  = "./modules/identities"
  project = var.project
  gke     = var.mode == "gke"
}
module "registry" {
  source = "./modules/registry"
  region = var.region
  reader = module.identities.node
  writer = module.identities.builder
}
module "sandbox" {
  source  = "./modules/sandbox"
  mode    = var.mode
  region  = var.region
  project = var.project
  network = module.network.vpc
  subnet  = module.network.subnet
  node    = module.identities.node
}
output "repository" {
  value = module.registry.repository
}
output "runtime_identity" {
  value = module.identities.runtime
}
