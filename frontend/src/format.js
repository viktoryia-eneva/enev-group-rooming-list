/* Small shared helpers for dates and the server's messages. */

export const ROOM_TYPES = ['SGL', 'DBL', 'TWIN', 'TPL']
export const CAPACITY = { SGL: 1, DBL: 2, TWIN: 2, TPL: 3 }

/* "2027-03-12" -> "12.03.2027" (dates stay as written: no time zone shifts) */
export function formatDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

export function formatRange(from, to) {
  if (!to || to === from) return formatDate(from)
  return `${formatDate(from)} – ${formatDate(to)}`
}

/* "SGL 1", "DBL 2" … or the hotel's room number when it is known. */
export function roomNames(rooms) {
  const counters = {}
  return Object.fromEntries(rooms.map((room) => {
    counters[room.room_type] = (counters[room.room_type] ?? 0) + 1
    return [room.id, room.number ? `${room.room_type} №${room.number}` : `${room.room_type} ${counters[room.room_type]}`]
  }))
}

export function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/* The server answers in English; show the office a sentence in its language. */
const KNOWN = [
  [/room is full/, 'errRoomFull'],
  [/already has a room/, 'errAlreadyPlaced'],
  [/gave only/, 'errQuota'],
  [/before lowering the quota/, 'errQuotaBelowRooms'],
  [/not on the trip/, 'errNotOnTrip'],
  [/Too many people/, 'errTooMany'],
  [/another hotel stay/, 'errOtherStay'],
  [/Hotel name is required/, 'errHotelRequired'],
  [/not set up/, 'errManagementNotSetUp'],
  [/already in the staff/, 'errStaffTwice'],
]

export function errorText(error, t) {
  if (error instanceof TypeError) return t.serverUnavailable
  if (error?.status === 502) return t.managementDown
  if (error?.status === 422) return t.errInvalid
  const detail = typeof error?.detail === 'string' ? error.detail : ''
  const known = KNOWN.find(([pattern]) => pattern.test(detail))
  return known ? t[known[1]] : t.errGeneric
}
