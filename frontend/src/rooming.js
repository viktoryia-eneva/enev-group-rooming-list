/* How people move between rooms, the same in the list and in the 3D hotel.
   A "group" is the people of one booking in the same place (a room, or no
   room yet); staff are a group of one. A booking the office has split (a
   big family over several rooms) moves person by person. Every move goes
   through the API. */
import { api } from './api'

/* Split bookings are remembered on this computer (only booking numbers),
   so the list and the 3D hotel show them the same. */
const SPLIT_KEY = 'enev-split-bookings'
export function loadSplit() {
  try {
    return new Set(JSON.parse(localStorage.getItem(SPLIT_KEY) || '[]'))
  } catch {
    return new Set()
  }
}
export function toggleSplit(split, bookingId) {
  const next = new Set(split)
  if (next.has(bookingId)) next.delete(bookingId)
  else next.add(bookingId)
  try { localStorage.setItem(SPLIT_KEY, JSON.stringify([...next])) } catch { /* private mode */ }
  return next
}
/* The booking a group can be split from or joined back into, if any. */
export const splitTarget = (group, split) => {
  const p = group?.people[0]
  if (!p || p.kind === 'staff') return null
  if (group.people.length > 1) return { bookingId: p.booking_id, join: false }
  return split.has(p.booking_id) ? { bookingId: p.booking_id, join: true } : null
}

export function groupByBooking(people, from = null, split = new Set()) {
  const groups = []
  for (const person of people) {
    const key = person.kind === 'staff'
      ? `staff-${person.staff_id}`
      : split.has(person.booking_id)
        ? `p${person.passenger_id}-${from ?? 'lobby'}`
        : `b${person.booking_id}-${from ?? 'lobby'}`
    const group = groups.find((g) => g.key === key)
    if (group) group.people.push(person)
    else groups.push({ key, from, people: [person] })
  }
  return groups
}

export const groupLabel = (group) => group.people.map((p) => p.name ?? `#${p.passenger_id}`).join(', ')

/* A calm colour per booking, the same every time. */
const BOOKING_COLORS = ['#3f7d5c', '#8a4f7d', '#b0533f', '#4f7fa8', '#c08a3e', '#7d5a9c', '#5c8f8f', '#5f8a3a', '#a86a8a', '#6a7fb0']
export function colorFor(person) {
  if (person.kind === 'staff') return 'var(--gold)'
  return BOOKING_COLORS[Math.abs(Number(person.booking_id) || 0) % BOOKING_COLORS.length]
}

/* Put a group in a room (toRoomId) or take it out of its room (null).
   If the room has fewer free beds than the group, as many as fit go in. */
export async function moveGroup({ run, t, rooms }, group, toRoomId) {
  if (toRoomId === group.from) return null
  if (toRoomId === null) {
    return run(async () => {
      for (const p of group.people) await api(`/room-guests/${p.guest_id}`, { method: 'DELETE' })
    }, t.takenOut)
  }
  const room = rooms.find((r) => r.id === toRoomId)
  const free = room.capacity - room.guests.length
  const people = group.people.length > free && free > 0 ? group.people.slice(0, free) : group.people
  return run(async () => {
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
  }, t.placed.replace('{name}', people.map((p) => p.name).join(', ')))
}

/* Two people in different rooms change places. */
export function swapPeople({ run, t }, a, b) {
  return run(() => api(`/room-guests/${a.guest_id}/swap`, { method: 'POST', body: { other_guest_id: b.guest_id } }), t.swapped)
}
