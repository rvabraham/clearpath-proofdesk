import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Clock, Plus, Search, Share2 } from 'lucide-react'
import { diffVersions, getApprovalBlockers, getCurrentVersion } from './engine/index.mjs'
import { makeShareUrl } from './api.mjs'
import { useWorkspace } from './useWorkspace.js'
import { queueRows, products, statuses } from './review-model.mjs'
import { BlockingObservation, Chip, Comparison, Creative, day, Evidence, FindingDetails, Source, timestamp } from './panels.jsx'
import { DecisionComposer, SubmissionForm } from './forms.jsx'
import './juice.css'
import './app.css'

const keys = { 'in-review': 'review', 'changes-requested': 'blocked', draft: 'neutral', approved: 'approved' }
const eventNames = { submitted: 'Submission received', 'changes-requested': 'Changes requested', approved: 'Approved', 'evidence-added': 'Evidence added' }
const initials = value => value.split(/\s+/).slice(0, 2).map(word => word[0]).join('')

function pinCampaign(id) {
  const hash = new URLSearchParams(window.location.hash.slice(1))
  hash.set('case', id)
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${hash}`)
}

function Avatar({ name }) {
  const file = { 'Maya Chen': 'maya', 'Jordan Lee': 'jordan' }[name]
  return file ? <img className="avatar" src={`/avatars/${file}.jpg`} alt="" /> : <span className="avatar initials" aria-hidden="true">{initials(name)}</span>
}

function Dialog({ title, sub, type, close, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className={type === 'drawer' ? 'drawer modal-drawer' : 'panel-card modal-panel'}
    aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); close() }} onClick={event => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
    }}>
    <div className="drawer-head"><div><h2 id="dialog-title" className="drawer-title">{title}</h2>{sub && <p className="panel-sub">{sub}</p>}</div>
      <button className="btn btn-secondary compact" type="button" onClick={close}>Close</button>
    </div>
    <div className="drawer-body">{children}</div>
  </dialog>
}

function Audit({ workspace, campaign, active, inspect }) {
  const audit = workspace.audit.filter(event => !campaign || event.campaignId === campaign.id).toReversed()
  return <>
    {campaign && <section className="audit-versions">
      <h3 className="field-label">Versions</h3>
      <div className="button-pair">{campaign.versions.toReversed().map(version => <button key={version.id}
        type="button" className={`btn ${active?.id === version.id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => inspect(version.id)}>
        v{version.number}{version.id === getCurrentVersion(campaign).id ? ' · Current' : ''}{version.decision?.outcome === 'approved' ? ' · Approved' : ''}
      </button>)}</div>
    </section>}
    <ol className="timeline">{audit.map((event, index) => {
      const item = workspace.campaigns.find(item => item.id === event.campaignId)
      const version = item?.versions.find(version => version.id === event.versionId)
      return <li className={`timeline-item${index === 0 ? ' is-current' : ''}`} key={event.id}>
        <span className="timeline-dot" />
        <strong className="timeline-title">{eventNames[event.type]}{version && ` (v${version.number})`}</strong>
        <span className="timeline-desc">{event.actor}{!campaign && item && ` · ${item.title}`}</span>
        <p className="timeline-desc">{event.note}</p>
        <time className="timeline-time" dateTime={event.at}>{timestamp(event.at)}</time>
      </li>
    })}</ol>
    {!audit.length && <p className="panel-sub">No decisions or submissions yet.</p>}
  </>
}

function Queue({ workspace, rows, selected, choose, filter, updateFilter }) {
  const [filterOpen, setFilterOpen] = useState(false)
  return <aside id="queue" className="queue-pane" aria-label="Review queue">
    <div className="queue-header">
      <h2 className="queue-title" tabIndex={-1} id="queue-title">Queue · {rows.length}</h2>
      <div className="queue-nav-hint">
        <button type="button" className="queue-tool" onClick={() => setFilterOpen(open => !open)} aria-label="Filter queue"
          aria-expanded={filterOpen} aria-controls="queue-filters"><Search size={14} strokeWidth={1.75} /></button>
        <span className="queue-keys" title="J and K switch cases"><kbd className="kbd">J</kbd> <kbd className="kbd">K</kbd></span>
      </div>
    </div>
    {filterOpen && <div id="queue-filters" className="queue-filters">
      <input className="control" type="search" placeholder="Search campaigns" aria-label="Search campaigns"
        value={filter.search} onChange={event => updateFilter({ ...filter, search: event.target.value })} autoFocus />
      <select className="control" aria-label="Filter by status" value={filter.status} onChange={event => updateFilter({ ...filter, status: event.target.value })}>
        <option value="">All statuses</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
    </div>}
    <ul className="queue-list" aria-label="Campaigns">{rows.map(({ campaign, current, waiting, touches }) => <li key={campaign.id}>
      <button className={`queue-item${campaign.id === selected ? ' is-selected' : ''}`} type="button"
        aria-current={campaign.id === selected ? 'true' : undefined} data-campaign={campaign.id} onClick={() => choose(campaign.id)}>
        <span className="queue-item-top"><span className="queue-item-name">{campaign.title}</span><Chip tone={keys[campaign.status]}>{statuses[campaign.status]}</Chip></span>
        <span className="queue-item-meta"><span>{campaign.channel} · v{current.number}</span><span>{campaign.owner}</span></span>
        <span className="sr-only">{waiting}. {touches} {touches === 1 ? 'touch' : 'touches'}.</span>
      </button>
    </li>)}</ul>
    {!rows.length && <div className="queue-empty"><p>No campaigns match these filters.</p><button type="button" className="btn btn-secondary compact"
      onClick={() => updateFilter({ status: '', search: '' })}>Clear filters</button></div>}
    <div className="queue-footer"><span>Synthetic case data</span><span>{day(workspace.demoDate)}</span></div>
  </aside>
}

function ShareForm({ share, error, pending }) {
  const [url, setUrl] = useState('')
  const [copyState, setCopyState] = useState('')
  const input = useRef(null)
  async function generate() {
    const response = await share()
    if (response) {
      setUrl(makeShareUrl(response.token))
      setCopyState('')
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyState('Link copied.')
    } catch {
      input.current?.select()
      setCopyState('Link selected. Copy it using your keyboard or device.')
    }
  }
  return <div className="submission-form">
    <p><strong>Anyone with this link can view and edit this demo.</strong> Share only synthetic data. Generating a new link replaces the previous link; people already connected keep access.</p>
    {url ? <><label>Demo link<input className="control" ref={input} value={url} readOnly /></label>
      <button className="btn btn-primary fit" type="button" onClick={copy}>Copy link</button></>
      : <button className="btn btn-primary fit" type="button" onClick={generate} disabled={Boolean(pending)}>{pending === 'share' ? 'Generating…' : 'Generate demo link'}</button>}
    <p role="status">{copyState}</p>
    {error && <p role="alert" className="form-error">{error.message}</p>}
  </div>
}

function App() {
  const { workspace, revision, pending, error, clearError, refresh, act, share } = useWorkspace()
  const [campaignId, setCampaign] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('case'))
  const [versionId, setVersion] = useState(null)
  const [filter, setFilter] = useState({ search: '', status: '' })
  const [modal, setModal] = useState(null)
  const [composer, setComposer] = useState(null)
  const [announcement, announce] = useState('')
  const heading = useRef(null)
  const composerTrigger = useRef(null)
  const rows = workspace ? queueRows(workspace, filter) : []
  const allRows = workspace ? queueRows(workspace) : []
  const active = allRows.find(row => row.campaign.id === campaignId) || rows[0]
  const campaign = active?.campaign
  const current = active?.current
  const version = campaign?.versions.find(version => version.id === versionId) || current
  const previous = campaign?.versions.find(item => item.number === version.number - 1)
  const priorDecision = campaign?.versions.toReversed().find(item => item.number < version.number && item.decision)
  const blockers = getApprovalBlockers(version)
  const attached = workspace?.evidence.filter(source => version?.evidenceIds.includes(source.id)) || []
  const historical = version?.id !== current?.id
  const canDecide = campaign?.status === 'in-review' && !historical
  const title = campaign?.title
  const saving = Boolean(pending)

  function choose(id) {
    pinCampaign(id)
    setCampaign(id)
    setVersion(null)
    setComposer(null)
    clearError()
    requestAnimationFrame(() => heading.current?.focus())
  }
  function focusQueue() {
    const buttons = [...document.querySelectorAll('[data-campaign]')]
    const target = buttons.find(button => button.dataset.campaign === campaign?.id) || document.getElementById('queue-title')
    target?.focus()
  }
  function open(type) {
    clearError()
    setModal({ type, campaign, version, revision })
  }
  function closeModal() {
    setModal(null)
    clearError()
  }
  function openComposer(type, trigger = document.activeElement) {
    pinCampaign(campaign.id)
    setCampaign(campaign.id)
    composerTrigger.current = trigger
    clearError()
    setComposer({ type, version, revision })
  }
  function closeComposer() {
    setComposer(null)
    clearError()
    requestAnimationFrame(() => {
      if (composerTrigger.current?.isConnected) composerTrigger.current.focus()
      else heading.current?.focus()
    })
  }
  async function submitDecision(note) {
    if (!note || !composer || composer.version.id !== current.id) return
    const result = await act({ type: composer.type, campaignId: campaign.id, versionId: composer.version.id, note, actor: campaign.reviewer },
      error?.code === 'revision_conflict' ? revision : composer.revision)
    if (!result) return
    announce(composer.type === 'approve' ? `Approved version ${version.number}.` : `Change request sent to ${campaign.owner}.`)
    closeComposer()
  }
  async function submitCreative(action) {
    const result = await act(action, error?.code === 'revision_conflict' ? revision : modal.revision)
    if (!result) return
    const event = result.workspace.audit.at(-1)
    setFilter({ status: '', search: '' })
    closeModal()
    choose(event.campaignId)
    announce(`${action.type === 'create-campaign' ? 'Campaign submitted' : 'Revision submitted'} for review.`)
  }
  useEffect(() => {
    function shortcut(event) {
      if (modal || event.metaKey || event.altKey || event.ctrlKey || event.defaultPrevented) return
      if (event.key === 'Escape' && composer) { closeComposer(); return }
      if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]')) return
      if (!(event.target instanceof HTMLElement) || !event.target.closest('#queue, #main')) return
      const key = event.key.toLowerCase()
      if (key === 'h' && campaign) { event.preventDefault(); open('audit') }
      if (key === 'r' && canDecide && !saving && !composer) { event.preventDefault(); openComposer('request-changes') }
      if (['j', 'k'].includes(key) && rows.length) {
        event.preventDefault()
        const position = rows.findIndex(item => item.campaign.id === campaign?.id)
        const step = key === 'j' ? 1 : -1
        choose(rows[(position < 0 ? 0 : (position + step + rows.length) % rows.length)].campaign.id)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })

  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to review</a>
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="brand" onClick={focusQueue} aria-label="Proofdesk, review queue">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#34d39b" /><path d="M2 17L17 2H22V7L7 22H2V17Z" fill="#2dd4bf" />
            <path d="M12 22L22 12V17C22 19.7614 19.7614 22 17 22H12Z" fill="#818cf8" />
          </svg><span>Proofdesk</span>
        </button>
        {workspace && <nav className="nav-tabs" aria-label="Workspace">
          <button className="nav-tab is-active" type="button" onClick={focusQueue}>Review queue</button>
          <button className="nav-tab" type="button" onClick={() => open('activity')}>Activity</button>
          <button className="nav-tab" type="button" onClick={() => open('vault')}>Evidence vault</button>
        </nav>}
      </div>
      {workspace && <div className="topbar-right">
        <button className="btn btn-secondary share-button" type="button" aria-label="Share demo" title="Share demo" onClick={() => open('share')}><Share2 size={14} strokeWidth={1.75} /></button>
        <button className="btn btn-secondary" type="button" onClick={() => open('new')}><Plus size={14} strokeWidth={1.75} />New submission</button>
        <div className="reviewer-pill" title="Demo reviewer, not a signed-in account"><Avatar name="Maya Chen" /><span>Maya Chen</span></div>
      </div>}
    </header>

    {!workspace ? <main className="workspace-message" id="main" tabIndex={-1}>
      <h1 className="case-title">{error ? 'Could not open this workspace' : 'Opening your review queue…'}</h1>
      {error && <><p role="alert">{error.message}</p><button type="button" className="btn btn-primary fit" onClick={refresh}>
        {error.code === 'invalid_share' ? 'Open my demo instead' : 'Retry'}
      </button></>}
    </main> : <div className="workspace">
      <Queue workspace={workspace} rows={rows} selected={campaign?.id} choose={choose} filter={filter} updateFilter={next => { setFilter(next); setCampaign(null); setVersion(null); setComposer(null) }} />
      <main id="main" className="review-main" tabIndex={-1}>
        {error && !modal && !composer && <div className="blocking-strip form-error" role="alert">
          <span>{error.message}</span><button className="btn btn-secondary" type="button" disabled={saving} onClick={refresh}>Refresh workspace</button>
        </div>}
        {!campaign ? <section className="workspace-message">
          <h1 className="case-title" tabIndex={-1} ref={heading}>No campaigns to review</h1>
          <p>Clear the filters or submit a new campaign.</p>
          <button className="btn btn-secondary fit" type="button" onClick={() => open('new')}>New submission</button>
        </section> : <>
          <section className="case-header">
            <div className="case-identity">
              <div className="case-eyebrow">
                <span className="version-badge">v{version.number}</span><span>{campaign.channel} · {products[campaign.product]}</span><span>·</span>
                {historical ? <Chip tone={version.decision ? keys[version.decision.outcome] : 'neutral'}>{version.decision ? statuses[version.decision.outcome] : 'Historical version'}</Chip>
                  : <Chip tone={keys[campaign.status]}>{statuses[campaign.status]}</Chip>}
              </div>
              <h1 className="case-title" tabIndex={-1} ref={heading}>{title}</h1>
              <div className="case-meta-row">
                <span className="meta-person"><Avatar name={campaign.owner} /><span>Owner <strong>{campaign.owner}</strong></span></span>
                <span className="meta-person">Reviewer <strong>{campaign.reviewer}</strong></span><span>As of {day(workspace.demoDate)}</span>
              </div>
            </div>
            <div className="case-header-actions">
              {historical && <button className="btn btn-secondary" type="button" onClick={() => { setVersion(null); heading.current?.focus() }}>Return to current v{current.number}</button>}
              <button className="btn btn-secondary" type="button" onClick={() => open('audit')}><Clock size={14} strokeWidth={1.75} /> Audit log <kbd className="kbd queue-keys">H</kbd></button>
            </div>
          </section>
          <BlockingObservation findings={blockers} sources={attached} version={version} />
          <section className="compare-stage" aria-label="Creative claim compared with source evidence">
            <Creative campaign={campaign} version={version} blockers={blockers} />
            <Evidence sources={attached} version={version} asOf={workspace.demoDate} />
          </section>
          {previous && <section className="review-extras"><Comparison previous={previous} version={version} diff={diffVersions(previous, version)} docs={workspace.evidence} /></section>}
          {(version.decision || priorDecision) && <div className="decision-record source-excerpt">
            <strong>{version.decision ? `v${version.number} · ${statuses[version.decision.outcome]}` : `Previous decision · v${priorDecision.number} · ${statuses[priorDecision.decision.outcome]}`}</strong>
            <p>{(version.decision || priorDecision.decision).note}</p>
            <p>{(version.decision || priorDecision.decision).actor} · {timestamp((version.decision || priorDecision.decision).at)}</p>
          </div>}
          <FindingDetails version={version} blocking={blockers} />
          {composer && <DecisionComposer mode={composer.type} campaign={campaign} version={composer.version}
            cancel={closeComposer} submit={submitDecision} error={composer.version.id === current.id ? error : { message: 'A newer version is in the queue. Close this form and review it before deciding.' }}
            disabled={saving || composer.version.id !== current.id || !canDecide} />}
          <footer className="decision-bar">
            <div className="decision-status">
              {historical ? <><Chip>History</Chip><span>Read-only v{version.number}</span></>
                : canDecide && blockers.length ? <><Chip tone="blocked">Blocked</Chip><span>v{version.number} cannot be approved until {blockers.length === 1 && blockers[0].key === 'apr' && blockers[0].status === 'mismatch' ? 'the APR mismatch is resolved' : 'the blocking findings are resolved'}.</span></>
                  : canDecide ? <><Chip tone="approved">No blockers</Chip><span>Ready for reviewer sign-off on v{version.number}.</span></>
                    : <><Chip tone={keys[campaign.status]}>{statuses[campaign.status]}</Chip><span>{active.waiting}.</span></>}
              <span className="sr-only">{active.touches} recorded {active.touches === 1 ? 'touch' : 'touches'}.</span>
            </div>
            {!historical && <div className="decision-actions">
              {canDecide ? <>
                <button className="btn btn-primary" type="button" disabled={saving} onClick={event => openComposer('request-changes', event.currentTarget)}>Request change <kbd className="kbd queue-keys">R</kbd></button>
                <button className={`btn ${blockers.length ? 'btn-blocked' : 'btn-secondary'}`} disabled={Boolean(blockers.length) || saving} type="button"
                  title={blockers[0]?.title} onClick={event => openComposer('approve', event.currentTarget)}>Approve v{version.number}</button>
              </> : <button className="btn btn-primary" type="button" disabled={saving} onClick={() => open('revise')}>
                {campaign.status === 'approved' ? 'Create revision' : 'Submit revision'}</button>}
            </div>}
          </footer>
        </>}
      </main>
    </div>}
    <p className="sr-only" role="status">{announcement}</p>

    {modal && <Dialog key={modal.type} close={closeModal} type={['audit', 'activity', 'vault'].includes(modal.type) ? 'drawer' : 'panel'}
      title={{ audit: 'Audit log', activity: 'Activity', vault: 'Evidence vault', share: 'Share demo', new: 'New submission', revise: 'Submit revision' }[modal.type]}
      sub={modal.type === 'audit' ? `${campaign.title} · v${version.number} · ${active.touches} ${active.touches === 1 ? 'touch' : 'touches'}` : undefined}>
      {['audit', 'activity'].includes(modal.type) && <Audit workspace={workspace} campaign={modal.type === 'audit' ? campaign : null} active={version}
        inspect={id => { setVersion(id); setComposer(null); closeModal(); requestAnimationFrame(() => heading.current?.focus()) }} />}
      {modal.type === 'vault' && <div className="vault-items">{workspace.evidence.map(source =>
        <Source key={source.id} source={source} asOf={workspace.demoDate} />)}</div>}
      {modal.type === 'share' && <ShareForm share={share} error={error} pending={pending} />}
      {['new', 'revise'].includes(modal.type) && <SubmissionForm workspace={workspace}
        campaign={modal.type === 'revise' ? modal.campaign : null} version={modal.type === 'revise' ? modal.version : null}
        cancel={closeModal} submit={submitCreative} error={modal.type === 'revise' && modal.version.id !== current?.id
          ? { message: 'This campaign has a newer version. Close this form and review the current version.' } : error}
        disabled={saving || (modal.type === 'revise' && modal.version.id !== current?.id)} />}
    </Dialog>}
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
