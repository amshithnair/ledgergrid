output "vm_count" { value = length(google_compute_instance.vm) }
output "cluster_count" { value = length(google_container_cluster.lab) }
