import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Ellipsis, Plus, X } from 'lucide-react'
import { getApprovalBlockers, getCurrentVersion, getPreflightContext, getReviewFindings } from './engine/index.mjs'
import { makeShareUrl } from './api.mjs'
import { useWorkspace } from './useWorkspace.js'
import { queueRows } from './review-model.mjs'
import { Queue, Review, SourceRecord, timestamp } from './review.jsx'
import { DecisionComposer, SubmissionForm } from './forms.jsx'
import { SourceForm } from './source-form.jsx'
import { DocumentUpload } from './document-ui.jsx'
import { ClaimForm } from './claim-form.jsx'
import { TeamAccount, TeamMembers, useInvite, useTeamSession } from './team.jsx'
import './workspace.css'

const eventLabels = { submitted: 'Submitted', 'changes-requested': 'Changes requested', approved: 'Approved', 'evidence-added': 'Source added', 'claim-annotated': 'Claim reviewed' }
const readCampaign = () => new URLSearchParams(window.location.hash.slice(1)).get('case')

function writeCampaign(id) {
  const url = new URL(window.location.href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  if (id) fragment.set('case', id)
  else fragment.delete('case')
  url.hash = fragment.toString()
  if (url.href !== window.location.href) window.history.pushState(null, '', url)
}

function Dialog({ title, side, close, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className={side ? 'dialog dialog-side' : 'dialog'} ref={ref} aria-labelledby="dialog-title"
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => {
      const r = event.currentTarget.getBoundingClientRect()
      if (event.target === event.currentTarget && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) close()
    }}>
    <header className="dialog-head"><h2 id="dialog-title">{title}</h2>
      <button className="btn btn-text btn-icon" type="button" aria-label="Close" onClick={close}><X size={18} /></button></header>
    <div className="dialog-body">{children}</div>
  </dialog>
}

function Audit({ workspace, campaign, version, inspect }) {
  const events = workspace.audit.filter(event => !campaign || event.campaignId === campaign.id).toReversed()
  return <>
    {campaign && <div className="version-links"><span className="subtle">Versions</span>
      {campaign.versions.toReversed().map(item => <button key={item.id} type="button"
        className={`btn ${item.id === version.id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => inspect(item.id)}>
        v{item.number}{item.id === getCurrentVersion(campaign).id ? ' · Current' : ''}{item.decision?.outcome === 'approved' ? ' · Approved' : ''}</button>)}</div>}
    <ol className="audit-list">{events.map(event => {
      const c = workspace.campaigns.find(item => item.id === event.campaignId)
      const v = c?.versions.find(item => item.id === event.versionId)
      return <li key={event.id}>
        <h3>{eventLabels[event.type]}{v && ` (v${v.number})`}</h3>
        <p className="subtle">{event.actor}{!campaign && c && ` · ${c.title}`} · {timestamp(event.at)}</p>
        <p>{event.note}</p>
      </li>
    })}</ol>
    {!events.length && <p className="subtle">No activity yet.</p>}
  </>
}

function ShareForm({ share, error, pending }) {
  const [url, setUrl] = useState('')
  const [feedback, setFeedback] = useState('')
  const field = useRef(null)
  return <div className="submission-form">
    <p>Anyone with this link can view and edit this demo. A new link replaces the previous one.</p>
    {url ? <><label>Demo link<input className="control" ref={field} value={url} readOnly /></label>
      <button className="btn btn-primary fit" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setFeedback('Link copied.') }
        catch { field.current?.select(); setFeedback('Link selected. Use your device to copy it.') }
      }}>Copy link</button></>
      : <button className="btn btn-primary fit" type="button" disabled={Boolean(pending)} onClick={async () => {
        const response = await share()
        if (response) setUrl(makeShareUrl(response.token))
      }}>{pending === 'share' ? 'Generating…' : 'Generate demo link'}</button>}
    <span className="sr-only" role="status">{feedback}</span>
    {feedback && <p className="subtle">{feedback}</p>}
    {error && <p className="form-error" role="alert">{error.message}</p>}
  </div>
}

function Header({ ready, queue, open, sample, team, session }) {
  const [options, setOptions] = useState(false)
  const ref = useRef(null)
  const button = useRef(null)
  useEffect(() => {
    if (!options) return
    function dismiss(event) {
      if (!ref.current?.contains(event.target)) setOptions(false)
    }
    function escape(event) {
      if (event.key === 'Escape') { setOptions(false); button.current?.focus() }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape) }
  }, [options])
  return <header className="masthead">
    <div className="masthead-inner">
      <button className="brand" type="button" onClick={queue} aria-label="Proofdesk, review queue">
        <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true"><path fill="currentColor" d="M4 3h16v18H4z" /><path fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" d="m8 12 2.5 2.5 5.5-6" /></svg>
        Proofdesk
      </button>
      <div className="masthead-actions">
        {sample && <a className="btn btn-text" href="/">My workspace</a>}
        {ready && team && <button type="button" className="btn btn-text" onClick={() => open('sources')}>Sources</button>}
        {!team && <button type="button" className="btn btn-text" onClick={() => open('account')}>{session?.account ? 'Teams' : 'Sign in'}</button>}
        {team?.role === 'admin' && <button type="button" className="btn btn-text" onClick={() => open('members')}>Invite</button>}
        {(ready && (team || sample)) && (
        <div className="workspace-options" ref={ref} onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOptions(false)
        }}>
          <button className="btn btn-text btn-icon" type="button" aria-label="Workspace options" aria-controls="workspace-options"
            aria-expanded={options} onClick={() => setOptions(value => !value)} ref={button}><Ellipsis size={20} /></button>
          {options && <div className="options-list" id="workspace-options">
            <button className="btn btn-text" type="button" onClick={() => { button.current?.focus(); setOptions(false); open('activity') }}>Activity</button>
            {sample && <button className="btn btn-text" type="button" onClick={() => { button.current?.focus(); setOptions(false); open('sources') }}>Sources</button>}
            {team && <button className="btn btn-text" type="button" onClick={() => { button.current?.focus(); setOptions(false); open('account') }}>Account</button>}
          </div>}
        </div>)}
      </div>
    </div>
  </header>
}

function App() {
  const { workspace, mode, revision, pending, error, clearError, refresh, act, share } = useWorkspace()
  const [campaignId, setCampaign] = useState(readCampaign)
  const [versionId, setVersion] = useState(null)
  const [filter, setFilter] = useState({ status: '', search: '' })
  const [modal, setModal] = useState(null)
  const [sourceForm, setSourceForm] = useState(null)
  const [addedSource, setAddedSource] = useState(null)
  const [attachment, setAttachment] = useState(null)
  const [attachmentIncomplete, setAttachmentIncomplete] = useState(false)
  const [session, setSession] = useTeamSession()
  const [invite, consumeInvite] = useInvite()
  const [composer, setComposer] = useState(null)
  const [announcement, announce] = useState('')
  const title = useRef(null)
  const lastCampaign = useRef(null)
  const composerTrigger = useRef(null)
  const decisionDrafts = useRef({})
  const focusAfterRender = useRef(null)
  const all = workspace ? queueRows(workspace) : []
  const rows = workspace ? queueRows(workspace, filter) : []
  const campaign = all.find(row => row.campaign.id === campaignId)?.campaign
  const current = getCurrentVersion(campaign)
  const selectedVersion = campaign?.versions.find(item => item.id === versionId) || current
  const version = selectedVersion && { ...selectedVersion, findings: getReviewFindings(workspace, campaign, selectedVersion) }
  const sample = mode === 'sample'
  const teamId = mode !== 'private' && !sample ? mode : null
  const team = session?.teams.find(item => item.id === teamId)
  const live = campaign && getPreflightContext(workspace, campaign, { evidenceIds: version.evidenceIds }).sourceMode === 'live'
  const asOf = campaign ? version.decision || version.id !== current.id ? version.checkedAsOf || workspace.demoDate
    : getPreflightContext(workspace, campaign).asOf : new Date().toISOString().slice(0, 10)
  const canSubmit = ['admin', 'submitter'].includes(team?.role)
  const canDecide = ['admin', 'reviewer'].includes(team?.role) && campaign?.status === 'in-review' && version.id === current.id
  const sources = workspace?.evidence.filter(source => source.kind === 'provided' && current?.evidenceIds.includes(source.id)) || []
  const relevantSources = sources.filter(source => source.effectiveOn <= asOf && source.issuedOn <= asOf && (!source.expiresOn || source.expiresOn >= asOf))
  const blockers = getApprovalBlockers(version)
  const composerKey = composer ? `${composer.version.id}:${composer.type}` : null

  function navigate(id, { external = false } = {}) {
    if (id) lastCampaign.current = id
    if (!external) writeCampaign(id)
    focusAfterRender.current = id ? 'heading' : 'queue'
    setCampaign(id)
    setVersion(null)
    setComposer(null)
    setModal(null)
    clearError()
    if (id === campaignId) window.requestAnimationFrame(focusView)
  }
  function focusView() {
    const target = focusAfterRender.current
    if (!target) return
    focusAfterRender.current = null
    const row = target === 'queue' && Array.from(document.querySelectorAll('[data-campaign]')).find(el => el.dataset.campaign === lastCampaign.current)
    if (!row) window.scrollTo(0, 0)
    ;(row || title.current)?.focus()
  }
  useEffect(focusView, [campaignId, versionId])
  useEffect(() => {
    function back() { navigate(readCampaign(), { external: true }) }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  })

  function open(type) {
    clearError()
    setAddedSource(null)
    if (type === 'new' || type === 'revise') setAttachment(type === 'revise' ? current.creativeDocument || null : null)
    setModal({ type, campaign, version, revision })
  }
  useEffect(() => { if (invite) setModal({ type: 'account' }) }, [invite])
  function close() { setModal(null); setSourceForm(null); clearError() }
  function openSource(product, actor) {
    clearError()
    setSourceForm({ product, actor, revision })
  }
  async function saveSource(action) {
    const response = await act(action, error?.code === 'revision_conflict' ? revision : sourceForm.revision)
    if (!response) return
    setAddedSource(response.workspace.audit.at(-1).evidenceId)
    setSourceForm(null)
    setModal(previous => previous ? { ...previous, revision: response.revision } : null)
    announce('Source saved.')
  }
  function inspect(id) {
    close()
    focusAfterRender.current = 'heading'
    setVersion(id)
    setComposer(null)
    if (id === versionId) window.requestAnimationFrame(focusView)
  }
  function openComposer(type, trigger) {
    composerTrigger.current = trigger
    clearError()
    setComposer({ type, version, revision })
  }
  function closeComposer() {
    setComposer(null)
    clearError()
    window.requestAnimationFrame(() => {
      if (composerTrigger.current?.isConnected) composerTrigger.current.focus()
      else title.current?.focus()
    })
  }
  async function sendDecision(note, actor, verification) {
    if (!note || !composer || composer.version.id !== current.id) return
    const targetRevision = error?.code === 'revision_conflict' ? revision : composer.revision
    const response = await act({ type: composer.type, campaignId: campaign.id, versionId: current.id, note, actor, ...verification }, targetRevision)
    if (!response) return
    delete decisionDrafts.current[composerKey]
    closeComposer()
    announce(composer.type === 'approve' ? `Approved v${current.number}.` : `Change request sent to ${campaign.owner}.`)
  }
  async function sendSubmission(action) {
    const response = await act(action, error?.code === 'revision_conflict' ? revision : modal.revision)
    if (!response) return
    const id = response.workspace.audit.at(-1).campaignId
    navigate(id)
    announce('Submitted for review.')
  }
  async function saveAnnotation(fields) {
    const response = await act({ type: 'annotate-claim', campaignId: campaign.id, versionId: modal.version.id, ...fields },
      error?.code === 'revision_conflict' ? revision : modal.revision)
    if (response) { close(); announce('Claim review recorded.') }
  }
  useEffect(() => {
    function onKey(event) {
      if (modal || event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return
      if (event.key === 'Escape' && composer) { closeComposer(); return }
      if (!(event.target instanceof HTMLElement) || event.target.closest('input, textarea, select, [contenteditable]') || !event.target.closest('main')) return
      const key = event.key.toLowerCase()
      if (key === 'h' && campaign) { event.preventDefault(); open('history') }
      if (key === 'r' && canDecide && !pending && !composer) {
        event.preventDefault(); openComposer('request-changes', document.getElementById('request-change'))
      }
      if (['j', 'k', 'arrowup', 'arrowdown'].includes(key)) {
        const position = rows.findIndex(row => row.campaign.id === (campaignId || event.target.closest('[data-campaign]')?.dataset.campaign))
        if (!rows.length || (key.startsWith('arrow') && (campaign || !event.target.closest('[data-campaign]')))) return
        const step = key === 'j' || key === 'arrowdown' ? 1 : -1
        const row = rows.at(position < 0 ? 0 : (position + step + rows.length) % rows.length)
        event.preventDefault()
        if (campaign) navigate(row.campaign.id)
        else [...document.querySelectorAll('[data-campaign]')].find(node => node.dataset.campaign === row.campaign.id)?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const staleComposer = composer && (composer.version.id !== current?.id || !canDecide)
  const staleRevision = modal?.type === 'revise' && modal.version.id !== current?.id
  return <>
    <a className="skip-link" href="#main" onClick={e => { e.preventDefault(); document.getElementById('main').focus() }}>Skip to content</a>
    <Header ready={Boolean(workspace)} queue={() => navigate(null)} open={open} sample={sample} team={team} session={session} />
    <main id="main" className="page" tabIndex={-1}>
      {!workspace ? <section className="queue-view">
        <div className="view-heading"><h1>Review queue</h1></div>
        <p className={error ? 'form-error' : 'subtle'} role={error ? 'alert' : 'status'}>{error?.message || 'Loading campaigns…'}</p>
        {error && <button className="btn btn-secondary" type="button" onClick={error.status === 401 ? () => open('account') : refresh}>
          {error.status === 401 ? 'Sign in' : error.code === 'invalid_share' ? 'Open my workspace instead' : 'Retry'}</button>}
      </section> : <>
        {error && !modal && !composer && <div className="workspace-error"><p role="alert">{error.message}</p>
          <button className="btn btn-secondary" type="button" disabled={Boolean(pending)} onClick={refresh}>Refresh</button></div>}
        {!campaign ? <Queue workspace={workspace} rows={rows} filter={filter} setFilter={setFilter} titleRef={title} choose={navigate} start={() => open('new')}
          canSubmit={canSubmit} sample={sample} addSource={() => openSource()} startTeam={!team && !sample ? () => open('account') : undefined} />
          : <Review campaign={campaign} version={version} current={current} workspace={workspace} titleRef={title} busy={pending} asOf={asOf} sample={!live} teamId={teamId}
            back={() => navigate(null)} audit={() => open('history')} changeVersion={inspect}
            actions={canDecide ? <>
              <button className="btn btn-text" type="button" disabled={Boolean(pending)} onClick={() => open('annotation')}>Review claim</button>
              <button id="request-change" className={`btn ${blockers.length ? 'btn-primary' : 'btn-secondary'}`}
                type="button" disabled={Boolean(pending)} onClick={event => openComposer('request-changes', event.currentTarget)}>Request change</button>
              {blockers.length === 0 && <button className="btn btn-primary" type="button" disabled={Boolean(pending)}
                aria-describedby="decision-help" onClick={event => openComposer('approve', event.currentTarget)}>Approve v{version.number}</button>}
            </> : canSubmit && campaign.status !== 'in-review' ? <button className="btn btn-primary" disabled={Boolean(pending)} type="button" onClick={() => open('revise')}>{campaign.status === 'approved' ? 'Create revision' : 'Submit revision'}</button> : null}>
            {composer && <DecisionComposer key={composerKey} mode={composer.type} campaign={campaign} version={composer.version}
              live={live} sources={relevantSources} actorName={session?.account?.displayName} teamId={teamId}
              value={decisionDrafts.current[composerKey] || ''} onChange={value => { decisionDrafts.current[composerKey] = value }}
              cancel={closeComposer} submit={sendDecision} error={staleComposer ? { message: 'This version changed. Close this form and review the current version.' } : error}
              disabled={Boolean(pending) || staleComposer} />}
          </Review>}
      </>}
    </main>
    <div className="sr-only" role="status">{announcement}</div>
    {(modal || sourceForm) && <Dialog key={modal?.type || 'source'} title={sourceForm ? 'Add source' : { new: 'New submission', revise: 'Submit revision', share: 'Share workspace', history: 'History', activity: 'Activity', sources: 'Sources', account: 'Account', members: 'Team members and invitations', annotation: 'Review claim' }[modal.type]}
      side={!sourceForm && ['history', 'activity', 'sources'].includes(modal?.type)} close={sourceForm ? () => { setSourceForm(null); clearError() } : close}>
      {workspace && ['history', 'activity'].includes(modal?.type) && <Audit workspace={workspace} campaign={modal.type === 'history' ? campaign : null} version={version} inspect={inspect} />}
      {workspace && modal?.type === 'sources' && <div className="source-list" hidden={Boolean(sourceForm)}>
        {canSubmit && <button className="btn btn-primary" type="button" onClick={() => openSource()}><Plus size={15} />Add source</button>}
        {workspace.evidence.length ? workspace.evidence.map(source => <SourceRecord key={source.id} source={source}
          teamId={teamId} asOf={source.kind === 'fictional' ? workspace.demoDate : new Date().toISOString().slice(0, 10)} />) : <p className="subtle">No sources yet.</p>}
      </div>}
      {modal?.type === 'share' && <ShareForm share={share} error={error} pending={pending} />}
      {modal?.type === 'account' && <TeamAccount session={session} setSession={value => { setSession(value); if (teamId) refresh() }}
        invite={invite} consumeInvite={consumeInvite} teamId={teamId} />}
      {modal?.type === 'members' && team?.role === 'admin' && <TeamMembers teamId={teamId} teamName={team.name} accountId={session.account.id} />}
      {campaign && modal?.type === 'annotation' && <ClaimForm version={modal.version}
        priorClaims={campaign.versions.filter(item => item.number < modal.version.number).flatMap(item =>
          (item.annotations || []).filter(claim => claim.outcome !== 'supported' &&
            !modal.version.annotations?.some(current => current.resolvesAnnotationId === claim.id)).map(claim => ({ ...claim, version: item.number })))}
        sources={sources} teamId={teamId} actor={session?.account?.displayName}
        error={error} busy={Boolean(pending) || modal.version.id !== current?.id} save={saveAnnotation} />}
      {workspace && ['new', 'revise'].includes(modal?.type) && <div hidden={Boolean(sourceForm)}><SubmissionForm workspace={workspace} campaign={modal.type === 'revise' ? modal.campaign : null}
        version={modal.type === 'revise' ? modal.version : null} cancel={close} submit={sendSubmission}
        addSource={openSource} addedSource={addedSource} canAssign actorName={session?.account?.displayName}
        attachment={attachment}
        documentControl={<><DocumentUpload teamId={teamId} label="Creative original" onChange={setAttachment} onIncomplete={setAttachmentIncomplete} />
          {attachment?.documentId === modal.version?.creativeDocument?.documentId && attachment && <div className="import-heading">
            <p className="subtle">Original from v{modal.version.number} retained.</p><button type="button" className="btn btn-text" onClick={() => setAttachment(null)}>Remove previous original</button>
          </div>}</>}
        error={staleRevision ? { message: 'A newer version is available. Close and review it before resubmitting.' } : error}
        disabled={Boolean(pending) || staleRevision || attachmentIncomplete} /></div>}
      {sourceForm && <SourceForm product={sourceForm.product} actor={session?.account?.displayName || sourceForm.actor} teamId={teamId} error={error} busy={pending === 'action'} save={saveSource}
        cancel={() => { setSourceForm(null); clearError() }} />}
    </Dialog>}
  </>
}

createRoot(document.getElementById('root')).render(<App />)
