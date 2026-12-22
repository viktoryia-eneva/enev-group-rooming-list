import { useEffect, useRef, useState } from 'react'
import { ROOM_TYPES, formatRange, roomNames } from '../format'
import { SleepingCat } from '../SleepingCat'
import { colorFor, groupByBooking, loadSplit, moveGroup as move, splitTarget, toggleSplit } from '../rooming'
import { seasonOf } from './season.js'

/* The 3D hotel of one stay: the same rooming as the list, shown as a building.
   People are moved by dragging (mouse or finger) a chip from the lobby or from
   a room onto another room; a booking moves together. Tapping a chip and then
   a room does the same without dragging. Every move goes through the same API
   as the list. */
export default function HotelView({ data, names, t, run, active = true }) {
  const stageRef = useRef(null)
  const sceneRef = useRef(null)
  const latest = useRef({})
  const [status, setStatus] = useState('loading')       // loading | ready | failed
  const [roomId, setRoomId] = useState(null)              // the room shown in the panel
  const [picked, setPicked] = useState(null)              // a group tapped, waiting for a room
  const [drag, setDrag] = useState(null)                  // { group, x, y, over }
  const shownOnce = useRef(false)
  const [motion, setMotion] = useState(true)              // weather, turning and fireworks
  const [split, setSplit] = useState(loadSplit)            // bookings that move person by person

  const { rooms, unassigned } = data
  const justDragged = useRef(false)
  const selected = rooms.find((r) => r.id === roomId) ?? null

  /* Who moves together: the people of one booking in the same place. */
  const lobbyGroups = groupByBooking(unassigned, null, split)
  const splitting = splitTarget(picked, split)

  async function moveGroup(group, toRoomId) {
    setPicked(null)
    await move({ run, t, rooms }, group, toRoomId)
    if (toRoomId !== null) setRoomId(toRoomId)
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
        else {
          setRoomId(id)
          sceneRef.current?.focusRoom(id)
        }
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
      subtitle: [formatRange(data.stay.check_in, data.stay.check_out), t[`season_${seasonOf(data.stay.check_in)}`]]
        .filter(Boolean).join(' · '),
      animate: !shownOnce.current,
      allHome: data.unassigned.length === 0,
      checkIn: data.stay.check_in,
    })
    shownOnce.current = true
  }, [status, data, t])

  useEffect(() => { sceneRef.current?.setMotion(motion) }, [motion, status])

  // Every time the 3D view is opened again, the hotel is built again before your eyes
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current && status === 'ready') sceneRef.current?.replay()
    wasActive.current = active
  }, [active, status])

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
        {status === 'ready' && (
          <button type="button" className="hotel-motion" onClick={() => setMotion((m) => !m)}>
            {motion ? t.motionPause : t.motionPlay}
          </button>
        )}
        {picked && (
          <p className="hotel-hint">
            {t.hotelPickRoom.replace('{name}', picked.people.map((p) => p.name).join(', '))}
            {splitting && (
              <button type="button" className="link-btn" onClick={() => { setSplit((s) => toggleSplit(s, splitting.bookingId)); setPicked(null) }}>
                {splitting.join ? t.joinBooking : t.splitBooking}
              </button>
            )}
          </p>
        )}
      </div>

      <aside className="hotel-panel" aria-label={t.hotelPanel}>
        <section className={`hotel-lobby ${drag?.toLobby && drag.group.from !== null ? 'drop' : ''}`} aria-labelledby="lobby-title">
          <h3 id="lobby-title">{t.lobby} <span className="muted">· {unassigned.length}</span></h3>
          {lobbyGroups.length === 0
            ? <p className="alert ok">{rooms.length ? <><SleepingCat />{t.everyoneHome}</> : t.setQuotaFirst}</p>
            : <ul className="chips">{lobbyGroups.map((g) => <li key={g.key}><PersonChip {...chipProps(g)} /></li>)}</ul>}
          <p className="muted small">{t.hotelDragHint}</p>
        </section>

        {selected && (
          <section className="hotel-room" aria-labelledby="room-title">
            <div className="card-head">
              <h3 id="room-title">{names[selected.id]}</h3>
              <button type="button" className="icon-btn" aria-label={t.close} onClick={() => { setRoomId(null); sceneRef.current?.focusRoom(null) }}>×</button>
            </div>
            {selected.guests.length === 0
              ? <p className="muted small">{t.emptyRoom}</p>
              : (
                <ul className="chips">
                  {groupByBooking(selected.guests, selected.id, split).map((g) => (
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
      <span className="dot" style={{ background: colorFor(first) }} />
      {group.people.map((p) => p.name ?? `#${p.passenger_id}`).join(' · ')}
      {first.kind === 'staff' && <span className="role-tag">{t[`role_${first.role}`]}</span>}
      {group.people.some((p) => p.single_supplement) && <span className="badge">{t.supplementBadge}</span>}
    </button>
  )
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
  replay() { this.scene?.replay() }
  setMotion(on) { this.scene?.setMotion(on) }
  focusRoom(id) { this.scene?.focusRoom(id) }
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

/* The plate on a room, opened on hover: a dot, the room's name, short names and full names.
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
    dot.style.setProperty('--c', colorFor(staff ?? g[0]))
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
