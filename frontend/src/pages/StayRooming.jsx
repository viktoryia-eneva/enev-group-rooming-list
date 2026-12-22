import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useFeedback } from '../feedbackContext'
import { CAPACITY, ROOM_TYPES, errorText, roomNames } from '../format'
import { colorFor, groupByBooking, groupLabel, loadSplit, moveGroup, splitTarget, swapPeople, toggleSplit } from '../rooming'
import { translations } from '../translations'
import { SleepingCat } from '../SleepingCat'
import { GuideLinkCard } from './GuideLink'
import { ListsCard } from './Lists'

const HotelView = lazy(() => import('../hotel3d/HotelView'))

/* Fetch three.js and the models before the 3D view is opened, so it opens at once */
let preloaded = false
function preloadHotel() {
  if (preloaded) return
  preloaded = true
  import('../hotel3d/HotelView')
  import('../hotel3d/HotelScene.js').then((m) => m.preloadModels()).catch(() => { preloaded = false })
}

/* The rooming of one hotel stay, kept as simple as it can be:
   1. how many rooms the hotel gave (the rooms follow it by themselves),
   2. one button that places everyone it can,
   3. fixing by hand: tap a person, then a room (or a person to swap with).
   Room numbers, room types and notes open from a room's details. */
function StayRooming({ stayId, tripId, version, language, onStayChanged, onStayDeleted }) {
  const t = translations[language]
  const { notify, confirm } = useFeedback()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [noteFor, setNoteFor] = useState(null)
  const [roomFor, setRoomFor] = useState(null)
  const [view, setView] = useState(() => localStorage.getItem('rooming-view') ?? 'list')
  // Once opened, the 3D hotel stays alive (hidden, drawing nothing) so switching back is instant
  const [hotelOpened, setHotelOpened] = useState(view === 'hotel')
  const chooseView = (next) => {
    setView(next)
    if (next === 'hotel') setHotelOpened(true)
    localStorage.setItem('rooming-view', next)
  }

  const [tick, setTick] = useState(0)
  const reload = () => setTick((n) => n + 1)

  // On a computer, fetch the 3D hotel quietly a little after the page opens
  useEffect(() => {
    if (innerWidth < 760) return undefined
    const timer = setTimeout(preloadHotel, 3000)
    return () => clearTimeout(timer)
  }, [])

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
      if (success) notify(typeof success === 'function' ? success(result) : success)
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
  const openRoom = rooms.find((r) => r.id === roomFor) ?? null

  function assignAll() {
    return run(
      () => api(`/stays/${stayId}/auto-assign`, { method: 'POST', body: { apply: true } }),
      (result) => {
        const placed = result.rooms.reduce((n, r) => n + r.people.length, 0)
        return placed === 0 ? t.assignNothing : t.assignDone.replace('{n}', placed).replace('{m}', result.waiting.length)
      },
    )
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

      <section className="card step" aria-labelledby="step1">
        <h2 id="step1"><span className="step-no">1</span>{t.step1}</h2>
        <QuotaSteppers
          quota={quota}
          rooms={rooms}
          t={t}
          onChange={(next) => run(() => api(`/stays/${stayId}/quota?rooms=follow`, { method: 'PUT', body: next }))}
        />
      </section>

      <section className="card step" aria-labelledby="step2">
        <h2 id="step2"><span className="step-no">2</span>{t.step2}</h2>
        <p className="muted small">{t.autoAssignHint}</p>
        <button type="button" className="btn primary big" onClick={assignAll} disabled={ROOM_TYPES.every((type) => quota[type] === 0)}>{t.autoAssignOne}</button>
      </section>

      <section className="card step" aria-labelledby="step3">
        <div className="card-head">
          <h2 id="step3"><span className="step-no">3</span>{t.step3}</h2>
          <div className="view-switch" role="group" aria-label={t.view}>
            {['list', 'hotel'].map((v) => (
              <button key={v} type="button" className="btn" aria-pressed={view === v} onClick={() => chooseView(v)}
                onPointerEnter={v === 'hotel' ? preloadHotel : undefined} onFocus={v === 'hotel' ? preloadHotel : undefined}
                onTouchStart={v === 'hotel' ? preloadHotel : undefined}>
                {v === 'list' ? t.viewList : t.viewHotel}
              </button>
            ))}
          </div>
        </div>
        <Problems data={data} names={names} t={t} />
        {view === 'list' && (
          <RoomsBoard data={data} names={names} t={t} run={run} onRoom={setRoomFor} onNote={setNoteFor} />
        )}
      </section>

      {hotelOpened && (
        <div hidden={view !== 'hotel'}>
          <Suspense fallback={<p className="muted">{t.hotelBuilding}</p>}>
            <HotelView data={data} names={names} t={t} run={run} active={view === 'hotel'} />
          </Suspense>
        </div>
      )}

      <ListsCard stayId={stayId} t={t} waiting={data.unassigned.length} />
      <GuideLinkCard stayId={stayId} t={t} />

      {openRoom && (
        <RoomDialog
          room={openRoom}
          name={names[openRoom.id]}
          quota={quota}
          rooms={rooms}
          t={t}
          run={run}
          onNote={(person) => { setRoomFor(null); setNoteFor(person) }}
          onClose={() => setRoomFor(null)}
        />
      )}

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

/* − 3 + for each room type; every tap is saved at once and the rooms follow. */
function QuotaSteppers({ quota, rooms, t, onChange }) {
  return (
    <ul className="steppers">
      {ROOM_TYPES.map((type) => {
        const busy = rooms.filter((r) => r.room_type === type && r.guests.length > 0).length
        const set = (n) => onChange({ ...quota, [type]: Math.max(0, Math.min(200, n)) })
        return (
          <li key={type}>
            <b>{type}</b>
            <small className="muted">{t[`type_${type}`]}</small>
            <div className="stepper">
              <button type="button" className="icon-btn" aria-label={t.fewer.replace('{type}', type)}
                onClick={() => set(quota[type] - 1)} aria-disabled={quota[type] <= busy}>−</button>
              <output aria-live="polite">{quota[type]}</output>
              <button type="button" className="icon-btn" aria-label={t.more.replace('{type}', type)}
                onClick={() => set(quota[type] + 1)}>+</button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/* Only what really needs a look; the waiting count lives above the people. */
function Problems({ data, names, t }) {
  const items = []
  for (const g of data.left_trip) items.push(t.warnLeftTrip.replace('{name}', g.name ?? `#${g.passenger_id}`))
  for (const r of data.rooms.filter((room) => room.room_type !== 'SGL')) {
    for (const g of r.guests.filter((guest) => guest.single_supplement)) {
      items.push(t.warnSupplement.replace('{name}', g.name).replace('{room}', names[r.id]))
    }
  }
  if (items.length === 0) return null
  return <ul className="alerts">{items.map((text, i) => <li key={i} className="alert red">{text}</li>)}</ul>
}

/* The people without a room on top, the rooms below. Tap a person (a whole
   booking moves together), then a room; tap someone in another room to swap. */
function RoomsBoard({ data, names, t, run, onRoom, onNote }) {
  const [picked, setPicked] = useState(null)
  const [split, setSplit] = useState(loadSplit)
  const { rooms, unassigned } = data
  const ordered = ROOM_TYPES.flatMap((type) => rooms.filter((r) => r.room_type === type))
  const waiting = groupByBooking(unassigned, null, split)
  const splitting = splitTarget(picked, split)
  const ctx = { run, t, rooms }

  if (rooms.length === 0) return <p className="notice">{t.setQuotaFirst}</p>

  const pick = (group) => setPicked((p) => (p?.key === group.key ? null : group))
  const fits = (room) => picked && room.id !== picked.from && room.capacity - room.guests.length > 0

  async function toRoom(roomId) {
    const group = picked
    setPicked(null)
    await moveGroup(ctx, group, roomId)
  }

  async function onChip(group) {
    if (!picked || picked.key === group.key) return pick(group)
    // Someone else in another room: one-to-one they swap, otherwise the
    // picked people go into that room if it has space
    if (group.from !== null && picked.from !== null && group.from !== picked.from
      && group.people.length === 1 && picked.people.length === 1) {
      const a = picked.people[0]
      setPicked(null)
      return swapPeople(ctx, a, group.people[0])
    }
    if (group.from !== null) {
      const room = rooms.find((r) => r.id === group.from)
      if (fits(room)) return toRoom(room.id)
    }
    return pick(group)
  }

  const chip = (group) => (
    <PersonChip key={group.key} group={group} t={t} picked={picked?.key === group.key} onClick={() => onChip(group)} />
  )

  return (
    <div className={`board ${picked ? 'picking' : ''}`}>
      <p className={`status ${unassigned.length ? 'wait' : 'ok'}`} role="status">
        {unassigned.length ? t.waitingN.replace('{n}', unassigned.length) : <><SleepingCat />{t.allHome}</>}
      </p>
      <p className="muted small">{t.pickHint}</p>

      {waiting.length > 0 && <div className="waiting chips">{waiting.map(chip)}</div>}

      <ul className="rooms">
        {ordered.map((room) => {
          const free = room.capacity - room.guests.length
          const state = room.guests.length === 0 ? 'empty' : free > 0 ? 'partial' : 'full'
          return (
            <li key={room.id} className={`room-row ${state} ${fits(room) ? 'target' : ''}`}>
              {fits(room) && (
                <button type="button" className="room-target" onClick={() => toRoom(room.id)}
                  aria-label={t.putInto.replace('{room}', names[room.id])} />
              )}
              <button type="button" className="room-name" onClick={() => onRoom(room.id)}
                aria-label={`${names[room.id]} – ${t.roomDetails}`}>
                {names[room.id]}
              </button>
              <div className="chips">{groupByBooking(room.guests, room.id, split).map(chip)}</div>
              {free > 0 && <span className="free muted">{t.freeBeds.replace('{n}', free)}</span>}
            </li>
          )
        })}
      </ul>

      {/* Stuck to the bottom of the screen, so nothing above moves while choosing */}
      {picked && (
        <div className="pick-bar" role="status">
          <p>{t.pickedHint.replace('{name}', groupLabel(picked))}</p>
          <div className="pick-actions">
            {picked.from !== null && (
              <button type="button" className="btn" onClick={() => toRoom(null)}>{t.takeOutHere}</button>
            )}
            {splitting && (
              <button type="button" className="btn ghost" onClick={() => { setSplit((s) => toggleSplit(s, splitting.bookingId)); setPicked(null) }}>
                {splitting.join ? t.joinBooking : t.splitBooking}
              </button>
            )}
            {picked.people.filter((p) => p.kind === 'passenger' && !p.left_trip).map((p) => (
              <button key={p.passenger_id} type="button" className="link-btn" onClick={() => { setPicked(null); onNote(p) }}>
                {t.noteFor.replace('{name}', p.name.split(' ')[0])}
              </button>
            ))}
            <button type="button" className="btn ghost" onClick={() => setPicked(null)}>{t.cancel}</button>
          </div>
        </div>
      )}
    </div>
  )
}

function PersonChip({ group, t, picked, onClick }) {
  const first = group.people[0]
  const checkedIn = group.people.filter((p) => p.checked_in_at).length
  return (
    <button type="button" className={`chip ${picked ? 'picked' : ''}`} aria-pressed={picked} onClick={onClick}>
      <span className="dot" style={{ background: colorFor(first) }} />
      <span className="chip-text">
      {groupLabel(group)}
      {first.kind === 'staff' && <span className="role-tag">{t[`role_${first.role}`]}</span>}
      {group.people.some((p) => p.single_supplement) && <span className="badge">{t.supplementBadge}</span>}
      {group.people.some((p) => p.left_trip) && <span className="badge red">{t.leftTripBadge}</span>}
      {checkedIn > 0 && (
        <span className="checked-mark" title={t.checkedIn}>✓{checkedIn < group.people.length && ` ${checkedIn}/${group.people.length}`}</span>
      )}
      {group.people.some((p) => p.note) && <span className="note-mark" title={group.people.map((p) => p.note).filter(Boolean).join(' · ')}>✎</span>}
      </span>
    </button>
  )
}

/* Everything rarely needed: number, type, notes, taking people out, deleting. */
function RoomDialog({ room, name, quota, rooms, t, run, onNote, onClose }) {
  const modal = useModal()
  const { confirm } = useFeedback()
  const [number, setNumber] = useState(room.number || '')
  const fits = (type) => room.guests.length <= CAPACITY[type]
    && (type === room.room_type || rooms.filter((r) => r.room_type === type).length < quota[type])

  function saveRoom(changes) {
    return run(() => api(`/rooms/${room.id}`, {
      method: 'PUT', body: { room_type: room.room_type, number: room.number, label: room.label, ...changes },
    }), t.saved)
  }

  return (
    <dialog ref={modal} onCancel={closeOnCancel(onClose)} className="app-dialog" aria-labelledby="room-title">
      <h1 id="room-title">{name}</h1>
      <div className="inline-form">
        <label>
          <span>{t.roomNumber}</span>
          <input value={number} maxLength={20} placeholder={t.roomNumberShort}
            onChange={(e) => setNumber(e.target.value)}
            onBlur={() => { if (number !== (room.number || '')) saveRoom({ number }) }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        </label>
        <label>
          <span>{t.roomType}</span>
          <select value={room.room_type} onChange={(e) => saveRoom({ room_type: e.target.value })}>
            {ROOM_TYPES.map((type) => <option key={type} value={type} disabled={!fits(type)}>{type}</option>)}
          </select>
        </label>
      </div>

      {room.guests.length === 0
        ? <p className="muted">{t.emptyRoom}</p>
        : (
          <ul className="guests">
            {room.guests.map((g) => (
              <li key={g.guest_id}>
                <div className="person">
                  <span className="person-name">
                    {g.name ?? `#${g.passenger_id}`}
                    {g.kind === 'staff' && <span className="role-tag">{t[`role_${g.role}`]}</span>}
                    {g.single_supplement && <span className="badge">{t.supplementBadge}</span>}
                    {g.left_trip && <span className="badge red">{t.leftTripBadge}</span>}
                  </span>
                  {g.latin_name && <span className="latin">{g.latin_name}</span>}
                  {g.note && <span className="note">„{g.note}“</span>}
                </div>
                <div className="guest-actions">
                  {g.kind === 'passenger' && !g.left_trip && (
                    <button type="button" className="link-btn" onClick={() => onNote(g)}>
                      {g.note || g.single_supplement ? t.editNote : t.addNote}
                    </button>
                  )}
                  <button type="button" className="btn ghost"
                    onClick={() => run(() => api(`/room-guests/${g.guest_id}`, { method: 'DELETE' }), t.takenOut)}>
                    {t.takeOut}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

      <div className="dialog-actions">
        <button type="button" className="btn primary" onClick={onClose} autoFocus>{t.close}</button>
        <button
          type="button"
          className="btn ghost danger-text"
          onClick={async () => {
            const ok = room.guests.length === 0 || await confirm({
              title: t.deleteRoomTitle.replace('{room}', name),
              message: t.deleteRoomMessage,
              confirmLabel: t.delete,
              danger: true,
            })
            if (ok && await run(() => api(`/rooms/${room.id}`, { method: 'DELETE' }), t.roomDeleted)) onClose()
          }}
        >{t.deleteRoom}</button>
      </div>
    </dialog>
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

export default StayRooming
