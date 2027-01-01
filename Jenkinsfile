pipeline {
  agent { label 'ledgergrid-linux' }
  options {
    disableConcurrentBuilds()
    timeout(time: 45, unit: 'MINUTES')
    timestamps()
  }
  environment {
    CHECKPOINT_DISABLE = '1'
    TF_IN_AUTOMATION = 'true'
    GOMAXPROCS = '2'
  }
  stages {
    stage('Source and unit tests') {
      steps {
        sh '''
          set -eu
          test ! -e .env
          mkdir -p .local/reports
          git rev-parse HEAD | tee .local/reports/revision.txt
          git diff --exit-code HEAD -- .
          go mod verify
          go vet -tags nomsgpack ./...
          go test -tags nomsgpack ./...
          node scripts/check-openapi.mjs
          go test -fuzz=FuzzRepayment -fuzztime=10s ./internal/domain
          trivy fs --scanners secret --exit-code 1 --skip-dirs .local .
        '''
      }
    }
    stage('Console') {
      steps {
        sh 'node --test deploy/homelab/session-gateway.test.mjs'
        dir('web') {
          sh 'npm ci && npm run build && VITE_SESSION_AUTH=1 npm run build'
        }
      }
    }
    stage('Infrastructure') {
      steps {
        sh '''
          set -eu
          helm lint deploy/helm/ledgergrid
          helm lint deploy/helm/ledgergrid -f deploy/aws/example.yaml
          helm template lg deploy/helm/ledgergrid -f deploy/aws/example.yaml > .local/reports/aws.yaml
          grep -q 'name: LEDGERGRID_PROFILE, value: aws' .local/reports/aws.yaml
          if grep -q 'OPERATOR_TOKEN' .local/reports/aws.yaml; then exit 1; fi
          helm template lg deploy/helm/ledgergrid > .local/reports/helm.yaml
          awk '/^          [a-zA-Z]+:/ {section=$1}
               /name: REQUIRE_NAMED_OPERATORS/ {if(section!="env:") exit 1; found++}
               END {if(found!=1) exit 1}' .local/reports/helm.yaml
          kubectl kustomize deploy/argocd > .local/reports/gitops.yaml
          cd deploy/terraform/gcp
          terraform fmt -recursive -check
          terraform init -backend=false -input=false -lockfile=readonly
          terraform validate
          terraform test -no-color
        '''
      }
    }
    stage('PostgreSQL and Kafka race suite') {
      steps {
        sh 'sh scripts/ci-proof.sh'
      }
    }
    stage('Build and scan immutable candidate') {
      steps {
        sh '''
          set -eu
          tag="ledgergrid-local:$(git rev-parse HEAD)"
          docker build --pull --tag "$tag" .
          docker image inspect --format '{{.Id}}' "$tag" > .local/reports/image-id.txt
          trivy image --image-src docker --scanners vuln --severity HIGH,CRITICAL --exit-code 1 --format json --output .local/reports/trivy.json "$tag"
        '''
      }
    }
  }
  post {
    always {
      archiveArtifacts artifacts: '.local/reports/*', allowEmptyArchive: true, fingerprint: true
    }
  }
}
