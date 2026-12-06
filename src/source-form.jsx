import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { sourceFactLabels as factLabels } from './source-labels.mjs'
import { parseSourceTerms } from './engine/source-terms.mjs'
import { products } from './review-model.mjs'
import { DocumentUpload } from './document-ui.jsx'

const provenance = [['title', 'Source title', 160], ['reference', 'Document or section reference', 200]]
const dates = [['issuedOn', 'Issued on'], ['effectiveOn', 'Effective on'], ['expiresOn', 'Expires on']]
const textLimit = 6000
const importLimit = 64 * 1024
const examples = {
  mortgage: 'Interest rate: 6.10%\nAPR: 6.55%\nLoan term: 30 years\nRate type: Fixed',
  'credit-card': 'Intro APR: 0%\nIntro period: 9 months\nOngoing APR: 18.25%–28.25% variable\nAnnual fee: $45',
  'personal-loan': 'APR range: 9.25%–25.75%\nLoan term: 48 months',
}
const showValue = (key, value) => /apr|interestRate/i.test(key) ? `${value}%` : key === 'annualFee' ? `$${value}`
  : key.endsWith('Months') ? `${value} months` : key.endsWith('Years') ? `${value} years` : String(value)

export function SourceForm({ product: fixedProduct, actor: initialActor, error, busy, save, cancel, teamId }) {
  const [product, setProduct] = useState(fixedProduct || 'mortgage')
  const [actor, setActor] = useState(initialActor || '')
  const [sourceText, setText] = useState('')
  const [file, setFile] = useState(null)
  const [values, setValues] = useState({})
  const [problem, setProblem] = useState('')
  const [message, setMessage] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [step, setStep] = useState('edit')
  const [selected, setSelected] = useState([])
  const [attachment, setAttachment] = useState(null)
  const [attachmentIncomplete, setAttachmentIncomplete] = useState(false)
  const preview = useRef(null)
  const title = useRef(null)
  const parsed = parseSourceTerms(sourceText.trim(), product)
  const set = (key, value) => setValues(old => ({ ...old, [key]: value }))
  const clearImport = () => { setProblem(''); setMessage('') }
  const focus = ref => requestAnimationFrame(() => ref.current?.focus())

  async function readFile(event) {
    const selection = event.target.files?.[0]
    event.target.value = ''
    if (!selection) return
    clearImport()
    const format = selection.name.toLowerCase().match(/\.(csv|txt)$/)?.[1]
    if (!format) { setProblem('Choose a .csv or .txt file. For PDFs or scans, paste the relevant text.'); return }
    if (selection.size > importLimit) { setProblem('Use a text or CSV file no larger than 64 KB.'); return }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await selection.arrayBuffer())
      if (!text.trim()) { setProblem('This file is empty.'); return }
      if (text.trim().length > textLimit) { setProblem('This excerpt exceeds 6,000 characters. Trim it to the relevant terms and reimport.'); return }
      setFile(selection.name)
      setText(text.trim())
      setMessage('File read locally. Check the excerpt before saving.')
    } catch { setProblem('Could not read this as UTF-8 text. Re-export the file as UTF-8 and try again.') }
  }

  function toPreview(event) {
    event.preventDefault()
    if (!actor.trim() || !values.title?.trim() || !values.reference?.trim() || !sourceText.trim()) {
      setProblem('Enter the source details and supporting excerpt.')
      return
    }
    if (values.expiresOn && (values.expiresOn < values.issuedOn || values.expiresOn < values.effectiveOn)) {
      setProblem('Expiry cannot precede the issue or effective date.')
      return
    }
    setProblem('')
    setSelected(parsed.terms.map(term => term.key))
    setConfirmed(false)
    setStep('preview')
    focus(preview)
  }

  const content = () => ({
    type: 'create-source',
    actor: actor.trim(),
    evidence: {
      title: values.title.trim(), product, reference: values.reference.trim(),
      issuedOn: values.issuedOn, effectiveOn: values.effectiveOn, expiresOn: values.expiresOn || null,
      sourceText: sourceText.trim(),
      ...attachment,
      facts: Object.fromEntries(selected.map(key => [key, parsed.facts[key]])),
    },
  })
  const evidence = step === 'preview' ? content().evidence : null
  return <>
    {evidence && <form className="submission-form" onSubmit={event => { event.preventDefault(); if (confirmed) save(content()) }}>
      <h3 ref={preview} tabIndex={-1}>Confirm source</h3>
      <div className="form-note">
        <strong>{evidence.title}</strong>
        <p>{evidence.reference} · {products[product]}</p>
        <p className="subtle">Issued {evidence.issuedOn} · Effective {evidence.effectiveOn} · {evidence.expiresOn ? `Expires ${evidence.expiresOn}` : 'No expiry stated'}</p>
      </div>
      <fieldset className="evidence-picker"><legend>Extracted terms</legend>
        {parsed.terms.length ? parsed.terms.map(({ key, value, quote, line }) => <label className="source-option" key={key}>
          <input type="checkbox" checked={selected.includes(key)} onChange={event => {
            setSelected(old => event.target.checked ? [...old, key] : old.filter(item => item !== key))
            setConfirmed(false)
          }} /><span><strong>{factLabels[key] || key}: {showValue(key, value)}</strong><small>Line {line}: {quote}</small></span>
        </label>) : <p className="subtle">No supported terms extracted. This excerpt will not substantiate a claim on its own.</p>}
      </fieldset>
      <div><h4>Source excerpt</h4><pre className="source-text">{evidence.sourceText}</pre></div>
      {parsed.unknowns.length > 0 && <details className="import-format"><summary>{parsed.unknowns.length} {parsed.unknowns.length === 1 ? 'line' : 'lines'} not used as evidence</summary>
        <ul>{parsed.unknowns.map(({ quote, line, reason }) => <li key={`${line}:${reason}`}>Line {line}: {quote} ({reason})</li>)}</ul>
      </details>}
      <label className="source-option"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>I checked the excerpt and selected terms against the source.</span></label>
      {error && <p className="form-error" role="alert">{error.message}</p>}
      <div className="button-pair form-actions">
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => { setStep('edit'); focus(title) }}>Edit source</button>
        <button className="btn btn-primary" disabled={busy || !confirmed}>{busy ? 'Saving…' : 'Save source'}</button>
      </div>
    </form>}
    <div hidden={step === 'preview'}><form className="submission-form" onSubmit={toPreview}>
    <div className="form-grid">
      <label>Product<select className="control" disabled={Boolean(fixedProduct)} value={product} onChange={event => { setProduct(event.target.value); clearImport() }}>
        {Object.entries(products).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Added by<input className="control" required value={actor} maxLength={80} readOnly={Boolean(teamId)} onChange={event => setActor(event.target.value)} /></label>
    </div>
    <DocumentUpload teamId={teamId} label="Original source" onChange={setAttachment} onIncomplete={setAttachmentIncomplete} extract={(text, page) => {
      if (text.trim().length > textLimit) { setProblem('This page exceeds 6,000 characters. Copy the relevant lines into the excerpt instead.'); return }
      setText(text.trim())
      setMessage(`Text copied from page ${page}. Check the excerpt and add the page to the reference.`)
    }} />
    <section className="import-area" aria-labelledby="source-import-heading">
      <div className="import-heading"><h3 id="source-import-heading">Supporting excerpt</h3><label className="btn btn-secondary file-label"><FileUp size={15} />Import file
        <input className="sr-only" type="file" accept=".txt,.csv" aria-label="Import text or CSV file" onChange={readFile} />
      </label></div>
      <label><span className="sr-only">Source text</span><textarea className="composer-textarea" aria-label="Source text" value={sourceText} maxLength={textLimit}
        onChange={event => { setText(event.target.value); setFile(null); clearImport() }} placeholder="Paste the relevant lines, one term per line." required /></label>
      <p className="subtle">{file || 'TXT or CSV, read locally. Use non-confidential excerpts only (6,000 characters max).'}</p>
      <details className="import-format"><summary>Supported format</summary><p>Use labeled text or a two-column <code>Term,Value</code> CSV. For PDFs and scans, paste the relevant text.</p>
        <pre className="source-text">{examples[product]}</pre>
        <a href={'data:text/csv;charset=utf-8,' + encodeURIComponent('Term,Value\n' + examples[product].split('\n').map(line => line.replace(': ', ',')).join('\n'))} download="proofdesk-source.csv">Download CSV example</a></details>
      {message && <p className="subtle" role="status">{message}</p>}
    </section>
    <div className="form-grid">
      {provenance.map(([key, label, maxLength]) => <label key={key}>{label}<input ref={key === 'title' ? title : undefined} className="control" required maxLength={maxLength}
        value={values[key] || ''} onChange={event => set(key, event.target.value)} /></label>)}
    </div>
    <div className="form-grid date-grid">
      {dates.map(([key, label]) => <label key={key}><span>{label}{key === 'expiresOn' && <span className="subtle"> (if stated)</span>}</span>
        <input className="control" type="date" required={key !== 'expiresOn'} value={values[key] || ''} onChange={event => set(key, event.target.value)} /></label>)}
    </div>
    {problem && <p className="form-error" role="alert">{problem}</p>}
    <div className="button-pair form-actions"><button className="btn btn-secondary" type="button" onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={attachmentIncomplete}>Preview source</button></div>
    </form></div>
  </>
}
