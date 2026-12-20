import { useEffect, useState } from 'react'
import { api } from '../api'
import { useFeedback } from '../feedbackContext'
import { errorText, formatRange } from '../format'
import { translations } from '../translations'
import StayRooming from './StayRooming'

/* One trip: its staff, its hotel stays, and the rooming of the chosen stay. */
function TripPage({ tripId, language, onBack }) {
  const t = translations[language]
  const { notify } = useFeedback()
  const [trip, setTrip] = useState(null)
  const [error, setError] = useState('')
  const [stayId, setStayId] = useState(null)
  const [version, setVersion] = useState(0)        // bumps when staff change, so the rooming reloads

  const [tick, setTick] = useState(0)
  const load = () => setTick((n) => n + 1)

  useEffect(() => {
    let cancelled = false
    api(`/trips/${tripId}`)
      .then((data) => {
        if (cancelled) return
        setTrip(data)
        setStayId((current) => (data.stays_list.some((s) => s.id === current) ? current : data.stays_list[0]?.id ?? null))
        setError('')
      })
      .catch((err) => { if (!cancelled) setError(errorText(err, t)) })
    return () => { cancelled = true }
  }, [tripId, t, tick])

  async function run(action, success) {
    try {
      const result = await action()
      if (success) notify(success)
      load()
      setVersion((v) => v + 1)
      return result
    } catch (err) {
      notify(errorText(err, t), 'error')
      return null
    }
  }

  if (error) return (
    <>
      <button type="button" className="btn ghost back" onClick={onBack}>← {t.allTrips}</button>
      <p className="notice error" role="alert">{error}</p>
    </>
  )
  if (!trip) return <p className="muted">{t.loading}</p>

  const people = trip.bookings.reduce((sum, b) => sum + b.places, 0)
  const missing = trip.bookings.reduce((sum, b) => sum + b.missing_passengers, 0)

  return (
    <>
      <button type="button" className="btn ghost back" onClick={onBack}>← {t.allTrips}</button>
      <header className="trip-header">
        <p className="trip-dates">{formatRange(trip.departure_date, trip.return_date)}</p>
        <h1 className="page-title">{trip.destination}</h1>
        <p className="muted">
          {t.peopleCount.replace('{n}', people)} · {t.bookingsCount.replace('{n}', trip.bookings.length)}
        </p>
        {missing > 0 && <p className="notice warn">{t.missingPassengers.replace('{n}', missing)}</p>}
      </header>

      <Staff trip={trip} t={t} run={run} />

      <section className="card">
        <h2>{t.hotels}</h2>
        {trip.stays_list.length > 0 && (
          <div className="tabs" role="tablist" aria-label={t.hotels}>
            {trip.stays_list.map((stay) => (
              <button
                key={stay.id}
                type="button"
                role="tab"
                aria-selected={stay.id === stayId}
                className={`tab ${stay.id === stayId ? 'active' : ''}`}
                onClick={() => setStayId(stay.id)}
              >
                {stay.hotel}
                <small>{formatRange(stay.check_in, stay.check_out)}</small>
              </button>
            ))}
          </div>
        )}
        <AddStay
          trip={trip}
          t={t}
          first={trip.stays_list.length === 0}
          onAdd={async (body) => {
            const stay = await run(() => api(`/trips/${trip.id}/stays`, { method: 'POST', body }), t.hotelAdded)
            if (stay) setStayId(stay.id)
          }}
        />
      </section>

      {stayId !== null && (
        <StayRooming
          key={stayId}
          stayId={stayId}
          tripId={trip.id}
          version={version}
          language={language}
          onStayChanged={load}
          onStayDeleted={() => { setStayId(null); load() }}
        />
      )}
    </>
  )
}

function Staff({ trip, t, run }) {
  const [form, setForm] = useState({ role: 'escort', name: '', phone: '' })
  // A new form after each add, so the emptied name field is not shown as an error
  const [formKey, setFormKey] = useState(0)
  const known = new Set(trip.staff.map((s) => s.name.trim().toLowerCase()))
  // Guides already written on the buses in Management, not added here yet
  const suggested = trip.buses.filter((bus) => bus.guide && !known.has(bus.guide.trim().toLowerCase()))

  async function add(event) {
    event.preventDefault()
    const done = await run(() => api(`/trips/${trip.id}/staff`, { method: 'POST', body: form }), t.staffAdded)
    if (done) {
      setForm({ role: form.role, name: '', phone: '' })
      setFormKey((k) => k + 1)
    }
  }

  return (
    <section className="card">
      <h2>{t.staff}</h2>
      <p className="muted small">{t.staffHint}</p>
      {trip.staff.length > 0 && (
        <ul className="staff-list">
          {trip.staff.map((member) => (
            <li key={member.id}>
              <span className="role-tag">{t[`role_${member.role}`]}</span>
              <span className="staff-who">
                <span>{member.name}</span>
                {member.phone && <a href={`tel:${member.phone}`} className="muted">{member.phone}</a>}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`${t.remove}: ${member.name}`}
                onClick={() => run(() => api(`/staff/${member.id}`, { method: 'DELETE' }), t.staffRemoved)}
              >×</button>
            </li>
          ))}
        </ul>
      )}
      {suggested.length > 0 && (
        <div className="suggestions">
          {suggested.map((bus) => (
            <button
              key={bus.id}
              type="button"
              className="btn"
              onClick={() => run(() => api(`/trips/${trip.id}/staff`, {
                method: 'POST', body: { role: 'guide', name: bus.guide },
              }), t.staffAdded)}
            >
              + {bus.guide} <small>({t.role_guide}, {bus.name})</small>
            </button>
          ))}
        </div>
      )}
      <form key={formKey} className="inline-form" onSubmit={add}>
        <label>
          <span>{t.role}</span>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {['guide', 'escort', 'organizer', 'driver'].map((role) => <option key={role} value={role}>{t[`role_${role}`]}</option>)}
          </select>
        </label>
        <label>
          <span>{t.name}</span>
          <input value={form.name} maxLength={200} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label>
          <span>{t.phone}</span>
          <input type="tel" value={form.phone} maxLength={50} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </label>
        <button type="submit" className="btn primary">{t.add}</button>
      </form>
    </section>
  )
}

function AddStay({ trip, t, first, onAdd }) {
  const [open, setOpen] = useState(first)
  const [form, setForm] = useState({
    hotel: trip.hotel || '', check_in: trip.departure_date || '', check_out: trip.return_date || '',
  })

  if (!open) {
    return <button type="button" className="btn" onClick={() => setOpen(true)}>+ {t.addHotel}</button>
  }

  return (
    <form
      className="inline-form"
      onSubmit={async (event) => {
        event.preventDefault()
        await onAdd({ hotel: form.hotel, check_in: form.check_in || null, check_out: form.check_out || null })
        setOpen(false)
      }}
    >
      {first && <p className="muted small full">{t.firstHotelHint}</p>}
      <label>
        <span>{t.hotel}</span>
        <input value={form.hotel} maxLength={200} required onChange={(e) => setForm({ ...form, hotel: e.target.value })} />
      </label>
      <label>
        <span>{t.checkIn}</span>
        <input type="date" value={form.check_in} onChange={(e) => setForm({ ...form, check_in: e.target.value })} />
      </label>
      <label>
        <span>{t.checkOut}</span>
        <input type="date" value={form.check_out} min={form.check_in || undefined}
          onChange={(e) => setForm({ ...form, check_out: e.target.value })} />
      </label>
      <button type="submit" className="btn primary">{t.addHotel}</button>
      {!first && <button type="button" className="btn ghost" onClick={() => setOpen(false)}>{t.cancel}</button>}
    </form>
  )
}

export default TripPage
