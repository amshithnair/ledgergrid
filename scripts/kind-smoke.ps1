$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$env:KUBECONFIG=Join-Path $PWD '.local/kind.yaml'
if ((kubectl config current-context) -ne 'kind-ledgergrid-phase6') {throw 'Wrong cluster'}
$log=Join-Path $PWD ".local/forward-$PID.log"
$forward=Start-Process -FilePath kubectl -ArgumentList '-n','ledgergrid','port-forward','--address','127.0.0.1','svc/lg-api','18081:8080' -WindowStyle Hidden -RedirectStandardOutput $log -PassThru
try {
    for ($i=0;$i -lt 50;$i++) {
        if ($forward.HasExited) {throw 'Port forward failed'}
        if (Select-String -Quiet -SimpleMatch 'Forwarding from 127.0.0.1:18081' -Path $log) {break}
        Start-Sleep -Milliseconds 300
    }
    if ($i -eq 50) {throw 'Port forward timed out'}
    Invoke-WebRequest http://127.0.0.1:18081/health/ready -TimeoutSec 10 | Select-Object StatusCode
    node scripts/smoke.mjs --kind
} finally {
    if (!$forward.HasExited) {$forward.Kill()}
}
