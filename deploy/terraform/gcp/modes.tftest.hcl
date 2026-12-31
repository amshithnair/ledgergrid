mock_provider "google" {}
variables {
  project = "ledgergrid-offline-test"
}
run "default_without_compute" {
  command = plan
  assert {
    condition     = module.sandbox.vm_count == 0 && module.sandbox.cluster_count == 0
    error_message = "Default must not include a VM or cluster"
  }
}
run "vm_only" {
  command = plan
  variables { mode = "vm" }
  assert {
    condition     = module.sandbox.vm_count == 1 && module.sandbox.cluster_count == 0
    error_message = "VM mode must not create GKE"
  }
}
run "private_gke_only" {
  command = plan
  variables { mode = "gke" }
  assert {
    condition     = module.sandbox.vm_count == 0 && module.sandbox.cluster_count == 1
    error_message = "GKE mode must not create a separate VM"
  }
}
run "invalid_mode" {
  command = plan
  variables { mode = "both" }
  expect_failures = [var.mode]
}
