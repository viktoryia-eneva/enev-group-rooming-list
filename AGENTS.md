# Enev Group Rooming List – agent guide

Read this file at the start of every session. See `README.md` for the idea, planned features and open decisions.

## What this is
A cozy rooming-list app for Enev Group. It reads trips, bookings and passengers from **Enev Group Management** (`viktoryia-eneva/enev-group-management`, PostgreSQL on Supabase), lets the office assign people (and staff: guide, escort, driver) to SGL / DBL / TWIN / TPL rooms in a symbolic hotel view or a plain list view, and exports a printable rooming list for the hotel.

## Status
Planning done, no code yet. The decisions are in `README.md` → "Decisions" (data through a read-only Management API endpoint with an API key; own `rooming` schema in the same Supabase project; same stack and same shared password as Management; single supplement recorded only here). The build plan is in `docs/PLAN.md`: follow its steps in order and tick off what is done there.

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
