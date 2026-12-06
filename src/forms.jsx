import { useEffect, useRef, useState } from 'react'
import { preflight, getApprovalBlockers } from './engine/index.mjs'
import { Chip, day } from './panels.jsx'
import { products, contentForRevision } from './review-model.mjs'

export function DecisionComposer({ mode, campaign, version, cancel, submit, error, disabled }) {
  const input = useRef(null)
  const approve = mode === 'approve'
  useEffect(() => {
    input.current?.focus()
  }, [])
  function onSubmit(event) {
    event.preventDefault()
    submit(new FormData(event.currentTarget).get('note').trim())
  }
  return <form className="composer-card is-open" aria-label={approve ? 'Confirm approval' : 'Request change'} onSubmit={onSubmit}>
    <div className="composer-head">
      <label htmlFor="decision-note" className="composer-title">
        {approve ? `Approve v${version.number} · ${campaign.reviewer}` : `Request change for v${version.number} · Assigned to ${campaign.owner}`}
      </label>
      <button className="btn btn-muted compact" type="button" onClick={cancel} aria-label="Close decision composer">Esc</button>
    </div>
    <textarea ref={input} className="composer-textarea" id="decision-note" name="note" required maxLength={2000}
      placeholder={approve ? 'Describe what you verified and why this exact version is ready.' : 'Describe what must change and the requirement or source it should match.'} />
    {error && <p className="form-error" role="alert">{error.message}</p>}
    <div className="composer-actions">
      <span className="panel-sub">{approve ? `Approval applies only to this version. Edits require a new decision.` : 'Records a revision request and returns this campaign to its owner.'}</span>
      <div className="button-pair">
        <button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
        <button className="btn btn-primary" disabled={disabled}>{approve ? `Confirm approval of v${version.number}` : 'Send change request'}</button>
      </div>
    </div>
  </form>
}

export function SubmissionForm({ workspace, campaign, version, error, disabled, cancel, submit }) {
  const [product, setProduct] = useState(campaign?.product || 'mortgage')
  const [content, setContent] = useState(() => contentForRevision(version))
  const documents = workspace.evidence.filter(item => item.product === product)
  const preview = content.headline.trim() && content.body.trim()
    ? getApprovalBlockers({ findings: preflight(content, workspace.evidence, { product, asOf: workspace.demoDate }) })
    : null
  const setField = (key, value) => setContent(previous => ({ ...previous, [key]: value }))
  function onSubmit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const note = data.get('note').trim()
    if (campaign) {
      submit({ type: 'submit-revision', campaignId: campaign.id, versionId: version.id, actor: campaign.owner, content, note })
    } else {
      submit({ type: 'create-campaign', title: data.get('title'), channel: data.get('channel'), actor: data.get('owner'), product, content, note })
    }
  }
  return <form className="submission-form" onSubmit={onSubmit}>
    {campaign ? <div className="source-excerpt">
      <strong>{campaign.owner} · Editing v{version.number}</strong>
      <p>{version.decision?.outcome === 'changes-requested' ? version.decision.note : `Submitting will create v${version.number + 1} without an approval.`}</p>
    </div> : <div className="diff-grid">
      <label>Campaign title<input className="control" name="title" maxLength={120} required autoFocus placeholder="e.g. Harbor spring campaign" /></label>
      <label>Marketer or affiliate<input className="control" name="owner" maxLength={80} required placeholder="Your demo name" /></label>
      <label>Product<select className="control" value={product} onChange={event => { setProduct(event.target.value); setField('evidenceIds', []) }}>
        {Object.entries(products).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Channel<select className="control" name="channel">
        <option>Paid social</option><option>Email</option><option>Affiliate landing page</option><option>Display ad</option>
      </select></label>
    </div>}
    <label>Headline<input className="control" name="headline" required maxLength={200} value={content.headline}
      onChange={event => setField('headline', event.target.value)} autoFocus={Boolean(campaign)} /></label>
    <label>Body copy<textarea className="composer-textarea" name="body" required maxLength={4000} value={content.body} onChange={event => setField('body', event.target.value)} /></label>
    <label>Disclosure <span className="panel-sub">(optional)</span><textarea className="composer-textarea" name="disclosure" maxLength={2500} value={content.disclosure} onChange={event => setField('disclosure', event.target.value)} /></label>
    <fieldset className="evidence-picker">
      <legend>Source evidence</legend>
      <p className="panel-sub">Choose a source from the synthetic vault. You can submit without a source, but approval stays blocked.</p>
      {!documents.length && <p className="panel-sub">There are no sources for this product.</p>}
      {documents.map(document => {
        const checked = content.evidenceIds.includes(document.id)
        const expired = document.expiresOn < workspace.demoDate
        return <label className="source-option" key={document.id}>
          <input type="checkbox" checked={checked} disabled={!checked && content.evidenceIds.length === 8} onChange={event =>
            setField('evidenceIds', event.target.checked ? [...content.evidenceIds, document.id] : content.evidenceIds.filter(id => id !== document.id))
          } />
          <span>{document.title}<small>{document.reference} · Expires {day(document.expiresOn)}</small></span>
          <Chip tone={expired ? 'blocked' : 'neutral'}>{expired ? 'Expired' : 'Vault source'}</Chip>
        </label>
      })}
    </fieldset>
    {preview !== null && <div className="source-excerpt">
      <strong>Preflight preview</strong>
      {preview.length ? <ul>{preview.map(item => <li key={item.id}><strong>{item.title}:</strong> {item.detail}</li>)}</ul>
        : <p>No deterministic blockers found. A reviewer still decides.</p>}
    </div>}
    <label>Submission note <span className="panel-sub">(optional)</span><textarea className="composer-textarea" name="note" maxLength={2000} /></label>
    {error && <p className="form-error" role="alert">{error.message}</p>}
    <div className="button-pair form-actions">
      <button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={disabled}>{campaign ? `Submit v${version.number + 1} for review` : 'Submit v1 for review'}</button>
    </div>
  </form>
}
