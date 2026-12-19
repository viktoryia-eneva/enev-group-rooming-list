import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useFeedback } from '../feedbackContext'
import { CAPACITY, ROOM_TYPES, errorText, roomNames } from '../format'
import { translations } from '../translations'
import { ListsCard } from './Lists'

const HotelView = lazy(() => import('../hotel3d/HotelView'))

/* The rooming of one hotel stay, as a plain list: quota, rooms by type,
   who is still without a room, and what needs a look. */
function StayRooming({ stayId, tripId, version, language, onStayChanged, onStayDeleted }) {
  const t = translations[language]
  const { notify, confirm } = useFeedback()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [noteFor, setNoteFor] = useState(null)
  const [suggestion, setSuggestion] = useState(null)
  const [view, setView] = useState(() => localStorage.getItem('rooming-view') ?? 'list')
  const chooseView = (next) => { setView(next); localStorage.setItem('rooming-view', next) }

  const [tick, setTick] = useState(0)
  const reload = () => setTick((n) => n + 1)

  useEffect(() => {
    let cancelled = false
    api(`/stays/${stayId}`)
      .then((result) => { if (!cancelled) { setData(result); setError('') } })
      .catch((err) => { if (!cancelled) setError(errorText(err, t)) })
    return () => { cancelled = true }
  }, [stayId, t, tick, version])

  /* Every change: call the server, reload, say what happened. */
  async function run(action, success) {
    try {
      const result = await action()
      if (success) notify(success)
      reload()
      return result ?? true
    } catch (err) {
      notify(errorText(err, t), 'error')
      reload()
      return null
    }
  }

  if (error) return <p className="notice error" role="alert">{error}</p>
  if (!data) return <p className="muted">{t.loading}</p>

  const { stay, quota, rooms } = data
  const names = roomNames(rooms)
  const withSpace = (except) => rooms.filter((r) => r.id !== except && r.guests.length < r.capacity)

  async function suggest() {
    const result = await run(() => api(`/stays/${stayId}/auto-assign`, { method: 'POST', body: { apply: false } }))
    if (result) setSuggestion(result)
  }

  return (
    <>
      <StayDetails
        stay={stay}
        t={t}
        onSave={(body) => run(() => api(`/stays/${stayId}`, { method: 'PUT', body }), t.saved).then(onStayChanged)}
        onDelete={async () => {
          const ok = await confirm({
            title: t.deleteHotelTitle.replace('{hotel}', stay.hotel),
            message: t.deleteHotelMessage,
            confirmLabel: t.delete,
            danger: true,
          })
          if (ok && await run(() => api(`/stays/${stayId}`, { method: 'DELETE' }), t.hotelDeleted)) onStayDeleted()
        }}
      />

      <Quota
        quota={quota}
        rooms={rooms}
        t={t}
        onSave={(body) => run(() => api(`/stays/${stayId}/quota`, { method: 'PUT', body }), t.saved)}
      />

      <Warnings data={data} names={names} t={t} />

      <div className="view-switch" role="group" aria-label={t.view}>
        {['list', 'hotel'].map((v) => (
          <button key={v} type="button" className="btn" aria-pressed={view === v} onClick={() => chooseView(v)}>
            {v === 'list' ? t.viewList : t.viewHotel}
          </button>
        ))}
        {view === 'hotel' && <button type="button" className="btn primary" onClick={suggest}>{t.autoAssign}</button>}
      </div>

      {view === 'hotel' && (
        <Suspense fallback={<p className="muted">{t.hotelBuilding}</p>}>
          <HotelView data={data} names={names} t={t} run={run} />
        </Suspense>
      )}

      {view === 'list' && <section className="card">
        <div className="card-head">
          <h2>{t.rooms}</h2>
          <button type="button" className="btn primary" onClick={suggest}>{t.autoAssign}</button>
        </div>
        <p className="muted small">{t.autoAssignHint}</p>

        {ROOM_TYPES.filter((type) => quota[type] > 0 || rooms.some((r) => r.room_type === type)).map((type) => {
          const ofType = rooms.filter((r) => r.room_type === type)
          return (
            <div key={type} className="room-group">
              <div className="room-group-head">
                <h3>{type} <span className="muted">· {t.ofQuota.replace('{n}', ofType.length).replace('{q}', quota[type])}</span></h3>
                <button
                  type="button"
                  className="btn"
                  disabled={ofType.length >= quota[type]}
                  onClick={() => run(() => api(`/stays/${stayId}/rooms`, { method: 'POST', body: { room_type: type } }), t.roomAdded)}
                >+ {t.addRoom}</button>
              </div>
              {ofType.length === 0 && <p className="muted small">{t.noRoomsOfType}</p>}
              <ul className="room-list">
                {ofType.map((room) => (
                  <Room
                    key={room.id}
                    room={room}
                    name={names[room.id]}
                    quota={quota}
                    rooms={rooms}
                    targets={withSpace(room.id)}
                    names={names}
                    unassigned={data.unassigned}
                    t={t}
                    run={run}
                    confirm={confirm}
                    onNote={setNoteFor}
                  />
                ))}
              </ul>
            </div>
          )
        })}
        {rooms.length === 0 && ROOM_TYPES.every((type) => quota[type] === 0) && (
          <p className="notice">{t.setQuotaFirst}</p>
        )}
      </section>}

      {view === 'list' && <Unassigned
        people={data.unassigned}
        targets={withSpace(null)}
        names={names}
        t={t}
        onPlace={(person, roomId) => run(() => api(`/rooms/${roomId}/guests`, {
          method: 'POST',
          body: person.kind === 'staff' ? { staff_id: person.staff_id } : { passenger_id: person.passenger_id },
        }), t.placed.replace('{name}', person.name))}
        onNote={setNoteFor}
      />}

      <ListsCard stayId={stayId} t={t} waiting={data.unassigned.length} />

      {noteFor && (
        <NoteDialog
          person={noteFor}
          t={t}
          onClose={() => setNoteFor(null)}
          onSave={async (body) => {
            const ok = await run(() => api(`/trips/${tripId}/notes/${noteFor.passenger_id}`, { method: 'PUT', body }), t.saved)
            if (ok) setNoteFor(null)
          }}
        />
      )}

      {suggestion && (
        <SuggestionDialog
          suggestion={suggestion}
          names={names}
          t={t}
          onClose={() => setSuggestion(null)}
          onApply={async () => {
            const ok = await run(() => api(`/stays/${stayId}/auto-assign`, { method: 'POST', body: { apply: true } }), t.assignSaved)
            if (ok) setSuggestion(null)
          }}
        />
      )}
    </>
  )
}

function StayDetails({ stay, t, onSave, onDelete }) {
  const [form, setForm] = useState({ hotel: stay.hotel, check_in: stay.check_in || '', check_out: stay.check_out || '' })
  const changed = form.hotel !== stay.hotel || form.check_in !== (stay.check_in || '') || form.check_out !== (stay.check_out || '')

  return (
    <section className="card">
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSave({ hotel: form.hotel, check_in: form.check_in || null, check_out: form.check_out || null })
        }}
      >
        <label className="grow">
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
        <button type="submit" className="btn primary" disabled={!changed}>{t.save}</button>
        <button type="button" className="btn ghost danger-text" onClick={onDelete}>{t.deleteHotel}</button>
      </form>
    </section>
  )
}

function Quota({ quota, rooms, t, onSave }) {
  const [form, setForm] = useState(quota)
  const changed = ROOM_TYPES.some((type) => Number(form[type]) !== quota[type])

  return (
    <section className="card">
      <h2>{t.quota}</h2>
      <p className="muted small">{t.quotaHint}</p>
      <form
        className="quota-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSave(Object.fromEntries(ROOM_TYPES.map((type) => [type, Number(form[type]) || 0])))
        }}
      >
        {ROOM_TYPES.map((type) => {
          const used = rooms.filter((r) => r.room_type === type).length
          return (
            <label key={type}>
              <b>{type}</b>
              <input
                type="number"
                min={used}
                max={200}
                value={form[type]}
                aria-describedby={`quota-${type}-hint`}
                onChange={(e) => setForm({ ...form, [type]: e.target.value })}
              />
              <small id={`quota-${type}-hint`} className="muted">{t[`type_${type}`]}</small>
            </label>
          )
        })}
        <button type="submit" className="btn primary" disabled={!changed}>{t.saveQuota}</button>
      </form>
    </section>
  )
}

function Warnings({ data, names, t }) {
  const items = []
  const passengersWaiting = data.unassigned.filter((p) => p.kind === 'passenger')
  const staffWaiting = data.unassigned.filter((p) => p.kind === 'staff')
  const partial = data.rooms.filter((r) => r.guests.length > 0 && r.guests.length < r.capacity)
  const empty = data.rooms.filter((r) => r.guests.length === 0)
  const supplementShared = data.rooms
    .filter((r) => r.room_type !== 'SGL')
    .flatMap((r) => r.guests.filter((g) => g.single_supplement).map((g) => ({ g, r })))

  for (const g of data.left_trip) items.push(['red', t.warnLeftTrip.replace('{name}', g.name ?? `#${g.passenger_id}`)])
  for (const { g, r } of supplementShared) items.push(['red', t.warnSupplement.replace('{name}', g.name).replace('{room}', names[r.id])])
  if (passengersWaiting.length) items.push(['amber', t.warnUnassigned.replace('{n}', passengersWaiting.length)])
  if (staffWaiting.length) items.push(['amber', t.warnStaff.replace('{names}', staffWaiting.map((s) => s.name).join(', '))])
  if (partial.length) items.push(['amber', t.warnPartial.replace('{rooms}', partial.map((r) => names[r.id]).join(', '))])
  if (empty.length) items.push(['amber', t.warnEmpty.replace('{rooms}', empty.map((r) => names[r.id]).join(', '))])

  return (
    <section className="card" aria-labelledby="warnings-title">
      <h2 id="warnings-title">{t.toCheck}</h2>
      {items.length === 0
        ? <p className="alert ok">{t.allHome}</p>
        : <ul className="alerts">{items.map(([kind, text], i) => <li key={i} className={`alert ${kind}`}>{text}</li>)}</ul>}
    </section>
  )
}

function Room({ room, name, quota, rooms, targets, names, unassigned, t, run, confirm, onNote }) {
  const [number, setNumber] = useState(room.number || '')
  const free = room.capacity - room.guests.length
  // People in other rooms this person can change places with
  const others = rooms
    .filter((r) => r.id !== room.id)
    .flatMap((r) => r.guests.map((guest) => ({ guest, roomId: r.id })))
  const fits = (type) => room.guests.length <= CAPACITY[type]
    && (type === room.room_type || rooms.filter((r) => r.room_type === type).length < quota[type])

  function saveRoom(changes) {
    return run(() => api(`/rooms/${room.id}`, {
      method: 'PUT', body: { room_type: room.room_type, number: room.number, label: room.label, ...changes },
    }), t.saved)
  }

  return (
    <li className={`room ${free === room.capacity ? 'empty' : free > 0 ? 'partial' : 'full'}`}>
      <div className="room-head">
        <strong>{name}</strong>
        <label className="compact">
          <span className="visually-hidden">{t.roomNumber}</span>
          <input
            className="room-number"
            placeholder={t.roomNumberShort}
            value={number}
            maxLength={20}
            onChange={(e) => setNumber(e.target.value)}
            onBlur={() => { if (number !== (room.number || '')) saveRoom({ number }) }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
          />
        </label>
        <label className="compact">
          <span className="visually-hidden">{t.roomType}</span>
          <select value={room.room_type} onChange={(e) => saveRoom({ room_type: e.target.value })}>
            {ROOM_TYPES.map((type) => <option key={type} value={type} disabled={!fits(type)}>{type}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label={`${t.deleteRoom}: ${name}`}
          onClick={async () => {
            const ok = room.guests.length === 0 || await confirm({
              title: t.deleteRoomTitle.replace('{room}', name),
              message: t.deleteRoomMessage,
              confirmLabel: t.delete,
              danger: true,
            })
            if (ok) run(() => api(`/rooms/${room.id}`, { method: 'DELETE' }), t.roomDeleted)
          }}
        >×</button>
      </div>

      <ul className="guests">
        {room.guests.map((g) => (
          <li key={g.guest_id} className={g.left_trip ? 'left' : ''}>
            <Person person={g} t={t} onNote={onNote} />
            <div className="guest-actions">
              {(targets.length > 0 || others.length > 0) && (
                <select
                  aria-label={`${t.moveTo}: ${g.name}`}
                  value=""
                  onChange={(e) => {
                    const [kind, id] = e.target.value.split(':')
                    if (kind === 'room') {
                      run(() => api(`/room-guests/${g.guest_id}`, {
                        method: 'PUT', body: { room_id: Number(id) },
                      }), t.moved.replace('{name}', g.name))
                    } else {
                      run(() => api(`/room-guests/${g.guest_id}/swap`, {
                        method: 'POST', body: { other_guest_id: Number(id) },
                      }), t.swapped)
                    }
                  }}
                >
                  <option value="">{t.moveTo}…</option>
                  {targets.length > 0 && (
                    <optgroup label={t.moveTo}>
                      {targets.map((r) => <option key={r.id} value={`room:${r.id}`}>{names[r.id]} · {t.freeBeds.replace('{n}', r.capacity - r.guests.length)}</option>)}
                    </optgroup>
                  )}
                  {others.length > 0 && (
                    <optgroup label={t.swapWith}>
                      {others.map(({ guest, roomId }) => (
                        <option key={guest.guest_id} value={`swap:${guest.guest_id}`}>
                          {guest.name ?? `#${guest.passenger_id}`} ({names[roomId]})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label={`${t.takeOut}: ${g.name ?? ''}`}
                title={t.takeOut}
                onClick={() => run(() => api(`/room-guests/${g.guest_id}`, { method: 'DELETE' }), t.takenOut)}
              >↩</button>
            </div>
          </li>
        ))}
        {free > 0 && (
          <li className="free-bed">
            <span className="muted">{t.freeBeds.replace('{n}', free)}</span>
            {unassigned.length > 0 && (
              <select
                aria-label={`${t.putIn} ${name}`}
                value=""
                onChange={(e) => {
                  const person = unassigned[Number(e.target.value)]
                  run(() => api(`/rooms/${room.id}/guests`, {
                    method: 'POST',
                    body: person.kind === 'staff' ? { staff_id: person.staff_id } : { passenger_id: person.passenger_id },
                  }), t.placed.replace('{name}', person.name))
                }}
              >
                <option value="">{t.putIn}…</option>
                {unassigned.map((p, i) => (
                  <option key={`${p.kind}-${p.passenger_id ?? p.staff_id}`} value={i}>
                    {p.name}{p.kind === 'staff' ? ` (${t[`role_${p.role}`]})` : ''}
                  </option>
                ))}
              </select>
            )}
          </li>
        )}
      </ul>
    </li>
  )
}

function Person({ person, t, onNote }) {
  return (
    <div className="person">
      <span className="person-name">
        {person.name ?? `#${person.passenger_id}`}
        {person.kind === 'staff' && <span className="role-tag">{t[`role_${person.role}`]}</span>}
        {person.single_supplement && <span className="badge">{t.supplementBadge}</span>}
        {person.left_trip && <span className="badge red">{t.leftTripBadge}</span>}
      </span>
      {person.latin_name && <span className="latin">{person.latin_name}</span>}
      {person.note && <span className="note">„{person.note}“</span>}
      {person.kind === 'passenger' && !person.left_trip && (
        <button type="button" className="link-btn" onClick={() => onNote(person)}>
          {person.note || person.single_supplement ? t.editNote : t.addNote}
        </button>
      )}
    </div>
  )
}

function Unassigned({ people, targets, names, t, onPlace, onNote }) {
  if (people.length === 0) return null
  // People of one booking stay together in the list
  const groups = []
  for (const person of people) {
    const key = person.kind === 'staff' ? 'staff' : `b${person.booking_id}`
    const group = groups.find((g) => g.key === key)
    if (group) group.people.push(person)
    else groups.push({ key, people: [person] })
  }

  return (
    <section className="card" aria-labelledby="unassigned-title">
      <h2 id="unassigned-title">{t.withoutRoom} <span className="muted">· {people.length}</span></h2>
      {targets.length === 0 && <p className="notice">{t.noFreeBeds}</p>}
      <ul className="booking-groups">
        {groups.map((group) => (
          <li key={group.key}>
            <ul className="guests">
              {group.people.map((p) => (
                <li key={`${p.kind}-${p.passenger_id ?? p.staff_id}`}>
                  <Person person={p} t={t} onNote={onNote} />
                  {targets.length > 0 && (
                    <select
                      aria-label={`${t.putIn}: ${p.name}`}
                      value=""
                      onChange={(e) => onPlace(p, Number(e.target.value))}
                    >
                      <option value="">{t.putIn}…</option>
                      {targets.map((r) => <option key={r.id} value={r.id}>{names[r.id]} · {t.freeBeds.replace('{n}', r.capacity - r.guests.length)}</option>)}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* A modal <dialog>: shown with showModal(), named by its heading, closed with Esc. */
function useModal() {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return ref
}

function closeOnCancel(onClose) {
  return (event) => { event.preventDefault(); onClose() }
}

function NoteDialog({ person, t, onClose, onSave }) {
  const modal = useModal()
  const [note, setNote] = useState(person.note || '')
  const [supplement, setSupplement] = useState(!!person.single_supplement)

  return (
    <dialog ref={modal} onCancel={closeOnCancel(onClose)} className="app-dialog" aria-labelledby="note-title">
      <form onSubmit={(event) => { event.preventDefault(); onSave({ note: note || null, single_supplement: supplement }) }}>
        <h1 id="note-title">{person.name}</h1>
        <label className="check">
          <input type="checkbox" checked={supplement} onChange={(e) => setSupplement(e.target.checked)} />
          {t.supplementLabel}
        </label>
        <label htmlFor="note-text">{t.noteForHotel}</label>
        <textarea id="note-text" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        <p className="muted small">{t.noteHint}</p>
        <div className="dialog-actions">
          <button type="submit" className="btn primary">{t.save}</button>
          <button type="button" className="btn" onClick={onClose}>{t.cancel}</button>
        </div>
      </form>
    </dialog>
  )
}

function SuggestionDialog({ suggestion, names, t, onClose, onApply }) {
  const modal = useModal()
  const reason = { alone: t.reasonAlone, no_room: t.reasonNoRoom, no_single_room: t.reasonNoSingle }
  const empty = suggestion.rooms.length === 0

  return (
    <dialog ref={modal} onCancel={closeOnCancel(onClose)} className="app-dialog wide" aria-labelledby="suggest-title">
      <h1 id="suggest-title">{t.suggestionTitle}</h1>
      {empty
        ? <p>{t.suggestionEmpty}</p>
        : (
          <ul className="suggestion-list">
            {suggestion.rooms.map((room, i) => (
              <li key={i}>
                <strong>{room.room_id ? names[room.room_id] : `${room.room_type} · ${t.newRoom}`}</strong>
                <span>{room.people.map((p) => p.name + (p.role ? ` (${t[`role_${p.role}`]})` : '')).join(', ')}</span>
              </li>
            ))}
          </ul>
        )}
      {suggestion.waiting.length > 0 && (
        <>
          <h2>{t.stillWaiting}</h2>
          <ul className="suggestion-list">
            {suggestion.waiting.map((w, i) => (
              <li key={i}><strong>{w.name}</strong><span className="muted">{reason[w.reason]}</span></li>
            ))}
          </ul>
        </>
      )}
      <div className="dialog-actions">
        {!empty && <button type="button" className="btn primary" onClick={onApply}>{t.saveSuggestion}</button>}
        <button type="button" className="btn" onClick={onClose} autoFocus={empty}>{empty ? t.close : t.cancel}</button>
      </div>
    </dialog>
  )
}

export default StayRooming
