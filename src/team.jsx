import { useEffect, useRef, useState } from 'react'
import { startAuthentication, startRegistration } from '@simplewebauthn/browser'

async function api(path, data) {
  const response = await fetch(`/api/auth${path}`, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const payload = await response.json()
  if (!response.ok) throw Error(payload.error?.message || 'Could not complete the account request.')
  return payload
}

export function useTeamSession() {
  const [session, setSession] = useState(null)
  useEffect(() => { api('/session').then(setSession).catch(() => {}) }, [])
  return [session, setSession]
}

export function useInvite() {
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite'))
  useEffect(() => {
    const url = new URL(window.location.href)
    const hash = new URLSearchParams(url.hash.slice(1))
    if (hash.has('invite')) {
      hash.delete('invite')
      url.hash = hash.toString()
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])
  return [invite, () => setInvite(null)]
}

export function TeamAccount({ session, setSession, invite, consumeInvite, teamId }) {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function run(task) {
    setPending(true); setError('')
    try { await task() }
    catch (err) { setError(err.name === 'NotAllowedError' ? 'Passkey prompt cancelled or unavailable. You can try again.' : err.message) }
    finally { setPending(false) }
  }
  return <div className="submission-form">
    {!session?.account ? <>
      {invite && <p className="subtle">Sign in or create an account to accept your team invitation.</p>}
      <form className="submission-form" onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        run(async () => {
          const kind = signup ? 'register' : 'login'
          const { challengeId, options } = await api(`/${kind}/options`, signup ? { displayName: data.get('name') } : {})
          const response = await (signup ? startRegistration : startAuthentication)({ optionsJSON: options })
          setSession(await api(`/${kind}/verify`, { challengeId, response }))
        })
      }}>
        {signup && <label>Display name<input className="control" name="name" maxLength={80} required autoFocus /></label>}
        <button className="btn btn-primary fit" disabled={pending}>{pending ? 'Waiting for passkey…' : signup ? 'Create passkey account' : 'Sign in with a passkey'}</button>
      </form>
      <button type="button" className="btn btn-text fit" disabled={pending} onClick={() => { setSignup(value => !value); setError('') }}>
        {signup ? 'Use an existing account' : 'Create an account'}
      </button>
      <p className="subtle">Passkeys use your device. There is no email or password reset.</p>
    </> : <>
      <p><strong>{session.account.displayName}</strong></p>
      {invite && <button className="btn btn-primary fit" type="button" disabled={pending} onClick={() => run(async () => {
        const { team } = await api('/invites/accept', { token: invite })
        consumeInvite()
        window.location.assign(`?${new URLSearchParams({ teamId: team.id })}`)
      })}>Accept team invitation</button>}
      {session.teams.length > 0 && <section><h3>Your teams</h3><ul className="team-list">{session.teams.map(team =>
        <li key={team.id}><a href={`?${new URLSearchParams({ teamId: team.id })}`} aria-current={team.id === teamId ? 'page' : undefined}>{team.name}</a>
          <span className="subtle">{team.role}</span></li>)}</ul></section>}
      <form className="submission-form" onSubmit={event => {
        event.preventDefault()
        const name = new FormData(event.currentTarget).get('name')
        run(async () => {
          const { team } = await api('/teams', { name })
          window.location.assign(`?${new URLSearchParams({ teamId: team.id })}`)
        })
      }}>
        <label>New team name<input className="control" name="name" required maxLength={80} /></label>
        <button className="btn btn-primary fit" disabled={pending}>Create team</button>
      </form>
      <button className="btn btn-text fit" type="button" disabled={pending} onClick={() => run(async () => {
        setSession(await api('/logout', {}))
        if (teamId) window.location.assign('/')
      })}>Sign out</button>
    </>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </div>
}

export function TeamMembers({ teamId, teamName, accountId }) {
  const path = `/teams/${teamId}`
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [link, setLink] = useState(null)
  const [copied, setCopied] = useState(false)
  const [removal, setRemoval] = useState(null)
  const [notice, setNotice] = useState('')
  const field = useRef(null)
  const membersHeading = useRef(null)
  const removeTrigger = useRef(null)
  const cancelRemoval = useRef(null)
  const refresh = () => api(`${path}/members`).then(setData)
  useEffect(() => { refresh().catch(error => setError(error.message)) }, [teamId])
  useEffect(() => { if (removal) cancelRemoval.current?.focus() }, [removal])
  async function attempt(task) {
    setPending(true); setError('')
    try { await task(); await refresh() }
    catch (err) { setError(err.message) }
    finally { setPending(false) }
  }
  async function removeMember() {
    const member = removal
    setPending(true)
    setError('')
    setNotice('')
    try {
      await api(`${path}/members/${member.userId}/revoke`, {})
    } catch (err) {
      await refresh().catch(() => {})
      setError(err.message)
      setPending(false)
      return
    }
    if (member.userId === accountId) {
      window.location.assign('/')
      return
    }
    setRemoval(null)
    setNotice(`${member.displayName} was removed from ${teamName}.`)
    try { await refresh() }
    catch { setData(null); setError('The member was removed, but the list could not refresh. Reopen this panel to update it.') }
    finally { setPending(false); membersHeading.current?.focus() }
  }
  const lastAdmin = data?.members.filter(member => member.role === 'admin').length === 1
  return <div className="submission-form">
    <form className="submission-form" onSubmit={event => {
      event.preventDefault()
      const role = new FormData(event.currentTarget).get('role')
      attempt(async () => {
        const result = await api(`${path}/invites`, { role })
        setCopied(false)
        setLink({ id: result.id, url: `${window.location.origin}/#${new URLSearchParams({ invite: result.token })}` })
      })
    }}>
      <label>Invite role<select className="control" name="role" aria-label="Invite role"><option value="submitter">Submitter</option><option value="reviewer">Reviewer</option><option value="admin">Admin</option></select></label>
      <button className="btn btn-primary fit" disabled={pending || !data}>Create invitation</button>
    </form>
    {link && <div className="form-note"><label>Single-use invitation link<input ref={field} className="control" value={link.url} readOnly /></label>
      <div className="import-heading"><span className="subtle">Expires in 48 hours.</span><button type="button" className="btn btn-secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(link.url); setCopied(true) } catch { field.current?.select() }
      }}>{copied ? 'Copied' : 'Copy link'}</button></div></div>}
    {data && <><h3 ref={membersHeading} tabIndex={-1}>Members</h3><ul className="team-list">{data.members.map(member =>
      <li key={member.userId}><span>{member.displayName} <small className="subtle">{member.role}</small></span>
        {member.role === 'admin' && lastAdmin ? <small className="subtle">Last admin</small>
          : <button type="button" className="btn btn-secondary" aria-label={`Remove ${member.displayName}`}
            disabled={pending || Boolean(removal)} onClick={event => {
              removeTrigger.current = event.currentTarget
              setRemoval(member)
              setError('')
              setNotice('')
            }}>Remove</button>}</li>)}</ul>
      {removal && <section className="form-note" aria-labelledby="remove-member-title">
        <h4 id="remove-member-title">Remove {removal.displayName} from {teamName}?</h4>
        <p>They will lose access to this team’s workspace and originals. Other teams and past activity won’t change.</p>
        <div className="button-pair"><button type="button" className="btn btn-secondary" ref={cancelRemoval} disabled={pending} onClick={() => {
          setRemoval(null)
          setError('')
          requestAnimationFrame(() => removeTrigger.current?.focus())
        }}>Cancel</button>
          <button type="button" className="btn btn-primary"
            disabled={pending || !data.members.some(member => member.userId === removal.userId) || (removal.role === 'admin' && lastAdmin)}
            onClick={removeMember}>{pending ? 'Removing…' : 'Remove member'}</button></div>
      </section>}
      {data.invites.length > 0 && <><h3>Pending invitations</h3><ul className="team-list">{data.invites.map(invite =>
        <li key={invite.id}><span>{invite.role}</span><button type="button" className="btn btn-secondary" disabled={pending} onClick={() => attempt(async () => {
          await api(`${path}/invites/${invite.id}/revoke`, {})
          if (link?.id === invite.id) setLink(null)
        })}>Revoke invitation</button></li>)}</ul></>}</>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="subtle" role="status">{notice}</p>}
  </div>
}
