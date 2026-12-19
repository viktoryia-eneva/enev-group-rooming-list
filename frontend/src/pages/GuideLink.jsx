import { useEffect, useState } from 'react'
import { api } from '../api'
import { useFeedback } from '../feedbackContext'
import { errorText, formatDate } from '../format'

/* The office's side of the guide's link: make it, copy or share it, stop it.
   The secret is shown only right after it is made; a lost link is simply
   made again (the old one stops working). */
export function GuideLinkCard({ stayId, t }) {
  const { notify, confirm } = useFeedback()
  const [status, setStatus] = useState(null)
  const [url, setUrl] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/stays/${stayId}/guide-link`)
      .then((result) => { if (!cancelled) setStatus(result) })
      .catch(() => { if (!cancelled) setStatus({ active: false }) })
    return () => { cancelled = true }
  }, [stayId])

  async function make() {
    if (status?.active && !await confirm({ title: t.guideLinkAgainTitle, message: t.guideLinkAgainMessage, confirmLabel: t.guideLinkMake })) return
    try {
      const result = await api(`/stays/${stayId}/guide-link`, { method: 'POST' })
      setStatus(result)
      // After "#": browsers never send this part to a server
      setUrl(`${location.origin}/g#${result.token}`)
    } catch (err) {
      notify(err?.detail === 'The hotel has no dates' ? t.guideLinkNoDates
        : err?.detail === 'The stay is over' ? t.guideLinkOver : errorText(err, t), 'error')
    }
  }

  async function stop() {
    try {
      setStatus(await api(`/stays/${stayId}/guide-link`, { method: 'DELETE' }))
      setUrl('')
      notify(t.guideLinkStopped)
    } catch (err) {
      notify(errorText(err, t), 'error')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      notify(t.copied)
    } catch {
      notify(t.copyFailed, 'error')
    }
  }

  const until = status?.expires_at ? formatDate(status.expires_at.slice(0, 10)) : ''

  return (
    <section className="card" aria-labelledby="guide-link-title">
      <h2 id="guide-link-title">{t.guideLink}</h2>
      <p className="muted small">{t.guideLinkHint}</p>
      {status?.active && !url && <p className="status ok">{t.guideLinkActive.replace('{date}', until)}</p>}
      {url && (
        <div className="link-box">
          <input readOnly value={url} aria-label={t.guideLink} onFocus={(e) => e.currentTarget.select()} />
          <div className="list-actions">
            <button type="button" className="btn primary" onClick={copy}>{t.copy}</button>
            {'share' in navigator && (
              <button type="button" className="btn" onClick={() => navigator.share({ title: t.guideLink, url }).catch(() => {})}>{t.share}</button>
            )}
          </div>
          <p className="muted small">{t.guideLinkOnce.replace('{date}', until)}</p>
        </div>
      )}
      <div className="list-actions">
        <button type="button" className={`btn ${url ? '' : 'primary'}`} onClick={make}>
          {status?.active ? t.guideLinkNew : t.guideLinkMake}
        </button>
        {status?.active && <button type="button" className="btn ghost danger-text" onClick={stop}>{t.guideLinkStop}</button>}
      </div>
    </section>
  )
}
