import { ArrowLeft, Check, ChevronDown, History, Plus, Search } from 'lucide-react'
import { diffVersions, getApprovalBlockers } from './engine/index.mjs'
import { fields, products, statuses } from './review-model.mjs'
import { DocumentViewer } from './document-ui.jsx'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const time = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
export const day = value => value ? date.format(new Date(value)) : '—'
export const timestamp = value => value ? `${time.format(new Date(value))} UTC` : '—'
const factLabels = { apr: 'APR', interestRate: 'Interest rate', introApr: 'Intro APR', introMonths: 'Intro period', annualFee: 'Annual fee', termYears: 'Term', termMonths: 'Term', rateType: 'Rate type', minApr: 'Minimum APR', maxApr: 'Maximum APR' }
const findingLabels = { mismatch: 'Mismatch', 'missing-disclosure': 'Missing disclosure', 'insufficient-evidence': 'Not substantiated', matched: 'Matched' }
function valueFor(key, value) {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'string') return value
  if (/apr|interestRate/i.test(key)) return `${value}%`
  if (key === 'termYears') return `${value} years`
  if (key.endsWith('Months')) return `${value} months`
  if (key === 'annualFee') return `$${value.toLocaleString('en-US')}`
  return String(value)
}

export function Status({ status, children }) {
  return <span className={`status status-${status}`}><span className="status-marker" aria-hidden="true" />{children ?? statuses[status]}</span>
}

export function Queue({ workspace, rows, filter, setFilter, choose, start, titleRef, canSubmit, sample, addSource, startTeam }) {
  return <section className="queue-view" aria-label="Review queue">
    <div className="view-heading">
      <h1 ref={titleRef} tabIndex={-1}>Review queue</h1>
      {canSubmit && <button className="btn btn-primary" type="button" onClick={start}><Plus size={16} />New submission</button>}
    </div>
    <div className="queue-tools">
      <label className="search-control"><Search size={16} aria-hidden="true" />
        <input type="search" value={filter.search} aria-label="Search campaigns" placeholder="Search campaigns" onChange={e => setFilter({ ...filter, search: e.target.value })} />
      </label>
      <label className="select-control">
        <select aria-label="Filter by status" value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}>
          <option value="">All statuses</option>{Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select><ChevronDown size={14} aria-hidden="true" />
      </label>
    </div>
    <div className="queue-labels" aria-hidden="true"><span>Campaign</span><span>Status</span><span>Owner</span><span>Touches</span><span /></div>
    <ul className="queue-rows" aria-label="Campaigns">
      {rows.map(({ campaign, current, touches, waiting, blockers }) => <li key={campaign.id}>
        <button className="queue-row" type="button" data-campaign={campaign.id} onClick={() => choose(campaign.id)}>
          <span className="row-identity"><strong>{campaign.title}</strong><span>{products[campaign.product]} <span aria-hidden="true">·</span> {campaign.channel}</span></span>
          <span className="row-state"><Status status={campaign.status} />
            {campaign.status === 'in-review' && blockers.length > 0 && <span className="queue-blockers">{blockers.length} {blockers.length === 1 ? 'blocker' : 'blockers'}</span>}
          </span>
          <span className="row-owner">{campaign.owner}</span>
          <span className="row-touches"><span className="sr-only">Touches: </span>{touches}</span>
          <span className="row-version" aria-label={`Version ${current.number}`}>v{current.number}</span>
          <span className="sr-only">{waiting}.</span>
        </button>
      </li>)}
    </ul>
    {!rows.length && <div className="empty-view"><p>{workspace.campaigns.length ? 'No campaigns match your filters.' : 'No campaigns yet.'}</p>
      {workspace.campaigns.length > 0 ? <button className="btn btn-secondary" type="button" onClick={() => setFilter({ status: '', search: '' })}>Clear filters</button>
        : canSubmit ? <button className="btn btn-secondary" type="button" onClick={addSource}>Add source</button>
          : startTeam && <div className="button-pair"><button className="btn btn-primary" type="button" onClick={startTeam}>Open team workspace</button>
            <a href="?mode=sample" className="btn btn-text">Try example</a></div>}</div>}
    <footer className="queue-foot"><span role="status">{rows.length} {rows.length === 1 ? 'campaign' : 'campaigns'}</span>
      {sample && <span>Fictional example · {day(workspace.demoDate)} snapshot</span>}</footer>
  </section>
}

function reveal(id, target = 'summary') {
  const record = document.getElementById(id)
  record.open = true
  record.querySelector(target)?.focus()
}

function Comparison({ version, sources, asOf }) {
  const currentSources = sources.filter(source => source.issuedOn <= asOf && source.effectiveOn <= asOf && (!source.expiresOn || source.expiresOn >= asOf))
  const sourceProblem = version.findings.some(f => f.status === 'insufficient-evidence') && !currentSources.length
    ? !sources.length ? 'No source attached.'
      : sources.every(source => source.expiresOn && source.expiresOn < asOf)
        ? sources.length === 1 ? `Source expired ${day(sources[0].expiresOn)}.` : 'All attached sources have expired.'
        : 'No attached source is current.'
    : null
  const findings = version.findings.filter(f => f.origin !== 'human' &&
    (f.status !== 'manual-review' || f.requiresSourceConfirmation) && !(sourceProblem && f.status === 'insufficient-evidence' && !f.key))
  const statusOrder = { mismatch: 0, 'missing-disclosure': 1, 'insufficient-evidence': 2, 'manual-review': 3, matched: 4 }
  const rows = findings.toSorted((a,b) => statusOrder[a.status] - statusOrder[b.status])
  const directSource = sources.length === 1 ? sources[0] : null
  return <section className="comparison" aria-labelledby="comparison-title">
    <div className="section-title"><h2 id="comparison-title">Claim comparison</h2>
      {directSource && <a className="reference" href="#source-record" onClick={e => {
        e.preventDefault()
        reveal('source-record')
      }}>{directSource.reference}</a>}
    </div>
    {rows.length ? <table className="comparison-table">
      <thead><tr><th scope="col">Term</th><th scope="col">Creative</th><th scope="col">Source</th></tr></thead>
      <tbody>{rows.map(finding => {
        const flagged = !['matched', 'manual-review'].includes(finding.status)
        const source = sources.find(doc => doc.id === finding.sourceId)
        const expected = finding.expected ?? (finding.status === 'insufficient-evidence' ? null : source?.facts[finding.key])
        const label = factLabels[finding.key] ?? finding.title
        const sourceValues = new Set(currentSources.map(doc => doc.facts[finding.key]).filter(value => value != null))
        const recorded = expected != null ? valueFor(finding.key, expected)
          : finding.status === 'insufficient-evidence' && !sourceProblem ? (sourceValues.size > 1 ? 'Conflicting sources' : 'Not in source') : '—'
        return <tr key={finding.id} className={flagged ? 'flagged' : undefined}>
          <th scope="row">{label}{flagged && <> <span className="sr-only">: </span><span className="finding-label">{findingLabels[finding.status]}</span></>}
            {finding.requiresSourceConfirmation && <span className="candidate-label">Review source</span>}</th>
          <td>{finding.actual != null ? valueFor(finding.key, finding.actual) : finding.quote || '—'}
            {flagged && finding.field && <button className="field-link" type="button" onClick={() => reveal('creative-copy', `[data-field="${finding.field}"]`)}>
              {fields[finding.field]}<span className="sr-only"> in creative</span>
            </button>}
          </td>
          <td>{recorded}</td>
        </tr>
      })}</tbody>
    </table> : !sourceProblem && <p className="empty-comparison">No comparable terms. Review the creative and source record.</p>}
    {sourceProblem && <p className="source-problem">{sourceProblem}</p>}
  </section>
}

export function SourceRecord({ source, asOf, teamId }) {
  const state = source.expiresOn && source.expiresOn < asOf ? 'Expired' : source.effectiveOn > asOf || source.issuedOn > asOf ? 'Not yet effective' : source.expiresOn ? 'Within stated dates' : 'No stated expiry'
  return <article className="source-detail">
    <h3>{source.title}</h3>
    <p className="subtle"><span className="reference">{source.reference}</span> · {state} as of {day(asOf)}</p>
    <p className="subtle">Effective {day(source.effectiveOn)}{source.expiresOn && ` · Expires ${day(source.expiresOn)}`}</p>
    <dl className="record-facts">{Object.entries(source.facts).map(([key,value]) => <div key={key}><dt>{factLabels[key] || key}</dt><dd>{valueFor(key,value)}</dd></div>)}</dl>
    {source.summary && <p>{source.summary}</p>}
    {source.sourceText && <details className="import-format"><summary>Source excerpt</summary><pre className="source-text">{source.sourceText}</pre></details>}
    {teamId && source.documentId && <DocumentViewer documentId={source.documentId} teamId={teamId} />}
  </article>
}

function Disclosures({ version, sources, asOf, teamId }) {
  const notes = [...new Map(version.findings.filter(f => f.origin !== 'human' && f.status !== 'matched').map(f => [f.detail, f])).values()]
  const unresolved = getApprovalBlockers(version).filter(finding => finding.origin === 'human')
  return <div className="detail-disclosures">
    <details id="creative-copy">
      <summary><ChevronDown size={15} />Creative copy</summary>
      <div className="disclosure-content"><h3 tabIndex={-1} data-field="headline">{version.headline}</h3><p tabIndex={-1} data-field="body">{version.body}</p>
        {teamId && version.creativeDocument && <DocumentViewer documentId={version.creativeDocument.documentId} teamId={teamId} />}
        <div tabIndex={-1} data-field="disclosure"><h4>Disclosure</h4><p>{version.disclosure || 'None submitted.'}</p></div></div>
    </details>
    <details id="source-record">
      <summary><ChevronDown size={15} />Source record<span>{sources.length}</span></summary>
      <div className="disclosure-content">{sources.length ? sources.map(source => <SourceRecord key={source.id} source={source} asOf={asOf} teamId={teamId} />)
        : <p>No evidence attached to this version.</p>}</div>
    </details>
    {version.annotations?.length > 0 && <details>
      <summary><ChevronDown size={15} />Claim reviews<span>{unresolved.length > 0 ? `${unresolved.length} unresolved` : version.annotations.length}</span></summary>
      <ul className="disclosure-content notes-list">{version.annotations.map(annotation => {
        const source = sources.find(record => record.id === annotation.sourceId)
        const page = Number(annotation.locator?.match(/\bpage\s+([1-9]\d*)\b/i)?.[1]) || 1
        return <li key={annotation.id}>
          <h3>{({ supported: 'Supported', contradicted: 'Contradicted', 'needs-evidence': 'Needs evidence' })[annotation.outcome]} · {fields[annotation.field]}</h3>
          <p><q>{annotation.quote}</q></p>
          {source && <><p><strong>{source.title}</strong> · {annotation.locator}</p>
            <blockquote><q>{annotation.passage}</q></blockquote>
            {teamId && source.documentId && <DocumentViewer teamId={teamId} documentId={source.documentId} initialPage={page} />}</>}
          <p>{annotation.note}</p>
          {annotation.outcome === 'supported' && unresolved.some(finding => finding.annotationId === annotation.id) &&
            <p className="subtle">The cited source is not current on {day(asOf)}.</p>}
          <p className="subtle">{annotation.actor} · {timestamp(annotation.at)}</p>
        </li>
      })}</ul>
    </details>}
    {notes.length > 0 && <details>
      <summary><ChevronDown size={15} />Review notes &amp; rules</summary>
      <ul className="disclosure-content notes-list">{notes.map(finding => <li key={finding.id}><h3>{finding.title}</h3>
        <p>{finding.detail}</p>
        {typeof finding.reference === 'string' && (finding.reference.startsWith('https://')
          ? <a href={finding.reference} target="_blank" rel="noreferrer">Read the rule</a> : <p className="subtle">{finding.reference}</p>)}
      </li>)}</ul>
    </details>}
  </div>
}

function Revision({ version, previous, evidence, priorDecision }) {
  const print = value => Array.isArray(value) ? value.map(id => evidence.find(doc => doc.id === id)?.reference ?? id).join(', ') || 'None'
    : typeof value === 'object' && value?.checksum ? `Original · ${value.checksum.slice(0, 12)}` : value || 'None'
  const changes = diffVersions(previous, version)
  return <section className="revision" aria-labelledby="revision-title">
    <div className="section-title"><h2 id="revision-title">Changes from v{previous.number}</h2></div>
    {changes.map(change => <div key={change.field} className="revision-line">
      <h3>{fields[change.field] || 'Creative original'}</h3><div className="revision-values">
        <div><span className="version-label">v{previous.number}</span><del>{print(change.before)}</del></div>
        <div><span className="version-label">v{version.number}</span><ins>{print(change.after)}</ins></div>
      </div>
    </div>)}
    {priorDecision?.decision.outcome === 'changes-requested' && !version.decision && <div className="decision-note">
      <strong>Request on v{priorDecision.number}</strong><p>{priorDecision.decision.note}</p>
    </div>}
  </section>
}

export function Review({ campaign, version, current, workspace, titleRef, back, audit, children, actions, busy, changeVersion, asOf, sample, teamId }) {
  const historical = version.id !== current.id
  const previous = campaign.versions.find(item => item.number === version.number - 1)
  const priorDecision = campaign.versions.toReversed().find(item => item.number < version.number && item.decision)
  const sources = workspace.evidence.filter(source => version.evidenceIds.includes(source.id))
  const blockers = getApprovalBlockers(version)
  const status = historical ? version.decision?.outcome || 'historical' : campaign.status
  return <article className="detail-view" aria-busy={busy === 'action'}>
    <div className="detail-path"><button className="btn btn-text" type="button" onClick={back}><ArrowLeft size={16} />Queue</button>
      <button className="btn btn-text" type="button" onClick={audit}><History size={16} />History</button></div>
    <div className="detail-heading">
      <h1 ref={titleRef} tabIndex={-1}>{campaign.title}</h1>
      <Status status={status}>{status === 'historical' ? 'Historical' : undefined}</Status>
    </div>
    <div className="case-line">
      <div><span className="version-label">v{version.number}</span><span>{products[campaign.product]} · {campaign.channel}</span></div>
      <div><span><span className="subtle">Owner</span> {campaign.owner}</span><span><span className="subtle">Reviewer</span> {campaign.reviewer || 'Unassigned'}</span></div>
    </div>
    <p className="review-date subtle">{sample ? `Example snapshot · ${day(asOf)}` : `Submitted ${timestamp(version.submittedAt)}`}</p>
    {historical && <div className="historical-line">Read-only v{version.number}<button className="btn btn-secondary" type="button" onClick={() => changeVersion(null)}>Return to v{current.number}</button></div>}
    <Comparison key={version.id} version={version} sources={sources} asOf={asOf} />
    {previous && <Revision version={version} previous={previous} evidence={workspace.evidence} priorDecision={priorDecision} />}
    {version.decision && <div className="decision-note">
      <strong>{version.decision.outcome === 'approved' && <Check size={15} />} {statuses[version.decision.outcome]} · v{version.number}</strong>
      <p>{version.decision.note}</p><p className="subtle">{version.decision.actor} · {timestamp(version.decision.at)}</p>
      {version.decision.manualReviewNote && <p><strong>Manual review</strong> {version.decision.manualReviewNote}</p>}
    </div>}
    {!historical && <div className="review-actions">
      {campaign.status === 'in-review' && <span id="decision-help" className="sr-only">{blockers.length
        ? 'Resolve flagged terms before approval.'
        : 'A human reviewer must approve this exact version.'}</span>}
      {campaign.status === 'changes-requested' && <span className="subtle">Waiting for {campaign.owner}</span>}
      <div className="button-pair">{actions}</div>
    </div>}
    {children}
    <Disclosures key={`disclosures-${version.id}`} version={version} sources={sources} asOf={asOf} teamId={teamId} />
  </article>
}
