# Run from the repository root with PowerShell 7.3+.
param([ValidateSet('deploy','rollback-test','status','refresh-bridge')][string]$Action='deploy',
      [ValidatePattern('^[a-z0-9][a-z0-9.-]+$')][string]$Tag='0.2.0')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$cluster='ledgergrid-phase6'
$node="$cluster-control-plane"
$ns='ledgergrid'
$chart='deploy/helm/ledgergrid'
$env:KUBECONFIG=Join-Path $PWD '.local/kind.yaml'
if ((docker context show) -notin 'desktop-linux','default' -or $env:DOCKER_HOST) {throw 'Use local Docker'}
if (!(Test-Path $env:KUBECONFIG)) {
    if ($Action -ne 'deploy' -or $cluster -in (kind get clusters)) {throw 'Missing dedicated kubeconfig'}
    New-Item -ItemType Directory -Force .local | Out-Null
    kind create cluster --name $cluster --image kindest/node@sha256:3489c7674813ba5d8b1a9977baea8a6e553784dab7b84759d1014dbd78f7ebd5 --kubeconfig $env:KUBECONFIG --wait 150s
}
if ((kubectl config current-context) -ne "kind-$cluster" -or (kubectl get nodes -o name) -ne "node/$node") {throw 'Wrong cluster'}
if ($Action -in 'deploy','refresh-bridge') {
    $network='ledgergrid-lab_default'
    $members=(docker network inspect $network | ConvertFrom-Json).Containers.PSObject.Properties.Value.Name
    if ($node -notin $members) {docker network connect $network $node}
    $ips=@{}
    foreach ($dep in 'db','kafka') {
        $cid=docker compose ps -q $dep
        if (!$cid) {throw "Start the Compose lab first ($dep missing)"}
        $ips[$dep]=(docker inspect $cid | ConvertFrom-Json).NetworkSettings.Networks.$network.IPAddress
        if (!$ips[$dep]) {throw "Missing network for $dep"}
    }
    if ($Action -eq 'refresh-bridge') {
        $app=kubectl -n argocd get application ledgergrid -o json | ConvertFrom-Json
        if ($app.spec.destination.namespace -ne 'ledgergrid-gitops') {throw 'Unexpected Argo destination'}
        $values=$app.spec.source.helm.values
        if ($values -notmatch "^bridge: \{db: '?[0-9.]+'?, kafka: '?[0-9.]+'?\}\s*$") {
            throw 'Review custom Helm values before refreshing the local bridge'
        }
        $desired="bridge: {db: $($ips.db), kafka: $($ips.kafka)}`n"
        $patch=@{metadata=@{resourceVersion=$app.metadata.resourceVersion};spec=@{source=@{helm=@{values=$desired}}}} | ConvertTo-Json -Depth 6 -Compress
        kubectl -n argocd patch application ledgergrid --type merge -p $patch
        foreach ($namespace in $ns,'ledgergrid-gitops') {
            foreach ($dep in 'db','kafka') {
                $change=ConvertTo-Json -Compress -InputObject @(@{op='replace';path='/endpoints/0/addresses/0';value=$ips[$dep]})
                kubectl -n $namespace patch endpointslice "$dep-lab" --type=json -p $change
            }
            kubectl -n $namespace get endpointslices db-lab kafka-lab
        }
        return
    }
    kind load docker-image "ledgergrid-local:$Tag" --name $cluster
    kubectl create namespace $ns --dry-run=client -o yaml | kubectl apply -f -
    $secret=Get-Content .env | Where-Object {$_ -match '^(APP_PASSWORD|VIEWER_TOKEN|WRITER_TOKEN|OPERATOR_TOKEN)='} | ForEach-Object {$_ -replace '^APP_PASSWORD=', 'PGPASSWORD='}
    if ($secret.Count -ne 4) {throw 'Incomplete runtime credentials'}
    $data=@{}
    foreach ($line in $secret) {
        $key,$value=$line -split '=',2
        $data[$key]=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($value))
    }
    @{apiVersion='v1';kind='Secret';metadata=@{name='ledgergrid-runtime'};data=$data} |
        ConvertTo-Json -Depth 4 -Compress | kubectl -n $ns apply --server-side -f -
    helm upgrade --install lg $chart -n $ns --set-string "image.tag=$Tag,bridge.db=$($ips.db),bridge.kafka=$($ips.kafka)" --atomic --timeout 3m
}
if ($Action -eq 'rollback-test') {
    $before=(helm status lg -n $ns -o json | ConvertFrom-Json).version
    $original=(kubectl -n $ns get deploy lg-api -o json | ConvertFrom-Json).spec.template.metadata.annotations.'ledgergrid/revision'
    $trial="trial-$before"
    $image=kubectl -n $ns get deploy lg-api -o jsonpath='{.spec.template.spec.containers[0].image}'
    if ($image -eq "ledgergrid-local:$Tag") {throw 'Specify a different preloaded image using -Tag'}
    helm upgrade lg $chart -n $ns --reuse-values --set-string "revision=$trial,image.tag=$Tag" --atomic --timeout 3m
    try {
        if ((kubectl -n $ns get deploy lg-api -o json | ConvertFrom-Json).spec.template.metadata.annotations.'ledgergrid/revision' -ne $trial) {throw 'Revision mismatch'}
        foreach ($role in 'api','worker','publisher') {
            if ((kubectl -n $ns get deploy "lg-$role" -o jsonpath='{.spec.template.spec.containers[0].image}') -ne "ledgergrid-local:$Tag") {throw 'Candidate image mismatch'}
        }
        & "$PSScriptRoot/kind-smoke.ps1"
    } finally {
        helm rollback lg $before -n $ns --wait --timeout 3m
    }
    if ((kubectl -n $ns get deploy lg-api -o json | ConvertFrom-Json).spec.template.metadata.annotations.'ledgergrid/revision' -ne $original) {throw 'Rollback mismatch'}
    foreach ($role in 'api','worker','publisher') {
        if ((kubectl -n $ns get deploy "lg-$role" -o jsonpath='{.spec.template.spec.containers[0].image}') -ne $image) {throw 'Restored image mismatch'}
    }
    & "$PSScriptRoot/kind-smoke.ps1"
}
foreach ($role in 'api','worker','publisher') {kubectl -n $ns rollout status "deployment/lg-$role" --timeout=120s}
kubectl -n $ns get pods
helm history lg -n $ns
