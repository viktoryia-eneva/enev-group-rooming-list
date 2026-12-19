import { useEffect, useState } from 'react'
import { api } from '../api'
import { errorText, formatRange, todayIso } from '../format'
import { translations } from '../translations'

/* Trip picker: upcoming trips first, then the ones that just ended. */
function Trips({ language, onOpen }) {
  const t = translations[language]
  const [trips, setTrips] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api('/trips')
      .then((data) => { if (!cancelled) setTrips(data) })
      .catch((err) => { if (!cancelled) setError(errorText(err, t)) })
    return () => { cancelled = true }
  }, [t])

  if (error) return <p className="notice error" role="alert">{error}</p>
  if (!trips) return <p className="muted">{t.loading}</p>

  const today = todayIso()
  const ended = (trip) => (trip.return_date || trip.departure_date) < today
  const upcoming = trips.filter((trip) => !ended(trip))
  const recent = trips.filter(ended).reverse()

  return (
    <>
      <h1 className="page-title">{t.tripsTitle}</h1>
      {trips.length === 0 && <p className="muted">{t.noTrips}</p>}
      <TripList trips={upcoming} t={t} onOpen={onOpen} />
      {recent.length > 0 && (
        <>
          <h2 className="section-title">{t.recentTrips}</h2>
          <TripList trips={recent} t={t} onOpen={onOpen} />
        </>
      )}
    </>
  )
}

function TripList({ trips, t, onOpen }) {
  return (
    <ul className="trip-list">
      {trips.map((trip) => (
        <li key={trip.id}>
          <button type="button" className="trip-card" onClick={() => onOpen(trip.id)}>
            <span className="trip-dates">{formatRange(trip.departure_date, trip.return_date)}</span>
            <span className="trip-name">{trip.destination}</span>
            <span className="muted">{trip.hotel || t.noHotelYet}</span>
            <span className={`pill ${trip.stays ? 'ok' : ''}`}>
              {trip.stays ? t.staysCount.replace('{n}', trip.stays) : t.notStarted}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export default Trips
