import { useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { MotionPathPlugin } from 'gsap/MotionPathPlugin'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  GitBranch,
  Menu,
  RotateCcw,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import 'lenis/dist/lenis.css'
import './landing.css'

gsap.registerPlugin(useGSAP, MotionPathPlugin, ScrollTrigger)

const github = 'https://github.com/amshithnair/ledgergrid'
const source = `${github}/blob/main`

const sections = [
  { href: '#platform', label: 'Platform' },
  { href: '#architecture', label: 'Architecture' },
  { href: '#proof', label: 'Proof' },
  { href: `${source}/README.md`, label: 'Docs' },
]

const quickStart = `node scripts/init.mjs
docker compose build api
docker compose up -d --no-build --wait
node scripts/smoke.mjs --recovery`

const snippets = {
  quick: quickStart,
  api: `GET /api/v1/loans/{loan_id}/journal
GET /api/v1/audit/verify
GET /api/v1/reconciliation/runs`,
  recovery: `node scripts/smoke.mjs --recovery
# Inspect the replay result and six balanced legs`,
}

type SimulationPhase = 'ready' | 'committed' | 'interrupted' | 'redelivered' | 'reconciled'
type Snippet = keyof typeof snippets

function isSnippet(value: string): value is Snippet {
  return Object.prototype.hasOwnProperty.call(snippets, value)
}

function formatInrMinor(minor: number) {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError('INR minor units must be a non-negative safe integer.')
  }
  const rupees = Math.floor(minor / 100).toLocaleString('en-IN')
  const paise = String(minor % 100).padStart(2, '0')
  return `INR ${rupees}.${paise}`
}

function BrandMark() {
  return <img className="brand-mark" src="/ledgergrid.svg" width="32" height="32" alt=""/>
}

function HeroArtifact() {
  return (
    <figure className="hero-art" aria-label="Illustrative ledger entry showing one repayment posted once">
      <div className="hero-art__backprint" aria-hidden="true">LG / 016</div>
      <div className="ledger-sheet">
        <div className="ledger-sheet__head">
          <span>LEDGERGRID / EVENT TRACE</span>
          <span>ILLUSTRATIVE</span>
        </div>
        <div className="ledger-sheet__meta">
          <div><small>COMMAND</small><b>repayment · INR</b></div>
          <div><small>REFERENCE</small><b>repay-0042</b></div>
          <div><small>DELIVERIES</small><b>02</b></div>
        </div>
        <svg className="ledger-route" viewBox="0 0 520 126" fill="none" aria-hidden="true">
          <path d="M22 76H166C198 76 198 30 230 30H335C366 30 366 92 398 92H498" stroke="#516d61" strokeWidth="1.5" strokeDasharray="4 5"/>
          <path id="transaction-route" d="M22 76H166C198 76 198 30 230 30H335C366 30 366 92 398 92H498" stroke="#39856c" strokeWidth="2"/>
          <circle cx="22" cy="76" r="5" fill="#0d2724"/>
          <circle cx="230" cy="30" r="5" fill="#0d2724"/>
          <circle cx="498" cy="92" r="5" fill="#0d2724"/>
          <circle id="transaction-packet" r="5" fill="#39856c"/>
        </svg>
        <div className="ledger-route__labels">
          <span>OUTBOX</span><span>WORKER</span><span>JOURNAL</span>
        </div>
        <div className="journal-lines">
          <div><span>DR · Cash clearing</span><b>{formatInrMinor(40000)}</b></div>
          <div><span>CR · Loan receivable</span><b>{formatInrMinor(40000)}</b></div>
        </div>
        <div className="ledger-sheet__foot"><span>COMMIT DURABLE</span><b>POSTED ONCE <Check size={13}/></b></div>
      </div>
      <figcaption>01 / ONE COMMIT · TWO DELIVERIES · ONE JOURNAL EFFECT</figcaption>
    </figure>
  )
}

function DuplicateScene() {
  return (
    <div className="scene scene--duplicate" role="img" aria-label="Two redelivered messages converge on one durable financial posting">
      <div className="scene__header"><span>REDELIVERY WINDOW</span><span>COMMIT → OFFSET</span></div>
      <div className="delivery-row"><span className="delivery-row__id">event / 8d2a</span><span>delivery 01</span><b>APPLIED</b></div>
      <div className="delivery-row delivery-row--repeat"><span className="delivery-row__id">event / 8d2a</span><span>delivery 02</span><b>NO-OP</b></div>
      <div className="scene__result"><span>JOURNAL EFFECTS</span><b>01</b><span>same durable outcome</span></div>
    </div>
  )
}

function ReconciliationScene() {
  return (
    <div className="scene scene--reconcile" role="img" aria-label="Illustrative expected and observed records with one amount mismatch">
      <div className="reconcile-column">
        <div className="reconcile-column__title">EXPECTED / MANIFEST</div>
        <div><span>FUND · INR</span><b>+120000</b></div>
        <div><span>PAY · INR</span><b>+40000</b></div>
        <div><span>PAY · INR</span><b>+80000</b></div>
      </div>
      <div className="reconcile-column">
        <div className="reconcile-column__title">OBSERVED / SNAPSHOT</div>
        <div><span>FUND · INR</span><b>+120000</b></div>
        <div className="reconcile-column__mismatch"><span>PAY · INR</span><b>+40001 <em>AMOUNT</em></b></div>
        <div><span>PAY · INR</span><b>+80000</b></div>
      </div>
      <div className="scene__foot">ILLUSTRATIVE DATA / NOT A LIVE ACCOUNT</div>
    </div>
  )
}

function AuditScene() {
  return (
    <div className="scene scene--audit" role="img" aria-label="Balanced debit and credit journal legs joined by an audit chain">
      <div className="audit-mark"><span>DR</span><b>40,000</b><small>Cash clearing</small></div>
      <div className="audit-chain"><span/><span/><span/><span/><span/></div>
      <div className="audit-mark audit-mark--dark"><span>CR</span><b>40,000</b><small>Loan receivable</small></div>
      <div className="scene__foot">INTEGER MINOR UNITS · SHA-256 AUDIT CHAIN</div>
    </div>
  )
}

function ArchitectureMap() {
  const nodes = [
    ['01', 'Client', 'Synthetic command'],
    ['02', 'Go API', 'Command + outbox'],
    ['03', 'PostgreSQL', 'Durable state'],
    ['04', 'Kafka', 'At-least-once delivery'],
    ['05', 'Worker', 'Idempotent apply'],
    ['06', 'Journal', 'Balanced legs + audit'],
  ]
  return (
    <div className="architecture-map" aria-label="Ledgergrid event processing path">
      {nodes.map(([n, name, detail], index) => (
        <div className="architecture-node" key={n}>
          <small>{n}</small>
          <b>{name}</b>
          <span>{detail}</span>
          {index < nodes.length - 1 && <ArrowRight className="architecture-node__arrow" size={16} aria-hidden="true"/>}
        </div>
      ))}
    </div>
  )
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [phase, setPhase] = useState<SimulationPhase>('ready')
  const [snippet, setSnippet] = useState<Snippet>('quick')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lenis = new Lenis({
      anchors: true,
      lerp: 0.085,
      smoothWheel: true,
    })
    const removeScrollListener = lenis.on('scroll', ScrollTrigger.update)
    const raf = (time: number) => lenis.raf(time * 1000)
    gsap.ticker.add(raf)

    const intro = gsap.timeline({ defaults: { ease: 'power3.out' } })
    intro
      .fromTo('.hero__eyebrow', { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 0.55 })
      .fromTo('.hero__title-line', { autoAlpha: 0, y: 26, clipPath: 'inset(0 0 100% 0)' }, { autoAlpha: 1, y: 0, clipPath: 'inset(0 0 0% 0)', duration: 0.8, stagger: 0.12 }, '-=0.15')
      .fromTo('.hero__summary, .hero__actions', { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 0.55, stagger: 0.1 }, '-=0.2')
      .fromTo('.hero-art', { autoAlpha: 0, y: 20, rotate: 0.8 }, { autoAlpha: 1, y: 0, rotate: 0, duration: 0.75 }, '-=0.35')

    gsap.utils.toArray<HTMLElement>('[data-reveal]', root.current).forEach((element, index) => {
      gsap.fromTo(element, { autoAlpha: 0, y: 46, scale: 0.985 }, {
        autoAlpha: 1,
        y: 0,
        scale: 1,
        duration: 0.9,
        delay: Math.min(index % 3, 2) * 0.06,
        ease: 'power3.out',
        immediateRender: false,
        scrollTrigger: { trigger: element, start: 'top 84%', once: true },
      })
    })

    const path = root.current?.querySelector<SVGPathElement>('#transaction-route')
    const packet = root.current?.querySelector<SVGCircleElement>('#transaction-packet')
    if (path && packet) {
      gsap.to(packet, {
        duration: 4.2,
        repeat: -1,
        ease: 'none',
        motionPath: { path, align: path, alignOrigin: [0.5, 0.5] },
        scrollTrigger: {
          trigger: '.hero-art',
          start: 'top bottom',
          end: 'bottom top',
          toggleActions: 'play pause resume pause',
        },
      })
    }

    return () => {
      gsap.ticker.remove(raf)
      removeScrollListener()
      lenis.destroy()
    }
  }, { scope: root })

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(snippets[snippet])
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
    window.setTimeout(() => setCopyState('idle'), 1600)
  }

  const committed = phase !== 'ready'
  const outstanding = committed ? 80000 : 120000
  const ack = phase === 'ready' ? 'NOT SENT' : phase === 'committed' || phase === 'interrupted' ? 'PENDING' : 'COMMITTED'
  const lifecycle = {
    ready: 'READY',
    committed: 'DURABLE COMMIT',
    interrupted: 'WORKER STOPPED',
    redelivered: 'DUPLICATE ACKED',
    reconciled: 'RECONCILED',
  }[phase]

  return (
    <div className="landing" id="top" ref={root}>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="Ledgergrid homepage"><BrandMark/><span>LEDGERGRID</span></a>
        <button className="menu-toggle" type="button" aria-controls="site-nav" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
          {menuOpen ? <X size={18}/> : <Menu size={18}/>}<span>{menuOpen ? 'Close' : 'Menu'}</span>
        </button>
        <nav className={menuOpen ? 'site-nav site-nav--open' : 'site-nav'} id="site-nav" aria-label="Main navigation">
          {sections.map(item => <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)}>{item.label}</a>)}
          <a href="/login" onClick={() => setMenuOpen(false)}>Console</a>
        </nav>
        <Button asChild size="small" variant="accent" className="header-source">
          <a href={github} target="_blank" rel="noreferrer">Source <ArrowUpRight size={14}/></a>
        </Button>
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero__copy">
            <p className="hero__eyebrow"><span className="status-dot"/> INDEPENDENT FINANCIAL RELIABILITY LAB</p>
            <h1 id="hero-title" className="hero__title">
              <span className="hero__title-line">Every transaction.</span>
              <span className="hero__title-line hero__title-line--accent">Accounted for.</span>
            </h1>
            <p className="hero__summary">One place to trace a repayment, reconcile the ledger, and prove recovery. Built for the moments when distributed systems fail.</p>
            <div className="hero__actions">
              <Button asChild variant="accent">
                <a href="/login">Open the console <ArrowRight size={16}/></a>
              </Button>
              <a className="underlined-link" href="#simulation">Explore the interactive lab <ArrowDownRight size={14}/></a>
            </div>
          </div>
          <div className="product-stage">
            <div className="product-stage__bar"><span><i/><i/><i/></span><span>LEDGERGRID / OPERATIONS</span><span>SYNTHETIC PREVIEW</span></div>
            <div className="product-stage__body">
              <aside className="product-stage__rail" aria-hidden="true"><BrandMark/><span>Overview</span><span>Events</span><span>Journal</span><span>Reconcile</span></aside>
              <div className="product-stage__workspace">
                <div className="product-stage__heading"><div><small>YOUR RELIABILITY WORKSPACE</small><h2>A clear view of every effect.</h2></div><span className="product-stage__badge">Illustrative data</span></div>
                <div className="product-stage__metrics"><div><small>COMMAND</small><strong>repay-0042</strong></div><div><small>DELIVERIES</small><strong>02 <em>received</em></strong></div><div><small>JOURNAL EFFECTS</small><strong>01 <em>applied</em></strong></div></div>
                <HeroArtifact/>
              </div>
            </div>
          </div>
          <div className="hero__folio" aria-hidden="true"><span>01</span><span>FINANCIAL SYSTEMS / 2027</span></div>
        </section>

        <section className="system-strip" aria-label="Technology ecosystem" data-reveal>
          <span>BUILT WITH</span>
          <div><b>Go</b><i/><b>PostgreSQL</b><i/><b>Kafka</b><i/><b>Temporal</b><i/><b>Kubernetes</b><i/><b>OpenTelemetry</b></div>
        </section>

        <section className="statement section-wrap" data-reveal>
          <p className="eyebrow">THE FAILURE WINDOW / 01</p>
          <div className="statement__body">
            <h2>A message can return.<br/><em>The balance must not.</em></h2>
            <p>LEDGERGRID tests the uncomfortable seconds between a database commit and a message acknowledgement—and keeps the result inspectable.</p>
          </div>
          <div className="proof-ribbon" id="proof">
            <a href={`${source}/docs/experiments/repayments.md`}><strong>120/120</strong><span>synthetic loans closed</span></a>
            <a href={`${source}/docs/experiments/repayments.md`}><strong>720</strong><span>balanced journal legs</span></a>
            <a href={`${source}/docs/experiments/repayments.md`}><strong>0</strong><span>net imbalance</span></a>
            <span className="proof-ribbon__note">LOCAL REPAYMENT TRIAL · 31 DEC 2026</span>
          </div>
        </section>

        <section className="feature feature--dark section-wrap" id="platform" data-reveal>
          <div className="feature__copy">
            <p className="eyebrow">01 / TRANSACTION INTEGRITY</p>
            <h2>One posting.<br/><em>Even after the retry.</em></h2>
            <p>Command and outbox commit atomically. The worker checks durable outcomes and business-level idempotency before applying financial intent.</p>
            <a className="underlined-link" href={`${source}/docs/adr/002-integrity.md`}>Integrity decisions <ArrowUpRight size={14}/></a>
          </div>
          <DuplicateScene/>
        </section>

        <section className="feature feature--paper section-wrap" data-reveal>
          <div className="feature__copy">
            <p className="eyebrow">02 / RECONCILIATION</p>
            <h2>Find the one line<br/><em>that doesn’t belong.</em></h2>
            <p>Compare an independent manifest with a repeatable-read journal snapshot. Preserve amount, currency, type, missing and unexpected differences.</p>
            <a className="underlined-link" href={`${source}/docs/experiments/core.md`}>Reconciliation evidence <ArrowUpRight size={14}/></a>
          </div>
          <ReconciliationScene/>
        </section>

        <section className="feature feature--journal section-wrap" data-reveal>
          <div className="feature__copy">
            <p className="eyebrow">03 / AUDIT & ACCOUNTING</p>
            <h2>Make each financial effect <em>traceable.</em></h2>
            <p>Funding and repayments create balanced debit/credit legs in integer minor units, with actor identity and hash-chain verification.</p>
            <a className="underlined-link" href={`${source}/docs/adr/002-integrity.md`}>Accounting decisions <ArrowUpRight size={14}/></a>
          </div>
          <AuditScene/>
        </section>

        <section className="architecture section-wrap" id="architecture" data-reveal>
          <div className="architecture__heading">
            <p className="eyebrow">A SMALL SYSTEM, CLEAR BOUNDARIES</p>
            <h2>One coherent<br/><em>reliability system.</em></h2>
          </div>
          <ArchitectureMap/>
          <p className="architecture__note">Temporal coordinates lifecycle activities. Reconciliation compares an independent manifest with the journal. Prometheus, Grafana, Alertmanager and OpenTelemetry observe the services.</p>
        </section>

        <section className="evidence section-wrap" data-reveal>
          <div className="evidence__intro">
            <p className="eyebrow">ENGINEERING PROOF / LOCAL TRIALS</p>
            <h2>Observed in the lab.<br/><em>Not promised in production.</em></h2>
            <p>Single-machine synthetic tests. Each result includes its context and limits.</p>
          </div>
          <div className="evidence-list">
            <a href={`${source}/docs/experiments/core.md`}><span>COMMIT BEFORE ACK</span><b>Kafka offsets 0, 0, 1; duplicate delivery did not create another posting.</b><ArrowUpRight size={17}/></a>
            <a href={`${source}/docs/experiments/repayments.md`}><span>REPAYMENT PROFILE</span><b>p95 command completion 115.04 ms; p95 lifecycle 2.61 s including polling.</b><ArrowUpRight size={17}/></a>
            <a href={`${source}/docs/experiments/phase6.md`}><span>RESTORE EXERCISE</span><b>12 table fingerprints matched; no unbalanced entries in the verified snapshot.</b><ArrowUpRight size={17}/></a>
          </div>
          <p className="evidence__limit">The initial repayment run dropped nine iterations before Kafka routing was repaired. The repeat run was one synthetic loan per second for two minutes on one local machine. These measurements are not an SLA.</p>
        </section>

        <section className="simulation section-wrap" id="simulation" data-reveal>
          <div className="simulation__intro">
            <p className="eyebrow">ILLUSTRATIVE SIMULATION / NO BACKEND</p>
            <h2>Commit. Interrupt.<br/><em>Redeliver safely.</em></h2>
            <p>Step through the commit-before-ack gap with a synthetic INR repayment. No API calls or operator actions occur.</p>
            <a className="underlined-link" href={`${source}/docs/experiments/core.md`}>Reproduce the real test <ArrowUpRight size={14}/></a>
          </div>
          <Card className="sim-card">
            <CardHeader className="sim-card__header">
              <div><span className="eyebrow">EVENT TRACE / 00042</span><CardTitle>Worker delivery</CardTitle></div>
              <span className={`phase-tag phase-tag--${phase}`}>{lifecycle}</span>
            </CardHeader>
            <CardContent>
              <div className="sim-table">
                <div><span>Commit status</span><b>{committed ? 'DURABLE' : 'NOT STARTED'}</b></div>
                <div><span>Kafka acknowledgement</span><b>{ack}</b></div>
                <div><span>Outstanding principal</span><b>{formatInrMinor(outstanding)}</b></div>
                <div><span>Journal debit / credit</span><b>{committed ? `${formatInrMinor(40000)} / ${formatInrMinor(40000)}` : `${formatInrMinor(0)} / ${formatInrMinor(0)}`}</b></div>
                <div><span>Posting count</span><b>{committed ? '1' : '0'}</b></div>
                <div><span>Reconciliation</span><b>{phase === 'reconciled' ? 'MATCH' : 'NOT RUN'}</b></div>
              </div>
              <div className="sim-card__controls">
                <Button variant="control" disabled={phase !== 'ready'} onClick={() => setPhase('committed')}>Run repayment <ArrowRight size={15}/></Button>
                <Button variant="control" disabled={phase !== 'committed'} onClick={() => setPhase('interrupted')}>Interrupt worker</Button>
                <Button variant="control" disabled={phase !== 'interrupted'} onClick={() => setPhase('redelivered')}>Resume & redeliver</Button>
                <Button variant="control" disabled={phase !== 'redelivered'} onClick={() => setPhase('reconciled')}>Reconcile <Check size={15}/></Button>
                <Button variant="ghost" size="small" onClick={() => setPhase('ready')}><RotateCcw size={14}/> Reset</Button>
              </div>
              {phase === 'redelivered' || phase === 'reconciled' ? <p className="sim-card__result" aria-live="polite"><Check size={15}/> Duplicate was acknowledged. The durable journal still contains one posting.</p> : null}
            </CardContent>
          </Card>
        </section>

        <section className="deployment section-wrap" data-reveal>
          <div>
            <p className="eyebrow">DEPLOYMENT / HONEST STATUS</p>
            <h2>Designed for repeatable delivery.</h2>
            <p>Compose, Helm, Jenkins and Argo CD are exercised in local labs. The AWS design is documented but not deployed or verified.</p>
            <a className="underlined-link" href={`${source}/docs/runbooks/aws.md`}>AWS pilot runbook <ArrowUpRight size={14}/></a>
          </div>
          <div className="deployment-stamp">
            <span>DOCUMENTED PILOT</span>
            <strong>EKS · RDS · MSK</strong>
            <small>AWS deployment not yet verified</small>
          </div>
        </section>

        <section className="developer section-wrap" data-reveal>
          <div className="developer__intro">
            <p className="eyebrow">FOR THE ENGINEER ON CALL</p>
            <h2>Run the lab.<br/><em>See the whole trail.</em></h2>
            <p>Start the synthetic workload locally. Review the API contract, recovery runbook and experiment notes alongside the code.</p>
            <Button asChild variant="accent"><a href={`${source}/docs/runbooks/platform.md`}>Local setup guide <ArrowUpRight size={14}/></a></Button>
          </div>
          <Card className="code-card">
            <Tabs value={snippet} onValueChange={value => { if (isSnippet(value)) setSnippet(value) }}>
              <div className="code-card__bar">
                <TabsList aria-label="Developer examples">
                  <TabsTrigger value="quick">Quick start</TabsTrigger>
                  <TabsTrigger value="api">API</TabsTrigger>
                  <TabsTrigger value="recovery">Recovery</TabsTrigger>
                </TabsList>
                <Button variant="ghost" size="small" onClick={copySnippet} aria-label="Copy selected example">
                  {copyState === 'copied' ? <Check size={14}/> : <Copy size={14}/>}
                  <span>{copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}</span>
                </Button>
              </div>
              {Object.entries(snippets).map(([key, text]) => (
                <TabsContent value={key} key={key} className="code-card__content">
                  <pre><code>{text}</code></pre>
                </TabsContent>
              ))}
            </Tabs>
            <div className="code-card__foot"><span>NODE.JS 22 · DOCKER COMPOSE V2</span><a href={`${source}/api/openapi.yaml`}>OpenAPI contract <ArrowUpRight size={13}/></a></div>
          </Card>
        </section>

        <section className="closing section-wrap" data-reveal>
          <p className="eyebrow">LEDGERGRID / SYNTHETIC FINANCIAL WORKLOADS</p>
          <h2>Build for failure.<br/><em>Prove the recovery.</em></h2>
          <div className="closing__actions">
            <Button asChild variant="accent"><a href={github} target="_blank" rel="noreferrer">Explore the project <ArrowUpRight size={15}/></a></Button>
            <Button asChild variant="outline"><a href="/login">Open operations console <ArrowRight size={15}/></a></Button>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <a className="brand" href="#top"><BrandMark/><span>LEDGERGRID</span></a>
        <p>Designed and engineered by Amshith Nair.<br/>Independent project. Synthetic financial workloads only. No real funds or financial-institution affiliation.</p>
        <div className="site-footer__links">
          <a href={`${source}/docs/experiments/repayments.md`}>Experiments</a>
          <a href={`${source}/docs/runbooks/recovery.md`}>Recovery</a>
          <a href={`${source}/api/openapi.yaml`}>API</a>
          <a href={github} target="_blank" rel="noreferrer" aria-label="GitHub"><GitBranch size={16}/></a>
        </div>
      </footer>
    </div>
  )
}
