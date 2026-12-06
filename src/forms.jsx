import { useEffect, useRef, useState } from 'react'
import { preflight, getApprovalBlockers, getPreflightContext } from './engine/index.mjs'
import { day } from './review.jsx'
import { products, contentForRevision } from './review-model.mjs'
import { DocumentViewer } from './document-ui.jsx'

export function DecisionComposer({ mode, campaign, version, cancel, submit, error, disabled, value, onChange, sources = [], live, actorName, teamId }) {
  const input = useRef(null)
  const approve = mode === 'approve'
  useEffect(() => {
    input.current?.focus()
  }, [])
  function onSubmit(event) {
    event.preventDefault()
    const note = input.current.value.trim()
    if (!note) {
      input.current.setCustomValidity('Enter a decision note.')
      input.current.reportValidity()
      return
    }
    const fields = new FormData(event.currentTarget)
    submit(note, actorName || fields.get('reviewer')?.trim(), approve && live ? {
      confirmedSourceIds: fields.getAll('confirmedSource'),
      manualReviewNote: fields.get('manualReviewNote').trim(),
      ...(version.creativeDocument ? { creativeDocumentReviewed: fields.has('creativeDocumentReviewed') } : {}),
    } : {})
  }
  return <form className="decision-form" aria-label={approve ? 'Confirm approval' : 'Request change'} onSubmit={onSubmit}>
    <label htmlFor="decision-note">{approve ? `Approval rationale for v${version.number}` : `Change for ${campaign.owner} · v${version.number}`}</label>
    {!actorName && <label>Reviewed by<input className="control" name="reviewer" defaultValue={campaign.reviewer || ''} required maxLength={80} /></label>}
    <textarea ref={input} className="composer-textarea" id="decision-note" name="note" required maxLength={2000}
      defaultValue={value} onChange={event => { event.target.setCustomValidity(''); onChange(event.target.value) }}
      placeholder={approve ? 'What did you verify?' : 'What needs to change?'} />
    {approve && live && <>
      {sources.length > 0 && <fieldset className="evidence-picker"><legend>Confirm source applicability</legend>
        {sources.map(source => <label className="source-option" key={source.id}>
          <input type="checkbox" name="confirmedSource" value={source.id} required />
          <span>{source.title}<small>{source.reference}</small></span>
        </label>)}</fieldset>}
      <label>Manual review<textarea className="composer-textarea" name="manualReviewNote" required maxLength={2000}
        placeholder="How did you check unparsed claims, context and presentation?" /></label>
      {version.creativeDocument && <>
        {teamId && <DocumentViewer documentId={version.creativeDocument.documentId} teamId={teamId} />}
        <label className="source-option"><input type="checkbox" name="creativeDocumentReviewed" required />
          <span>I reviewed the original creative file.</span></label>
      </>}
    </>}
    {error && <p className="form-error" role="alert">{error.message}</p>}
    <div className="button-pair form-actions">
      <button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={disabled}>{approve ? `Confirm approval of v${version.number}` : 'Send change request'}</button>
    </div>
  </form>
}

export function SubmissionForm({ workspace, campaign, version, error, disabled, cancel, submit, addSource, addedSource, actorName, canAssign, members = [], documentControl, attachment }) {
  const [product, setProduct] = useState(campaign?.product || 'mortgage')
  const [content, setContent] = useState(() => contentForRevision(version))
  const documents = workspace.evidence.filter(item => item.product === product && item.kind === 'provided')
  const context = getPreflightContext(workspace, campaign || { product }, { evidenceIds: content.evidenceIds })
  const preview = content.headline.trim() && content.body.trim()
    ? getApprovalBlockers({ findings: preflight(content, workspace.evidence, context) })
    : null
  const setField = (key, value) => setContent(previous => ({ ...previous, [key]: value }))
  useEffect(() => {
    if (addedSource) setContent(previous => previous.evidenceIds.length < 8 && !previous.evidenceIds.includes(addedSource)
      ? { ...previous, evidenceIds: [...previous.evidenceIds, addedSource] } : previous)
  }, [addedSource])
  function onSubmit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const note = data.get('note').trim()
    if (campaign) {
      submit({ type: 'submit-revision', campaignId: campaign.id, versionId: version.id, actor: actorName || campaign.owner, content: { ...content, creativeDocument: attachment }, note })
    } else {
      const owner = data.get('owner')?.trim() || actorName
      const reviewer = data.get('reviewer')?.trim()
      submit({ type: 'create-campaign', title: data.get('title'), channel: data.get('channel'), actor: actorName || owner, owner,
        ...(reviewer ? { reviewer } : {}), product, content: { ...content, creativeDocument: attachment }, note })
    }
  }
  return <form className="submission-form" onSubmit={onSubmit}>
    {campaign ? <div className="form-note">
      <strong>{campaign.owner} · Editing v{version.number}</strong>
      <p>{version.decision?.outcome === 'changes-requested' ? version.decision.note : `Submitting will create v${version.number + 1} without an approval.`}</p>
    </div> : <div className="form-grid">
      <label>Campaign title<input className="control" name="title" maxLength={120} required autoFocus /></label>
      <label>Campaign owner<input className="control" name="owner" maxLength={80} required defaultValue={actorName || ''} /></label>
      {canAssign && <label><span>Reviewer <span className="subtle">(optional)</span></span>
        {members.length ? <select className="control" name="reviewer"><option value="">Unassigned</option>{members.map(member =>
          <option key={member.userId} value={member.displayName}>{member.displayName}</option>)}</select>
          : <input className="control" name="reviewer" maxLength={80} />}</label>}
      <label>Product<select className="control" value={product} onChange={event => { setProduct(event.target.value); setField('evidenceIds', []) }}>
        {Object.entries(products).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Channel<select className="control" name="channel">
        <option>Paid social</option><option>Email</option><option>Affiliate landing page</option><option>Display ad</option>
      </select></label>
    </div>}
    {documentControl}
    <label>Headline<input className="control" name="headline" required maxLength={200} value={content.headline}
      onChange={event => setField('headline', event.target.value)} autoFocus={Boolean(campaign)} /></label>
    <label>Body copy<textarea className="composer-textarea" name="body" required maxLength={4000} value={content.body} onChange={event => setField('body', event.target.value)} /></label>
    <label><span>Disclosure <span className="subtle">(optional)</span></span><textarea className="composer-textarea" name="disclosure" maxLength={2500} value={content.disclosure} onChange={event => setField('disclosure', event.target.value)} /></label>
    <fieldset className="evidence-picker">
      <legend>Source evidence</legend>
      <p className="subtle">Optional for submission, required for approval.</p>
      {!documents.length && <p className="subtle">No sources for this product.</p>}
      {documents.map(document => {
        const checked = content.evidenceIds.includes(document.id)
        const expired = document.expiresOn && document.expiresOn < context.asOf
        return <label className="source-option" key={document.id}>
          <input type="checkbox" checked={checked} disabled={!checked && content.evidenceIds.length === 8} onChange={event =>
            setField('evidenceIds', event.target.checked ? [...content.evidenceIds, document.id] : content.evidenceIds.filter(id => id !== document.id))
          } />
          <span>{document.title}<small>{document.reference}{document.expiresOn ? ` · Expires ${day(document.expiresOn)}` : ' · No stated expiry'}</small></span>
          {expired && <span className="finding-label">Expired</span>}
        </label>
      })}
      <button className="btn btn-secondary fit" type="button" onClick={() => addSource(product, campaign?.owner || actorName)}>Add source</button>
    </fieldset>
    {preview !== null && <div className="form-note">
      <strong>Preflight preview</strong>
      {preview.length ? <ul>{preview.map(item => <li key={item.id}><strong>{item.title}:</strong> {item.detail}</li>)}</ul>
        : <p>No blocking findings.</p>}
    </div>}
    <label><span>Submission note <span className="subtle">(optional)</span></span><textarea className="composer-textarea" name="note" maxLength={2000} /></label>
    {error && <p className="form-error" role="alert">{error.message}</p>}
    <div className="button-pair form-actions">
      <button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={disabled}>{campaign ? `Submit v${version.number + 1} for review` : 'Submit v1 for review'}</button>
    </div>
  </form>
}
