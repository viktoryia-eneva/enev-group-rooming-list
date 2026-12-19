import { useEffect, useState } from 'react'
import { guideApi } from '../api'
import { formatRange } from '../format'
import { translations } from '../translations'

/* The guide's phone screen, opened from the office's link (/g#token) without
   a password: one hotel, who sleeps where, the booking phones, and a big tick
   for everyone who has checked in. Names come as they are; no EGN, no gender. */
export default function Guide() {
  const [language, setLanguage] = useState(() => (localStorage.getItem('enev-language') === 'en' ? 'en' : 'bg'))
  const t = translations[language]
  const token = location.hash.slice(1)
  const [data, setData] = useState(null)
  const [dead, setDead] = useState(!token)
  const [offline, setOffline] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  useEffect(() => {
    if (!token) return undefined
    let cancelled = false
    guideApi(token, '/guide/stay')
      .then((result) => { if (!cancelled) { setData(result); setOffline(false) } })
      .catch((err) => {
        if (cancelled) return
        if (err?.status === 401) setDead(true)
        else setOffline(true)
      })
    return () => { cancelled = true }
  }, [token, tick])

  // A different link pasted into the same tab changes only the part after "#"
  useEffect(() => {
    const reload = () => location.reload()
    window.addEventListener('hashchange', reload)
    return () => window.removeEventListener('hashchange', reload)
  }, [])

  // Fresh data when the guide comes back to the screen (the office may have moved someone)
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [])

  async function toggle(person) {
    const checked = !person.checked_in
    // Show the tick at once; the server's answer follows
    setData((d) => ({
      ...d,
      rooms: d.rooms.map((r) => ({ ...r, guests: r.guests.map((g) => (g.guest_id === person.guest_id ? { ...g, checked_in: checked } : g)) })),
    }))
    try {
      await guideApi(token, `/guide/room-guests/${person.guest_id}/check-in`, { method: 'PUT', body: { checked } })
    } catch (err) {
      if (err?.status === 401) setDead(true)
      else setOffline(true)
      setTick((n) => n + 1)
    }
  }

  const switchLanguage = () => {
    const next = language === 'bg' ? 'en' : 'bg'
    localStorage.setItem('enev-language', next)
    setLanguage(next)
  }

  const header = (
    <header className="topbar">
      <span className="brand"><img src="/icons/logo-96.png" alt="" width="32" height="32" />Enev Rooming <small>{t.guideApp}</small></span>
      <div className="topbar-actions">
        <button type="button" className="btn ghost" onClick={switchLanguage}>{language === 'bg' ? 'EN' : 'BG'}</button>
      </div>
    </header>
  )

  if (dead) {
    return (
      <>
        {header}
        <main className="page guide-page">
          <section className="card"><h1 className="page-title">{t.guideDeadTitle}</h1><p>{t.guideDead}</p></section>
        </main>
      </>
    )
  }
  if (!data) return <>{header}<main className="page guide-page"><p className="muted">{offline ? t.serverUnavailable : t.loading}</p></main></>

  const everyone = data.rooms.flatMap((r) => r.guests)
  const done = everyone.filter((g) => g.checked_in).length

  return (
    <>
      {header}
      <main className="page guide-page">
        <div>
          <p className="trip-date">{formatRange(data.check_in, data.check_out)}</p>
          <h1 className="page-title">{data.hotel}</h1>
          {data.trip && <p className="muted">{data.trip}</p>}
        </div>

        <p className={`guide-progress ${done === everyone.length && everyone.length ? 'ok' : ''}`} role="status">
          {done === everyone.length && everyone.length
            ? t.guideAllIn
            : t.guideProgress.replace('{n}', done).replace('{m}', everyone.length)}
        </p>
        {offline && <p className="notice warn">{t.guideOffline}</p>}

        <ul className="guide-rooms">
          {data.rooms.map((room) => (
            <li key={room.name} className="card">
              <h2>{room.name}</h2>
              {room.guests.length === 0 && <p className="muted small">{t.emptyRoom}</p>}
              <ul className="guide-people">
                {room.guests.map((g) => (
                  <li key={g.guest_id} className={g.checked_in ? 'in' : ''}>
                    <button type="button" className="tick" aria-pressed={g.checked_in} onClick={() => toggle(g)}
                      aria-label={`${g.checked_in ? t.guideUntick : t.guideTick}: ${g.name}`}>
                      {g.checked_in ? '✓' : ''}
                    </button>
                    <div className="person">
                      <span className="person-name">
                        {g.name ?? '—'}
                        {g.kind === 'staff' && <span className="role-tag">{t[`role_${g.role}`]}</span>}
                        {g.left_trip && <span className="badge red">{t.leftTripBadge}</span>}
                      </span>
                      {g.note && <span className="note">„{g.note}“</span>}
                    </div>
                    {g.phone && <a className="btn ghost phone" href={`tel:${g.phone}`}>{g.phone}</a>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        {data.without_room.length > 0 && (
          <section className="card">
            <h2>{t.withoutRoom} <span className="muted">· {data.without_room.length}</span></h2>
            <p>{data.without_room.join(', ')}</p>
            <p className="muted small">{t.guideAskOffice}</p>
          </section>
        )}
      </main>
    </>
  )
}
