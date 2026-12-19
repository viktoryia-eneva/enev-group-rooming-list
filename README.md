# Enev Group Rooming List

A cozy rooming-list app for **Enev Group**. It takes the passengers of a trip straight from **Enev Group Management**, lets the office put them into single, double, twin and triple rooms (plus rooms for the guide, the escort and the driver), and exports a clean rooming list for the hotel.

> Status: planning. No code yet. This file records the idea and the decisions so far.

---

## The idea

Every trip ends with the same job: tell the hotel who sleeps where. Today that is a spreadsheet. This app makes it a small, warm task:

1. Pick a trip. Its active bookings and passengers come from Enev Group Management. Nothing is typed twice.
2. Enter the hotel's room quota, for example `8 DBL, 4 TWIN, 3 SGL, 2 TPL`.
3. A cozy, symbolic hotel "builds itself" from that quota. People wait in the lobby and are dragged into rooms.
4. Print or export the rooming list for the hotel.

### Two views of the same data

| View | For | What it looks like |
| --- | --- | --- |
| **Hotel** | Computer and tablet | A cut-away, warm, slightly isometric hotel: floors, rooms with beds, lamps that light up when a room is full. Drag and drop. |
| **List** | Phone, printing, export | Room → type → names → notes. The main view on a phone. |

A change in one view shows in the other at once.

### Why the hotel is symbolic

Every trip uses a different hotel, and no two hotels look alike. So the app never copies a real building. It draws one cozy house-style hotel, sized to the trip's quota, with the real hotel's name on the sign above the door. Room numbers are optional, because hotels often give them only at check-in.

---

## Features (planned)

**First version**
- Trip picker with passengers grouped by booking (families and couples stay together).
- Room types: **SGL**, **DBL** (one bed), **TWIN** (two beds), **TPL**.
- Staff: guide, escort and driver, marked apart from the tourists. The guide comes from the trip's bus in Management.
- Auto-assign as a starting point: a booking of 2 → DBL, of 3 → TPL, of 1 → waits for a roommate or SGL. The office then fixes the exceptions.
- Warnings: someone unassigned, someone in two rooms, a triple with two people, more rooms used than the quota.
- Notes per person (lower floor, vegetarian, anniversary…), printed on the list.
- Export: rooming list for the hotel (PDF and Excel, names in Latin as in the passport), sheet for the guide.
- Installable PWA on computer and phone. No app stores.

**Later**
- "Looking for a roommate": solo travellers matched by gender (from the EGN) and age.
- Several hotels in one tour: copy the rooming to the next hotel and adjust.
- Show what changed since the list was last sent to the hotel.
- Guide's phone view with check-in ticks.
- Little cozy touches: a cat in the lobby, the whole hotel lights up with "Everyone is home" when all are placed.

---

## Look and feel

Cozy, not corporate: cream, warm wood, deep green and lamp-light orange; rounded corners, soft shadows, small friendly figures. Staff carry a small badge (flag for the guide, wheel for the driver, badge for the escort). Room colours: green = full, yellow = a free bed, red = a problem, dark = unused.

It must stay fast: placing 45 people should take minutes. Auto-assign does the bulk; drag and drop is for the fixes.

---

## Data from Enev Group Management

What Management already has (PostgreSQL on Supabase):

| Table | Useful fields |
| --- | --- |
| `trips` | destination, departure and return date, hotel |
| `trip_buses` | bus name, guide |
| `bookings` | trip, bus, client name and phone, number of passengers, status (only `active` counts) |
| `passengers` | full name, Latin name, EGN |

Not in Management yet, so it lives in this app: room quota per hotel, rooms and who is in them, the escort and the driver, notes for the hotel, and whether a single-room supplement was paid.

---

## Open decisions

1. **How the data is read.** Recommended: a small read-only endpoint in the Management API, protected by an API key (the same pattern as the Contracts link), instead of sharing the database password. Alternative: read the Supabase database directly with a read-only role.
2. **Where rooming data is stored.** Its own tables (for example a `rooming` schema in the same Supabase project) or a separate database.
3. **Stack.** Proposed: the same as Management (React + Vite PWA, FastAPI, PostgreSQL) so both apps are looked after the same way.
4. **Login.** Same shared-password approach as Management, or one login for both apps.
5. **Single supplement.** Where it is recorded: a new field in Management bookings, or only here.

---

Built by [Viktoryia Eneva](https://github.com/viktoryia-eneva).
