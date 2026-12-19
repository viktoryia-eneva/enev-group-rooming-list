import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { ROOM_TYPES, formatRange, roomNames } from '../format'

/* The 3D hotel of one stay: the same rooming as the list, shown as a building.
   People are moved by dragging (mouse or finger) a chip from the lobby or from
   a room onto another room; a booking moves together. Tapping a chip and then
   a room does the same without dragging. Every move goes through the same API
   as the list. */
export default function HotelView({ data, names, t, run }) {
  const stageRef = useRef(null)
  const sceneRef = useRef(null)
  const latest = useRef({})
  const [status, setStatus] = useState('loading')       // loading | ready | failed
  const [roomId, setRoomId] = useState(null)              // the room shown in the panel
  const [picked, setPicked] = useState(null)              // a group tapped, waiting for a room
  const [drag, setDrag] = useState(null)                  // { group, x, y, over }
  const shownOnce = useRef(false)

  const { rooms, unassigned } = data
  const justDragged = useRef(false)
  const selected = rooms.find((r) => r.id === roomId) ?? null

  /* Who moves together: the people of one booking in the same place. */
  const lobbyGroups = groupByBooking(unassigned.map((p) => ({ ...p, from: null })))

  async function moveGroup(group, toRoomId) {
    setPicked(null)
    if (toRoomId === group.from) return
    if (toRoomId === null) {
      // Back to the lobby
      await run(async () => {
        for (const p of group.people) await api(`/room-guests/${p.guest_id}`, { method: 'DELETE' })
      }, t.takenOut)
      return
    }
    const room = rooms.find((r) => r.id === toRoomId)
    const free = room.capacity - room.guests.length
    const people = group.people.length > free && free > 0 ? group.people.slice(0, free) : group.people
    const label = people.map((p) => p.name).join(', ')
    await run(async () => {
      for (const p of people) {
        if (p.guest_id) {
          await api(`/room-guests/${p.guest_id}`, { method: 'PUT', body: { room_id: toRoomId } })
        } else {
          await api(`/rooms/${toRoomId}/guests`, {
            method: 'POST',
            body: p.kind === 'staff' ? { staff_id: p.staff_id } : { passenger_id: p.passenger_id },
          })
        }
      }
    }, t.placed.replace('{name}', label))
    setRoomId(toRoomId)
  }

  // The scene lives outside React: made once, fed the rooming after each change
  useEffect(() => {
    const scene = new HotelSceneLoader(stageRef.current, latest)
    sceneRef.current = scene
    let cancelled = false
    scene.ready
      .then(() => { if (!cancelled) setStatus('ready') })
      .catch(() => { if (!cancelled) setStatus('failed') })
    return () => {
      cancelled = true
      scene.dispose()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => {
    latest.current = {
      t,
      names,
      waiting: unassigned.length,
      roomsCount: rooms.length,
      onPick: (id) => {
        const { picked: group, moveGroup: move } = latest.current
        if (group && id !== null) move(group, id)
        else setRoomId(id)
      },
      picked,
      moveGroup,
    }
  })

  // Only when the rooming changes (not on every drag move)
  useEffect(() => {
    if (status !== 'ready') return
    const displayNames = roomNames(data.rooms)
    const ordered = ROOM_TYPES.flatMap((type) => data.rooms.filter((r) => r.room_type === type))
    sceneRef.current.show(ordered.map((r) => ({ ...r, displayName: displayNames[r.id] })), {
      hotelName: data.stay.hotel,
      subtitle: formatRange(data.stay.check_in, data.stay.check_out),
      animate: !shownOnce.current,
    })
    shownOnce.current = true
  }, [status, data, t])

  /* Dragging: a chip follows the finger; the room under it lifts. */
  function startDrag(event, group) {
    if (event.button !== 0) return
    const chip = event.currentTarget
    const start = { x: event.clientX, y: event.clientY }
    let moving = false
    chip.setPointerCapture(event.pointerId)

    const onMove = (e) => {
      if (!moving && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return
      moving = true
      const over = sceneRef.current?.dragOver(e.clientX, e.clientY) ?? null
      const toLobby = !!document.elementFromPoint(e.clientX, e.clientY)?.closest('.hotel-lobby')
      setDrag({ group, x: e.clientX, y: e.clientY, over, toLobby })
    }
    const onUp = (e) => {
      chip.removeEventListener('pointermove', onMove)
      chip.removeEventListener('pointerup', onUp)
      chip.removeEventListener('pointercancel', onUp)
      sceneRef.current?.dragEnd()
      setDrag(null)
      justDragged.current = moving
      if (!moving || e.type === 'pointercancel') return
      const over = sceneRef.current?.roomAt(e.clientX, e.clientY)?.id ?? null
      const toLobby = !!document.elementFromPoint(e.clientX, e.clientY)?.closest('.hotel-lobby')
      if (over !== null) moveGroup(group, over)
      else if (toLobby && group.from !== null) moveGroup(group, null)
    }
    chip.addEventListener('pointermove', onMove)
    chip.addEventListener('pointerup', onUp)
    chip.addEventListener('pointercancel', onUp)
  }

  const chipProps = (group) => ({
    group,
    t,
    picked: picked?.key === group.key,
    onPointerDown: (e) => startDrag(e, group),
    onTap: () => {
      if (justDragged.current) { justDragged.current = false; return }
      setPicked((p) => (p?.key === group.key ? null : group))
    },
  })

  return (
    <div className={`hotel-view ${picked ? 'picking' : ''}`}>
      <div className="hotel-stage" ref={stageRef}>
        {status === 'loading' && <p className="hotel-loading">{t.hotelBuilding}</p>}
        {status === 'failed' && <p className="notice error hotel-loading">{t.hotelFailed}</p>}
        {picked && <p className="hotel-hint">{t.hotelPickRoom.replace('{name}', picked.people.map((p) => p.name).join(', '))}</p>}
      </div>

      <aside className="hotel-panel" aria-label={t.hotelPanel}>
        <section className={`hotel-lobby ${drag?.toLobby && drag.group.from !== null ? 'drop' : ''}`} aria-labelledby="lobby-title">
          <h3 id="lobby-title">{t.lobby} <span className="muted">· {unassigned.length}</span></h3>
          {lobbyGroups.length === 0
            ? <p className="alert ok">{rooms.length ? t.everyoneHome : t.setQuotaFirst}</p>
            : <ul className="chips">{lobbyGroups.map((g) => <li key={g.key}><PersonChip {...chipProps(g)} /></li>)}</ul>}
          <p className="muted small">{t.hotelDragHint}</p>
        </section>

        {selected && (
          <section className="hotel-room" aria-labelledby="room-title">
            <div className="card-head">
              <h3 id="room-title">{names[selected.id]}</h3>
              <button type="button" className="icon-btn" aria-label={t.close} onClick={() => setRoomId(null)}>×</button>
            </div>
            {selected.guests.length === 0
              ? <p className="muted small">{t.emptyRoom}</p>
              : (
                <ul className="chips">
                  {groupByBooking(selected.guests.map((g) => ({ ...g, from: selected.id }))).map((g) => (
                    <li key={g.key}>
                      <PersonChip {...chipProps(g)} />
                      <button
                        type="button"
                        className="icon-btn"
                        title={t.takeOut}
                        aria-label={`${t.takeOut}: ${g.people.map((p) => p.name).join(', ')}`}
                        onClick={() => moveGroup(g, null)}
                      >↩</button>
                    </li>
                  ))}
                </ul>
              )}
            {selected.guests.length < selected.capacity && (
              <p className="muted small">{t.freeBeds.replace('{n}', selected.capacity - selected.guests.length)}</p>
            )}
          </section>
        )}
      </aside>

      {drag && (
        <div className="drag-ghost" style={{ translate: `${drag.x}px ${drag.y}px` }} aria-hidden="true">
          {drag.group.people.map((p) => p.name).join(', ')}
        </div>
      )}
    </div>
  )
}

function PersonChip({ group, t, picked, onPointerDown, onTap }) {
  const first = group.people[0]
  return (
    <button
      type="button"
      className={`chip ${first.kind === 'staff' ? 'staff' : ''} ${picked ? 'picked' : ''}`}
      aria-pressed={picked}
      onPointerDown={onPointerDown}
      onClick={onTap}
    >
      <span className="dot" style={{ background: first.kind === 'staff' ? 'var(--gold)' : colorFor(first.booking_id) }} />
      {group.people.map((p) => p.name ?? `#${p.passenger_id}`).join(' · ')}
      {first.kind === 'staff' && <span className="role-tag">{t[`role_${first.role}`]}</span>}
      {group.people.some((p) => p.single_supplement) && <span className="badge">{t.supplementBadge}</span>}
    </button>
  )
}

function groupByBooking(people) {
  const groups = []
  for (const person of people) {
    const key = person.kind === 'staff'
      ? `staff-${person.staff_id}`
      : `b${person.booking_id}-${person.from ?? 'lobby'}`
    const group = groups.find((g) => g.key === key)
    if (group) group.people.push(person)
    else groups.push({ key, from: person.from, people: [person] })
  }
  return groups
}

/* A calm colour per booking, the same every time. */
const BOOKING_COLORS = ['#3f7d5c', '#8a4f7d', '#b0533f', '#4f7fa8', '#c08a3e', '#7d5a9c', '#5c8f8f', '#5f8a3a', '#a86a8a', '#6a7fb0']
function colorFor(bookingId) {
  return BOOKING_COLORS[Math.abs(Number(bookingId) || 0) % BOOKING_COLORS.length]
}

/* Loads three.js and the models only when the hotel view is opened. */
class HotelSceneLoader {
  constructor(stage, latest) {
    this.disposed = false
    this.ready = import('./HotelScene.js').then(({ HotelScene }) => {
      if (this.disposed) return
      this.scene = new HotelScene(stage, {
        makePlate: (room) => plateFor(room, latest.current),
        makeLobbyPlate: () => lobbyPlate(latest.current),
        onPick: (id) => latest.current.onPick?.(id),
      })
      return this.scene.load()
    })
  }

  show(...args) { this.scene?.show(...args) }
  dragOver(x, y) { return this.scene?.dragOver(x, y) ?? null }
  dragEnd() { this.scene?.dragEnd() }
  roomAt(x, y) { return this.scene?.roomAt(x, y) ?? null }
  dispose() {
    this.disposed = true
    this.scene?.dispose()
  }
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}
const firstName = (name) => (name ?? '').split(' ')[0]

/* The plate on a room: a dot, the room's name, short names; full names on hover.
   Built with textContent only, never HTML. */
function plateFor(room, { t }) {
  const plate = el('div', 'plate')
  const g = room.guests
  const line = el('span', 'line')
  const dot = el('span', 'dot')
  line.append(dot, el('b', null, room.displayName))
  const full = el('span', 'full')
  if (!g.length) {
    plate.classList.add('empty')
    line.append(el('span', 'name', t.plateFree))
    full.append(el('span', 'who', t.emptyRoom))
  } else {
    const staff = g.find((p) => p.kind === 'staff')
    dot.style.background = staff ? 'var(--gold)' : colorFor(g[0].booking_id)
    line.append(el('span', 'name', g.map((p) => firstName(p.name)).join(' · ')))
    for (const p of g) full.append(el('span', 'who', p.kind === 'staff' ? `${p.name} · ${t[`role_${p.role}`]}` : (p.name ?? `#${p.passenger_id}`)))
    const supplement = room.room_type !== 'SGL' && g.find((p) => p.single_supplement)
    const left = g.find((p) => p.left_trip)
    if (left) {
      plate.classList.add('problem')
      full.append(el('span', 'msg', `${left.name}: ${t.leftTripBadge}`))
    } else if (supplement) {
      plate.classList.add('problem')
      full.append(el('span', 'msg', `${supplement.name}: ${t.supplementBadge}`))
    } else if (g.length < room.capacity) {
      plate.classList.add('partial')
      full.append(el('span', 'msg', t.freeBeds.replace('{n}', room.capacity - g.length)))
    } else {
      plate.classList.add('full')
    }
  }
  plate.append(line, full)
  return plate
}

function lobbyPlate({ t, waiting, roomsCount }) {
  const plate = el('div', 'plate lobby')
  const line = el('span', 'line')
  line.append(el('b', null, t.lobby), waiting ? ` · ${t.lobbyWaiting.replace('{n}', waiting)}` : (roomsCount ? ` · ${t.everyoneHome}` : ''))
  if (waiting) plate.classList.add('partial')
  plate.append(line)
  return plate
}
