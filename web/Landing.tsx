import './landing.css'

const github = 'https://github.com/amshithnair/ledgergrid'
const problems = [
  { title: 'A repayment arrives twice', detail: 'Redeliver an event after the worker commits and before Kafka receives an acknowledgment. Confirm the loan balance and journal changed once.', label: 'Idempotency and redelivery' },
  { title: 'The books disagree', detail: 'Compare the ledger against an independent manifest. Inspect amount, currency, missing, and unexpected entries in a saved reconciliation run.', label: 'Reconciliation' },
  { title: 'A worker goes down', detail: 'Stop a worker while commands are in flight. Follow recovery from the outbox through Kafka and check the resulting audit chain.', label: 'Recovery and audit' },
]

export function Landing() {
  return <div className="landing">
    <div className="landing-shell">
      <div className="landing-top">
        <a className="landing-brand" href="/" aria-label="Ledgergrid home"><img src="/ledgergrid.svg" alt=""/>LEDGERGRID</a>
        <nav aria-label="Main navigation">
          <a href="#failure-cases">Failure cases</a>
          <a href={github} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a className="landing-link" href="/login">Open console</a>
        </nav>
      </div>
      <div className="landing-hero">
        <div className="landing-intro">
          <p className="landing-kicker"><i/> Synthetic lending systems lab</p>
          <h1>One repayment.<br/>One posting.</h1>
          <p className="landing-lede">Explore how a lending backend keeps its ledger consistent when events repeat, workers crash, or external records disagree.</p>
          <div className="landing-actions">
            <a className="landing-primary" href="/login">Sign in to the console <span aria-hidden="true">↗</span></a>
            <a href={github} target="_blank" rel="noreferrer">Explore on GitHub ↗</a>
          </div>
        </div>
        <figure className="landing-figure" aria-label="Illustration of two deliveries producing one ledger posting">
          <div className="landing-orbit" aria-hidden="true"/>
          <div className="landing-stack" aria-hidden="true">
            <div className="landing-plate landing-plate-bottom"><span>JOURNAL</span><span>01</span></div>
            <div className="landing-plate landing-plate-middle"><span>WORKER</span><span>✓</span></div>
            <div className="landing-plate landing-plate-top"><span>REPAYMENT</span><span>×2</span><b>↘</b></div>
          </div>
          <figcaption><span>EVENT DELIVERY → POSTING</span><span>ILLUSTRATED FLOW</span></figcaption>
        </figure>
      </div>
      <div className="landing-flow" aria-label="Data flow">
        <span>API</span><b aria-hidden="true">→</b><span>PostgreSQL outbox</span><b aria-hidden="true">→</b><span>Kafka</span><b aria-hidden="true">→</b><span>Worker</span><b aria-hidden="true">→</b><span>Ledger &amp; audit</span>
      </div>
      <div className="landing-section" id="failure-cases">
        <p className="landing-kicker">Failure cases</p>
        <h2>See what happens when<br/>the happy path breaks.</h2>
        <div className="landing-cases">{problems.map(p=><div className="landing-case" key={p.title}>
          <small>{p.label}</small><h3>{p.title}</h3><p>{p.detail}</p>
        </div>)}</div>
      </div>
      <div className="landing-guide">
        <div><p className="landing-kicker">Try it</p><h2>Follow a synthetic INR loan.</h2></div>
        <ol>
          <li><strong>Run the scenario.</strong> Start the Compose stack from GitHub and submit the smoke fixture, or use the signed-in homelab console to inspect existing runs.</li>
          <li><strong>Trace the money.</strong> Inspect funding, two repayments, six balanced journal legs, and the resulting closed loan.</li>
          <li><strong>Check recovery.</strong> Compare expected and observed entries. An operator can replay an eligible failed command while a viewer inspects the audit trail.</li>
        </ol>
      </div>
      <footer className="landing-footer"><span>Ledgergrid · Synthetic data only</span><a href={github} target="_blank" rel="noreferrer">GitHub repository ↗</a></footer>
    </div>
  </div>
}
