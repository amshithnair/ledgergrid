#!/bin/sh
# Run as root inside the dedicated LedgergridCI Ubuntu distribution.
set -eu

controller=/srv/lg-controller
agent=/srv/lg-agent
tools=/opt/lg-tools
url=http://127.0.0.1:18087
tool_path="$tools/bin:$tools/go/bin:$tools/node-v22.23.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin"

test "$(id -u)" -eq 0
test -f "$tools/ledgergrid.bundle"
test -f "$tools/jenkins.war"
test "$(findmnt -n -o FSTYPE /)" = ext4
if findmnt -rn -o TARGET -t 9p,drvfs | grep -Eq '^/mnt/[a-z](/|$)'; then
    echo 'Disable Windows drive mounts in the CI distribution before starting Jenkins.' >&2
    exit 1
fi

systemctl start docker
test -S /run/docker.sock
install -d /usr/local/lib/docker/cli-plugins
install -m 0755 "$tools/cli-plugins/docker-compose" /usr/local/lib/docker/cli-plugins/docker-compose
install -m 0755 "$tools/cli-plugins/docker-buildx" /usr/local/lib/docker/cli-plugins/docker-buildx
runuser -u lgagent -- docker info --format 'Dedicated Docker engine {{.ServerVersion}}'

chmod 0700 "$controller" "$agent"
install -d -o lgagent -g lgagent "$agent/workspace"
if [ ! -d "$agent/workspace/ledgergrid/.git" ]; then
    runuser -u lgagent -- git clone --branch main "$tools/ledgergrid.bundle" "$agent/workspace/ledgergrid"
else
    runuser -u lgagent -- git -C "$agent/workspace/ledgergrid" pull --ff-only "$tools/ledgergrid.bundle" main
fi
install -m 0600 -o lgcontroller -g lgcontroller "$agent/workspace/ledgergrid/Jenkinsfile" "$controller/LedgergridPipeline"

cat >"$controller/init.groovy.d/ledgergrid.groovy" <<'GROOVY'
import hudson.model.Node
import hudson.security.FullControlOnceLoggedInAuthorizationStrategy
import hudson.security.HudsonPrivateSecurityRealm
import hudson.slaves.DumbSlave
import hudson.slaves.JNLPLauncher
import jenkins.model.Jenkins
import org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition
import org.jenkinsci.plugins.workflow.job.WorkflowJob

def jenkins = Jenkins.get()
def credentials = new File(jenkins.rootDir, 'local-admin.secret')
if (!credentials.exists()) {
    def password = UUID.randomUUID().toString() + UUID.randomUUID().toString()
    def realm = new HudsonPrivateSecurityRealm(false)
    realm.createAccount('ledgergrid-admin', password)
    jenkins.setSecurityRealm(realm)
    credentials.text = password
}
def authorization = new FullControlOnceLoggedInAuthorizationStrategy()
authorization.setAllowAnonymousRead(false)
jenkins.setAuthorizationStrategy(authorization)
jenkins.setNumExecutors(0)
if (!jenkins.getNode('ledgergrid-isolated')) {
    def node = new DumbSlave('ledgergrid-isolated', '/srv/lg-agent', new JNLPLauncher())
    node.setNumExecutors(1)
    node.setMode(Node.Mode.EXCLUSIVE)
    node.setLabelString('ledgergrid-linux')
    jenkins.addNode(node)
}
jenkins.save()
def secret = jenkins.getComputer('ledgergrid-isolated').getJnlpMac()
new File(jenkins.rootDir, 'agent.secret').text = secret
def job = jenkins.getItem('ledgergrid') ?: jenkins.createProject(WorkflowJob, 'ledgergrid')
job.definition = new CpsFlowDefinition(new File(jenkins.rootDir, 'LedgergridPipeline').text, true)
job.save()
job.scheduleBuild2(0)
GROOVY
chown lgcontroller:lgcontroller "$controller/init.groovy.d/ledgergrid.groovy"

systemd-run --collect --unit ledgergrid-jenkins --uid lgcontroller --setenv="JENKINS_HOME=$controller" java -Djenkins.install.runSetupWizard=false -Xmx640m -jar "$tools/jenkins.war" --httpListenAddress=127.0.0.1 --httpPort=18087
downloaded=no
for attempt in $(seq 1 60); do
    if [ -s "$controller/agent.secret" ] && curl -fsS --config - -o "$agent/agent.jar" "$url/jnlpJars/agent.jar" <<EOF
user = "ledgergrid-admin:$(cat "$controller/local-admin.secret")"
EOF
    then
        downloaded=yes
        break
    fi
    systemctl is-active --quiet ledgergrid-jenkins || exit 1
    sleep 2
done
test "$downloaded" = yes
test -s "$agent/agent.jar"
install -m 0600 -o lgagent -g lgagent "$controller/agent.secret" "$agent/.secret"
systemd-run --collect --unit ledgergrid-jenkins-agent --uid lgagent --setenv="PATH=$tool_path" java -jar "$agent/agent.jar" -url "$url" -webSocket -secret "@$agent/.secret" -name ledgergrid-isolated -workDir "$agent"
