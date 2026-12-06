import { useEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { documentMime, documentUrl, fetchDocument, uploadDocument } from './documents/client.mjs'

const sharedLimitMiB = 4
const sharedLimitBytes = sharedLimitMiB * 1024 * 1024

export function SharedMaterialsNotice() {
  return <p className="subtle">Anyone with the site URL can view or change these materials. Don’t add secrets or borrower data.</p>
}

export function DocumentUpload({ label, onChange, extract = false, onIncomplete }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [file, setFile] = useState(null)
  const [result, setResult] = useState(null)
  const [saving, setSaving] = useState(false)
  const [document, setDocument] = useState(null)
  const [selected, setSelected] = useState('1')
  const canvas = useRef(null)
  const [preview, setPreview] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  useEffect(() => { onIncomplete?.(Boolean(file && !document)) }, [file, document, onIncomplete])

  useEffect(() => {
    if (!preview || !file) return
    if (documentMime(file) === 'application/pdf') {
      const target = canvas.current
      import('./documents/extract.mjs').then(({ renderDocumentPage }) =>
        renderDocumentPage(file, Number(selected), target)).catch(() => { if (target.isConnected) setError('Could not show this page.') })
    } else {
      const url = URL.createObjectURL(file)
      setImageUrl(url)
      return () => { setImageUrl(''); URL.revokeObjectURL(url) }
    }
  }, [file, preview, selected])

  async function read(event) {
    const next = event.target.files?.[0]
    event.target.value = ''
    if (!next) return
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(documentMime(next))) {
      setError('Choose a PDF, PNG, JPEG or WebP.'); return
    }
    if (!next.size || next.size > sharedLimitBytes) {
      setError(`Choose a nonempty original no larger than ${sharedLimitMiB} MiB.`)
      return
    }
    setPending(true)
    setError('')
    setResult(null)
    setFile(next)
    setPreview(false)
    setSelected('1')
    setDocument(null)
    onChange(null)
    try {
      const { extractDocument } = await import('./documents/extract.mjs')
      setResult(await extractDocument(next))
    } catch { setError('Automatic extraction failed. You can still use the original and transcribe the relevant text.') }
    finally { setPending(false) }
  }

  async function attach() {
    setSaving(true)
    setError('')
    try {
      const response = await uploadDocument(file)
      const record = response.document
      setDocument(record)
      onChange({ documentId: record.id, checksum: record.sha256 })
    } catch (err) { setError(err?.message || 'Could not upload the original.') }
    finally { setSaving(false) }
  }

  const page = result?.pages?.find(page => page.page === Number(selected))
  return <section className="import-area">
    <div className="import-heading"><h3>{label}</h3>
      <label className="btn btn-secondary file-label"><FileUp size={15} />{document ? 'Replace file' : 'Choose PDF or image'}
        <input className="sr-only" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={read} aria-label={`Choose ${label.toLowerCase()}`} disabled={pending || saving} />
      </label></div>
    {file ? <p>{file.name}{document && <span className="subtle"> · Attached</span>}</p>
      : <p className="subtle">{sharedLimitMiB} MiB max.</p>}
    {pending && <p role="status" className="subtle">Reading file locally…</p>}
    {result?.reason && <p className="subtle">{result.reason}</p>}
    {file && !pending && <div className="button-pair">
      <button type="button" className="btn btn-secondary" onClick={() => setPreview(value => !value)}>{preview ? 'Hide preview' : 'Preview original'}</button>
      {!document && <button type="button" className="btn btn-secondary" disabled={saving} onClick={attach}>{saving ? 'Uploading…' : 'Attach original'}</button>}
      <button type="button" className="btn btn-text" onClick={() => { setFile(null); setResult(null); setDocument(null); setPreview(false); onChange(null) }} disabled={saving}>Remove original</button>
    </div>}
    {(result?.pages?.length > 0 && (extract || preview)) && <label>Page<select className="control" aria-label="Page" value={selected} onChange={event => setSelected(event.target.value)}>
      {result.pages.map(page => <option key={page.page} value={page.page}>{page.page}</option>)}
    </select></label>}
    {preview && (documentMime(file) === 'application/pdf' ? <canvas key={selected} ref={canvas} className="document-preview" aria-label={`Original page ${selected}`} />
      : imageUrl && <img className="document-preview" src={imageUrl} alt="Original image for review" />)}
    {extract && page?.text && <details className="import-format"><summary>Extracted page text</summary><pre className="source-text">{page.text}</pre>
      <button type="button" className="btn btn-secondary" onClick={() => extract(page.text, page.page)}>Use page text</button></details>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

export function DocumentViewer({ documentId, initialPage = 1 }) {
  const [blob, setBlob] = useState(null)
  const [view, setView] = useState(false)
  const [page, setPage] = useState(initialPage)
  const [pages, setPages] = useState(null)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const canvas = useRef(null)
  async function open() {
    if (blob) { setView(value => !value); return }
    setLoading(true)
    setError('')
    try {
      const data = await fetchDocument(documentId)
      setBlob(data)
      setView(true)
    } catch (err) { setError(err.message || 'Could not open this original.') }
    finally { setLoading(false) }
  }
  useEffect(() => {
    if (!blob || !blob.type.startsWith('image/')) return
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  useEffect(() => {
    if (!view || blob?.type !== 'application/pdf') return
    let active = true
    const target = canvas.current
    setError('')
    import('./documents/extract.mjs').then(({ renderDocumentPage }) => renderDocumentPage(blob, page, target))
      .then(result => { if (active) setPages(result.pageCount) })
      .catch(() => {
        if (!active) return
        if (page !== 1) setPage(1)
        else setError('Could not display this PDF. Download the original to inspect it.')
      })
    return () => { active = false }
  }, [view, blob, page])
  return <div className="document-viewer">
    <div className="button-pair">
      <button type="button" className="btn btn-secondary" onClick={open} disabled={loading}>{loading ? 'Opening…' : view ? 'Hide original' : 'View original'}</button>
      {blob && <a className="btn btn-text" href={documentUrl(documentId)} download>Download</a>}
    </div>
    {view && (blob.type === 'application/pdf' ? <>
      {pages > 1 && <div className="button-pair">
        <button type="button" className="btn btn-text" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous page</button>
        <span>Page {page} of {pages}</span>
        <button type="button" className="btn btn-text" disabled={page === pages} onClick={() => setPage(page + 1)}>Next page</button>
      </div>}
      <canvas key={page} className="document-preview" ref={canvas} aria-label={`Original page ${page}`} />
    </> : url && <img className="document-preview" src={url} alt="Original image for review" />)}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>
}
