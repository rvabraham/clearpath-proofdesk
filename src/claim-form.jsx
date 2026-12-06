import { useState } from 'react'
import { fields } from './review-model.mjs'
import { DocumentViewer } from './document-ui.jsx'

export function ClaimForm({ version, priorClaims, sources, teamId, actor, error, busy, save }) {
  const [field, setField] = useState('headline')
  const [quote, setQuote] = useState('')
  const [outcome, setOutcome] = useState('needs-evidence')
  const [sourceId, setSource] = useState('')
  const [problem, setProblem] = useState('')
  const [offset, setOffset] = useState('')
  const source = sources.find(item => item.id === sourceId)
  const occurrences = quote ? [...version[field].matchAll(new RegExp(quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map(match => match.index) : []
  return <form className="submission-form" onSubmit={event => {
    event.preventDefault()
    setProblem('')
    const data = new FormData(event.currentTarget)
    if (!occurrences.length) { setProblem('Copy an exact quote from the selected creative field.'); return }
    const fields = { actor, field, quote, outcome, offset: occurrences.length === 1 ? occurrences[0] : Number(offset), note: data.get('note') }
    if (outcome !== 'needs-evidence') {
      const passage = data.get('passage')
      if (!source?.sourceText.includes(passage)) { setProblem('Copy the exact supporting or contradictory passage from the source excerpt.'); return }
      Object.assign(fields, { sourceId, locator: data.get('locator'), passage })
    }
    if (data.get('resolvesAnnotationId')) fields.resolvesAnnotationId = data.get('resolvesAnnotationId')
    save(fields)
  }}>
    <label>Creative field<select className="control" aria-label="Creative field" value={field} onChange={event => { setField(event.target.value); setQuote(''); setOffset('') }}>
      {['headline', 'body', 'disclosure'].filter(key => version[key]).map(key => <option key={key} value={key}>{fields[key]}</option>)}
    </select></label>
    <pre className="source-text">{version[field]}</pre>
    <label>Exact claim quote<textarea required className="composer-textarea" maxLength={1000} value={quote}
      onChange={event => { setQuote(event.target.value); setOffset('') }} /></label>
    {occurrences.length > 1 && <label>Occurrence<select className="control" aria-label="Occurrence" required value={offset} onChange={event => setOffset(event.target.value)}>
      <option value="">Select occurrence</option>{occurrences.map((pos, i) => <option key={pos} value={pos}>{i + 1} · Character {pos + 1}</option>)}
    </select></label>}
    <label>Review outcome<select className="control" aria-label="Review outcome" value={outcome} onChange={event => setOutcome(event.target.value)}>
      <option value="needs-evidence">Needs evidence</option><option value="supported">Supported</option><option value="contradicted">Contradicted</option>
    </select></label>
    {outcome !== 'needs-evidence' && <>
      <label>Attached source<select className="control" aria-label="Attached source" required value={sourceId} onChange={event => setSource(event.target.value)}>
        <option value="">Select source</option>{sources.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {source && <><pre className="source-text">{source.sourceText}</pre>
        {teamId && source.documentId && <DocumentViewer teamId={teamId} documentId={source.documentId} />}</>}
      <label>Source page or section<input className="control" name="locator" required maxLength={200} placeholder="e.g. Page 2, pricing table" /></label>
      <label>Exact source passage<textarea className="composer-textarea" name="passage" required maxLength={2000} /></label>
    </>}
    {outcome === 'supported' && priorClaims.length > 0 && <label>Resolves prior claim<select className="control" name="resolvesAnnotationId" aria-label="Resolves prior claim">
      <option value="">None</option>{priorClaims.map(item => <option key={item.id} value={item.id}>v{item.version}: {item.quote}</option>)}
    </select></label>}
    <label>Review note<textarea className="composer-textarea" name="note" required maxLength={2000} /></label>
    {(problem || error) && <p role="alert" className="form-error">{problem || error.message}</p>}
    <button className="btn btn-primary fit" disabled={busy}>Record claim review</button>
  </form>
}
