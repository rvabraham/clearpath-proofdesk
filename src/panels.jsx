import { AlertTriangle } from 'lucide-react'
import { fields } from './review-model.mjs'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const time = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
export const day = value => value ? date.format(new Date(value)) : '—'
export const timestamp = value => value ? `${time.format(new Date(value))} UTC` : '—'
export const factNames = {
  product: 'Product', interestRate: 'Interest rate', apr: 'APR', introApr: 'Intro APR',
  introMonths: 'Intro period', annualFee: 'Annual fee', termYears: 'Term', termMonths: 'Term',
  rateType: 'Rate type', minApr: 'Minimum APR', maxApr: 'Maximum APR', aprRange: 'Ongoing APR',
}
export const factValue = (key, value) => {
  if (value == null) return '—'
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(v => factValue('apr', v)).join('–')
  if (key === 'interestRate' || /apr/i.test(key)) return `${value}%`
  if (key === 'termYears') return `${value} years`
  if (key.endsWith('Months')) return `${value} months`
  if (key === 'annualFee') return `$${value.toLocaleString('en-US')}`
  return String(value)
}

export function Chip({ tone = 'neutral', children }) {
  return <span className={`chip chip-${tone}`}>{children}</span>
}

export function Panel({ title, sub, children, id }) {
  return <article className="panel-card" id={id}>
    <div className="panel-card-head"><h2 className="panel-label">{title}</h2>{sub && <span className="panel-sub">{sub}</span>}</div>
    <div className="panel-card-body">{children}</div>
  </article>
}

export function BlockingObservation({ findings, sources, version }) {
  const first = findings[0]
  if (!first) return null
  const source = sources.find(item => item.id === first.sourceId)
  const isFlagship = first.key === 'apr' && first.status === 'mismatch' && source?.id === 'harbor-rate-sheet'
  return <section className="blocking-strip" aria-label="Blocking observations">
    <div className="blocking-strip-left">
      <div className="blocking-icon" aria-hidden="true"><AlertTriangle size={15} strokeWidth={1.75} /></div>
      <p className="blocking-text">
        <strong>{isFlagship ? 'Blocking APR mismatch' : first.title}:</strong>{' '}
        {isFlagship ? `Creative states ${factValue('apr', first.actual)} APR, but rate sheet ${source.reference} records ${factValue('interestRate', source.facts.interestRate)} interest rate and ${factValue('apr', first.expected)} APR.` : first.detail}
      </p>
    </div>
    <Chip tone="blocked">{findings.length === 1 ? 'Approval blocked' : `${findings.length} approval blockers`}</Chip>
    {findings.length > 1 && <ul className="additional-findings">{findings.slice(1).map(finding => <li key={finding.id}>
      <strong>{finding.title}:</strong> {finding.detail}{finding.quote && <> <q>{finding.quote}</q></>}
    </li>)}</ul>}
    <span className="sr-only">Findings for version {version.number}.</span>
  </section>
}

function MarkedCopy({ text, finding }) {
  if (!finding?.quote) return text
  const index = text.toLowerCase().indexOf(finding.quote.toLowerCase())
  if (index === -1) return text
  return <>{text.slice(0, index)}<mark className="mismatch-mark">{text.slice(index, index + finding.quote.length)}</mark>{text.slice(index + finding.quote.length)}</>
}

export function Creative({ campaign, version, blockers }) {
  const headlineFlag = blockers.find(f => f.field === 'headline')
  return <Panel title="Creative submission" sub={`${campaign.channel} · v${version.number}`}>
    <div className={`claim-block${headlineFlag ? '' : ' claim-neutral'}`}>
      <div className="claim-block-top">
        <span className="field-label">Headline claim</span>
        {headlineFlag && <Chip tone="blocked">{headlineFlag.key === 'apr' && headlineFlag.status === 'mismatch' ? 'APR mismatch' : headlineFlag.title}</Chip>}
      </div>
      <p className="creative-headline">“<MarkedCopy text={version.headline} finding={headlineFlag} />”</p>
    </div>
    <div className="creative-field"><span className="field-label">Body copy</span><p className="creative-body">{version.body}</p></div>
    <div className="creative-field"><span className="field-label">Disclosure</span><p className="creative-disclosure">{version.disclosure || 'No disclosure submitted.'}</p></div>
  </Panel>
}

function EvidenceTable({ source, version }) {
  const { facts } = source
  const related = version?.findings.filter(f => f.sourceId === source.id || f.sourceIds?.includes(source.id)) || []
  const keys = Object.keys(facts)
  if (facts.termYears && facts.rateType && !related.some(f => ['termYears', 'rateType'].includes(f.key) && f.status !== 'matched')) keys.unshift('product')
  return <table className="evidence-table" aria-label={`Terms in ${source.reference}`}>
    <thead><tr><th scope="col">Term</th>{version && <th scope="col">Creative (v{version.number})</th>}<th scope="col">Source record</th></tr></thead>
    <tbody>{keys.filter(key => !(keys[0] === 'product' && ['termYears', 'rateType'].includes(key))).map(key => {
      const match = related.find(f => f.key === key && f.actual !== null && f.actual !== undefined)
      const productText = `${facts.termYears}-year ${facts.rateType}`
      const tricky = match?.status === 'mismatch'
      const actual = key === 'product' && version?.headline.toLowerCase().includes(productText) ? productText : factValue(key, match?.actual)
      const evidenceValue = key === 'product' ? productText : factValue(key, facts[key])
      const suffix = tricky && key === 'apr' ? ' APR' : ''
      return <tr key={key} className={tricky ? 'row-mismatch' : undefined}>
        <td>{tricky ? <strong>{factNames[key]}</strong> : factNames[key]}</td>
        {version && <td className={tricky ? 'val-diff' : undefined}>{actual}{suffix}</td>}
        <td className={tricky ? 'val-diff' : 'val-strong'}>{evidenceValue}{suffix}</td>
      </tr>
    })}</tbody>
  </table>
}

export function Source({ source, version, asOf }) {
  const expired = source.expiresOn < asOf
  const current = source.effectiveOn <= asOf && source.issuedOn <= asOf && !expired
  const flagship = source.id === 'harbor-rate-sheet'
  return <section className="source-doc">
    <div className="source-doc-header">
      <div>
        <h3 className="source-doc-title">{flagship ? 'Harbor Home Lending — Mortgage Rate Sheet' : source.title}</h3>
        <p className="source-doc-ref">{flagship ? 'Document HHL-30F-0512 · Section 2' : source.reference} · Effective {day(source.effectiveOn)}</p>
      </div>
      <Chip tone={current ? 'approved' : 'blocked'}>{current ? 'Current source' : expired ? 'Expired source' : 'Not yet effective'}</Chip>
    </div>
    <EvidenceTable source={source} version={version} />
    {source.summary && <div className="source-excerpt">
      <strong>{source.reference}:</strong>{' '}
      {flagship ? <>30-year fixed-rate purchase mortgage carries a <strong>5.75% interest rate</strong> and <strong>6.08% APR</strong> for eligible borrowers.</> : source.summary}
    </div>}
  </section>
}

export function Evidence({ sources, version, asOf }) {
  return <Panel title="Source evidence" sub={sources.length === 1 ? sources[0].reference : `${sources.length} attached`}>
    {sources.length ? sources.map(source => <Source key={source.id} source={source} version={version} asOf={asOf} />)
      : <p className="source-excerpt">No source evidence was attached to this version. Attach a product source on resubmission.</p>}
  </Panel>
}

export function Comparison({ previous, version, diff, docs }) {
  const print = value => Array.isArray(value)
    ? value.map(id => docs.find(doc => doc.id === id)?.reference ?? id).join(', ') || 'No sources attached'
    : value || 'Not supplied'
  return <Panel title="Revision diff" sub={`v${previous.number} → v${version.number}`}>
    {!diff.length && <p>No copy or evidence changed.</p>}
    {diff.map(change => <div className="creative-field" key={change.field}>
      <span className="field-label">{fields[change.field]}</span>
      <div className="diff-grid">
        <div className="creative-disclosure"><strong>v{previous.number} · Previous</strong><p>{print(change.before)}</p></div>
        <div className="source-excerpt"><strong>v{version.number} · Submitted</strong><p>{print(change.after)}</p></div>
      </div>
    </div>)}
  </Panel>
}

export function FindingDetails({ version, blocking }) {
  const manual = version.findings.filter(finding => finding.status === 'manual-review')
  if (!blocking.length && !manual.length) return null
  return <details className="finding-details">
    <summary>Preflight scope and rule references</summary>
    <p>Preflight checks supported claims against attached terms. The reviewer reads the full creative and makes the decision.</p>
    <ul>{[...blocking, ...manual].map(f => <li key={f.id}>
      <strong>{f.title}.</strong> {f.detail}{f.quote && <> <q>{f.quote}</q></>}
      {typeof f.reference === 'string' && (f.reference.startsWith('https://')
        ? <> <a href={f.reference} target="_blank" rel="noreferrer">Open rule reference</a></>
        : <> {f.reference}.</>)}
    </li>)}</ul>
  </details>
}
