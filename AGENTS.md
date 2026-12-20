# Enev Group Rooming List – agent guide

Read this file at the start of every session. See `README.md` for the idea, planned features and open decisions.

## What this is
A cozy rooming-list app for Enev Group. It reads trips, bookings and passengers from **Enev Group Management** (`viktoryia-eneva/enev-group-management`, PostgreSQL on Supabase), lets the office assign people (and staff: guide, escort, driver) to SGL / DBL / TWIN / TPL rooms in a symbolic hotel view or a plain list view, and exports a printable rooming list for the hotel.

## Status
Look agreed (`design/hotel-3d.html`), Management's read-only door built (branch `rooming-door` there), backend and the list-view frontend built (Step 3), printed lists and Excel built (Step 4), first 3D hotel view built (Step 5), going live prepared (Step 6: `render.yaml`, PWA) and waiting for the owner to push and set up Render. The decisions are in `README.md` → "Decisions" (data through a read-only Management API endpoint with an API key; own `rooming` schema in the same Supabase project; same stack and same shared password as Management; single supplement recorded only here). The build plan is in `docs/PLAN.md`: follow its steps in order and tick off what is done there.

## Map
| Path | What |
| --- | --- |
| `backend/main.py` | API routes and the rooming rules (capacity, one bed per person per stay, quota, "left the trip", auto-assign, swap) |
| `backend/database.py` | The `rooming` schema and idempotent migrations; never touches Management's tables |
| `backend/exports.py` | The printed lists (hotel, check-in, guide) as one table → print page and Excel; hotel lists: Latin names, no phones |
| `backend/transliterate.py` | Copy of Management's Cyrillic → Latin (official Bulgarian rules); keep the two the same |
| `backend/management_client.py` | The only place that talks to Management (its read-only door, `X-API-Key`) |
| `backend/auth.py` | Same as Management's: shared password (Argon2), JWT, login rate limit |
| `backend/setup_db.py` | Creates the `rooming_app` login role: owns only the `rooming` schema, cannot read Management's tables (test first, then `--real` with `ENEV_REAL_ADMIN_URL` given only for that run) |
| `backend/backup_db.py` | Daily JSON backup of the rooming tables |
| `backend/setup_secrets.py` | Creates `backend/local-secrets.txt` from Management's (never printed) |
| `backend/local-secrets.txt`, `backend/backups/` | Secrets and client data – git-ignored, never read aloud or commit |
| `frontend/` | React 19 + Vite: login, trip picker, staff, hotels, quota, list view with warnings (`src/pages/`); `src/api.js` is the only place that calls the API; words in `src/translations.js` (bg + en) |
| `frontend/src/rooming.js` | Moving people (list and 3D hotel use the same code) |
| `frontend/src/pages/Guide.jsx`, `GuideLink.jsx` | The guide's phone screen (`/g#token`, no password, check-in ticks) and the office's card that makes or stops the link |
| `frontend/src/hotel3d/` | The 3D hotel: `HotelScene.js` (plain three.js, built from the rooms), `extras.js` (the Enev bus, fireworks, the season's weather) and `HotelView.jsx` (lobby, drag and drop, same API as the list); models in `frontend/public/models/` |
| `render.yaml` | Render Blueprint: `enev-rooming-api` + the static app `enev-rooming`; secrets are entered in the dashboard, never here |
| `design/` | The agreed look: 3D hotel sketch, Blender source and export script |

## Commands
- Run the API: `start.bat` (API on :8002, docs at /docs). Management must run too (its `start.bat`, :8001).
- Run the frontend: `cd frontend; npm run dev` (:5174, talks to :8002). Before finishing a frontend change: `npm run lint` and `npm run build`.
- Before finishing a backend change: `cd backend; .venv\Scripts\python -m pytest -q tests`. The tests use the TEST database (`ENEV_TEST_DATABASE_URL`) in the `rooming_pytest` schema and a fake Management; they never call the real one. Add a test for every new rule.
- The real database is a separate Supabase project from the TEST one (on this computer Management's `ENEV_DATABASE_URL` is the TEST project). The app logs in as `rooming_app` (`setup_db.py`); never point it at the real project as `postgres`. Ask the owner before any change to the real database.

## Project rules
- Enev Group Management is the source of truth for trips, bookings and passengers. Never copy them by hand and never write to Management's tables from here.
- Only **active** bookings count. Cancelled bookings never appear in a rooming list.
- Rooming data (quota, rooms, assignments, staff, notes) belongs to this app.
- The hotel view is **symbolic**: it is built from the room quota, never from a real hotel's layout. Room numbers are optional.
- The hotel view and the list view show the same data; every export comes from the list.
- Hotel exports use Latin names (`passengers.latin_name`).
- Gender may be derived from the EGN only to suggest roommates, never shown on exports.

## Rules for all ENEV projects
**Language.** Talk to the owner in Bulgarian. Code, comments and commit messages in English.

**Modern web.** For any HTML, CSS or client-side JS work, use the `modern-web-guidance` skill first. Baseline target: **Baseline Widely available**. Prefer native platform features (`<dialog>`, popover, form validation, container queries) over custom JS or libraries.

**Design must not look AI-generated.** No generic purple gradient hero, stock copy, or three identical icon cards. Use the ENEV brand and copy that sounds like the company. The agreed look is cozy (see `README.md`); ask before inventing anything beyond it.

**Security and privacy.**
- This app shows client names, phones and EGN numbers. Never paste them into external services, logs or commits.
- Never commit secrets. Never send project data to unknown or "free" AI APIs.
- If an LLM feature is ever added: never render model output as HTML without sanitizing, give the model the least access it needs, and keep keys on the server.

**Workflow.** Plan before large changes. Ask before deleting data, changing a schema or pushing (a push may deploy). Run the project's checks before saying a change is done.
