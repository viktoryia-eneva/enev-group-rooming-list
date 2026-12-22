# Build plan – first version

Small steps. Each one ends with something the owner can open and try, and each is its own commit (or pull request for Management). The decisions behind this plan are in `README.md` → "Decisions".

---

## Step 0 – Agree the look (no real code) ✅ done

The owner approved the 3D hotel (`design/hotel-3d.html`): light studio backdrop, navy building, ground floor with reception, bar and fireside lounge, a roof terrace, warm rooms with their own wall colour. The list and print layout from `design/sketch.html` stays the starting point for step 3–4.

A static sketch of the two views, with made-up names:
- **Hotel view:** the cozy cut-away hotel, lobby on the ground floor, a few rooms of each type, staff badges, room colours.
- **List view:** the same rooming on a phone screen and as a printed A4 page.

**Done when:** the owner approves colours, the hotel's style and the list layout.

---

## Step 1 – Read-only door in Enev Group Management ✅ built, not pushed

Built on the `rooming-door` branch of `enev-group-management` (`backend/rooming_link.py`, `backend/tests/test_rooming_link.py`, all tests pass). Trips list = upcoming trips and those that ended in the last 30 days. Each booking also says how many passengers are still not entered (`missing_passengers`). Left for the owner: merge and push the branch, and set `ENEV_ROOMING_API_KEY` on Render.

Work in the `enev-group-management` repository, on its own branch, with tests.

- New environment variable `ENEV_ROOMING_API_KEY`. Without it the door is closed (the same rule as the Contracts link).
- The key comes in an `X-API-Key` header and is compared in constant time. These routes skip the JWT check in the middleware but accept only the key.
- `GET /integrations/rooming/trips` – upcoming and recent trips: id, destination, departure and return date, hotel, buses with their guide.
- `GET /integrations/rooming/trips/{id}` – the trip's **active** bookings: booking id, client name and phone, bus, and each passenger's id, full name and Latin name.
- **Less data out:** instead of the EGN, the door sends only what rooming needs – gender and birth year, worked out from the EGN on the Management side. The EGN never leaves Management.
- Tests: no key / wrong key → 401; cancelled bookings never appear; no EGN in any answer.

**Done when:** the tests pass and the door answers locally with the right key. Pushing it (and so deploying it) is the owner's call.

---

## Step 2 – Rooming backend skeleton ✅ done

`backend/`: 25 tests pass against the TEST database with a fake Management; both APIs were also run together on the TEST database (door 401 without the key, 200 with it; `/docs` up locally). Placing a person = `POST /rooms/{id}/guests`, moving = `PUT /room-guests/{id}`. Not done yet: the `rooming` schema in the real database (created on the first real start – the owner's call).

New `backend/` here, built like Management's: FastAPI, psycopg 3, idempotent migrations, pinned requirements, pytest.

- Login with the same shared office password (Argon2 hash + JWT), the same rate limit.
- `management_client.py` – the only place that talks to Management, with the API key, a timeout and a clear message when Management is unreachable.
- Tables in the `rooming` schema (Management's tables are never touched):

| Table | What it holds |
| --- | --- |
| `stays` | one hotel stay of a trip: trip id (from Management), hotel name, check-in and check-out date, order (for tours with several hotels) |
| `room_quota` | per stay: room type (SGL, DBL, TWIN, TPL) and how many the hotel gave |
| `rooms` | per stay: type, optional room number, optional label |
| `staff` | per trip: role (guide, escort, driver), name, phone |
| `room_guests` | who is in which room: a passenger id from Management **or** a staff id, never both |
| `guest_notes` | per trip and person: note for the hotel, single supplement paid (yes/no) |

- Server rules, each with a test:
  - a room never holds more people than its type allows (SGL 1, DBL 2, TWIN 2, TPL 3);
  - a person is in at most one room per stay;
  - rooms of a type never go above the quota;
  - a person whose booking was cancelled (no longer in Management's answer) is shown as "left the trip", never silently dropped.
- Daily JSON backup of the `rooming` schema, like Management's.

**Done when:** the tests pass and `/docs` shows the API locally.

---

## Step 3 – List view (the app works end to end, plainly) ✅ built

`frontend/` (dev on :5174, API on :8002). Checked in the browser at phone width against the TEST database with a made-up Management: login, trip picker, guide suggested from the bus, hotel pre-filled, quota, auto-assign preview then save, move, single supplement + note with its warning. Auto-assign is `POST /stays/{id}/auto-assign` (`apply: false` = preview), swap is `POST /room-guests/{id}/swap`; 36 backend tests pass. People travelling alone are paired in a TWIN only with someone of the same gender, otherwise they wait for the office. Not done yet: a real trip on the real database (the first real start creates the `rooming` schema – the owner's call), the swap clicked in the browser, a real phone.

New `frontend/` here: React 19 + Vite, the same `api.js`, `translations.js` (bg + en) and `useFeedback()` dialogs as Management.

- Login page.
- Trip picker (upcoming trips first).
- Stay setup: hotel name (pre-filled from Management), dates, quota.
- Staff: the guide pre-filled from the bus; escort and driver added by hand.
- **Auto-assign:** booking of 1 → free SGL, else same-gender TWIN, else same-gender TPL, else waits; 2 → DBL, 3 → TPL, 4+ → split, staff → SGL. Shows a preview before saving.
- Manual fixes: move a person, swap two people, change a room's type, mark a single supplement, write a note.
- Warnings panel: unassigned people, half-empty triples, over quota, supplement paid but not in a SGL, people who left the trip.

**Done when:** the office can do a real trip's rooming in the list on a computer and on a phone.

---

## Step 4 – Exports ✅ built

The three lists come from one table built on the server (`backend/exports.py`): `GET /stays/{id}/lists/{hotel|checkin|guide}` for the print page (browser → Print / PDF) and `…/excel` for the Excel file, so the two never differ. Hotel and check-in lists are in English with Latin names (and the group name in Latin letters), staff marked by role, no phones; the guide's sheet is Bulgarian, staff first, with the client's phone. People who left the trip or have no room are on no list (the screen warns how many have no room). Checked in the browser on made-up data; 46 tests pass. Not done yet: the owner printing one of each from a real trip.

- **Rooming list for the hotel:** Excel (openpyxl, like Management) and a print page (→ PDF from the browser): hotel, dates, rooms by type, Latin names, notes, room-type totals. No phones, no gender, no EGN.
- **Guide's sheet:** staff first, then every room with names in Cyrillic and the client's phone.
- **Check-in sheet:** like the hotel list, with an empty column for room numbers.

**Done when:** the owner prints one of each from a real trip and they are ready to send.

---

## Step 5 – The 3D hotel view ✅ built (first version)

A "List / 3D hotel" switch on the hotel's page (`frontend/src/hotel3d/`). The building is made from the stay's rooms with the Blender modules (`frontend/public/models/`, three.js 0.187 loaded only when the view opens). People move by dragging a chip from the lobby or a room onto a room, or by tapping the chip and then the room; a booking moves together unless the office splits it ("Split them one by one", remembered per computer in localStorage, booking numbers only); dragging onto the lobby takes them out. "Suggest rooming" is there too. Every move uses the list's API. Checked in the browser on made-up data. The models are compressed (meshopt + WebP, 10 MB → 1.9 MB, material names kept: the scene finds lamps and walls by them). Still open: lighter lighting for phones if they turn out slow, and the owner doing one real trip fully in this view.

Agreed look: `design/hotel-3d.html` (run `node design/serve.mjs`). Real 3D with Three.js; the room modules come from the owner's Blender file `design/blender/ENE-Vallery-Hotel.blend`, exported by `design/blender/export_rooms.py` to `design/models/*.glb` (SGL and TPL are derived from DBL and TWIN).

- The hotel is built from the stay's rooms: rooms drop in one by one onto the gold-lit base (the Blender animation), 1–3 rooms per floor, as many floors as needed; lights go on in occupied rooms, empty rooms stay dark; the hotel's name glows above.
- Small name plates on each room; full names on hover; the lobby (people still waiting) lives in the side panel.
- Before release: compress the models (meshopt/Draco) and consider baked lighting for phones.
- Drag and drop with pointer events, so it works with a mouse and on a touch screen. A whole booking moves together unless it is split.
- Room colours: green full, yellow a free bed, red a problem, dark unused.
- Lights on with "Everyone is home" when all are placed.
- Every action goes through the same API as the list, so both views always match.

**Done when:** the same trip from step 3 can be done fully in the hotel view.

---

## Step 6 – Live (prepared, not deployed)

Ready in the repo: `render.yaml` (API + static site, like Bus Check; secrets only in the Render dashboard), the PWA (`frontend/public/manifest.webmanifest`, `sw.js`, the existing icons), CORS on Render limited to `ENEV_FRONTEND_URL`, API docs off unless `ENEV_ENABLE_DOCS=1`. The built app and the models were checked in the browser; the service worker could not be tried in the built-in browser (it does not allow workers) and needs a check in Chrome once live. Left for the owner: push, create the Blueprint in Render and fill in the secrets. The free plan has no disk, so the API's daily backup is off there (paid disk → `ENEV_BACKUP_DIR`).

- Render: the API (with a disk for backups) and the static site. `ENEV_ROOMING_API_KEY` set in both apps.
- PWA: manifest, icons from the ENEV logo, service worker; installable on computer and phone.
- CORS limited to the app's address. API docs off on the server.

**Done when:** the office installs it and uses it on the next real trip.

---

## After the first version

From `README.md` → "Later": roommate matching for solo travellers, copying rooming to the next hotel of a tour, "what changed since it was sent".

Done before going live:
- **Simpler rooming page:** three steps – the hotel's rooms with − / + (rooms follow the quota), one button that places everyone it can, then tap a person and a room (or another person to swap). Shared moving code for the list and the 3D hotel in `frontend/src/rooming.js`.
- **Guide's link (like Bus Check):** the office makes one link per hotel stay (`POST /stays/{id}/guide-link`, only a SHA-256 of the token is stored, a new link stops the old one, it ends after the check-out day, Sofia time). The guide opens `/g#token` on the phone without a password: one hotel, rooms with names and booking phones, a tick per person at check-in (`room_guests.checked_in_at/by`). No EGN, no gender. Wrong tokens count like wrong passwords. The office sees the ticks on the chips.
- **Cozy touches:** a sleeping cat when everyone has a bed, and the 3D hotel glows a little warmer.
