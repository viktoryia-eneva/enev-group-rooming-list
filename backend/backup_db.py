"""Backups of the rooming tables as JSON, one file per day, the last 30 kept.

Only this app's own schema is copied; Management has its own backups.
On Render the API makes one every day into ENEV_BACKUP_DIR (the persistent
disk); start.bat also runs this file on every local start.

    python backup_db.py              # into ENEV_BACKUP_DIR or backend/backups
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import database

DEFAULT_BACKUP_DIR = Path(__file__).resolve().parent / "backups"
KEEP_DAYS = 30
TABLES = {
    "stays": "id",
    "room_quota": "stay_id, room_type",
    "rooms": "id",
    "staff": "id",
    "room_guests": "id",
    "guest_notes": "trip_id, passenger_id",
}


def backup_dir() -> Path:
    return Path(os.environ.get("ENEV_BACKUP_DIR") or DEFAULT_BACKUP_DIR)


def make_backup(folder: Path) -> Path:
    """Write today's backup (replacing an earlier one from the same day)."""
    folder.mkdir(parents=True, exist_ok=True)

    with database.get_connection() as connection:
        data = {
            table: [dict(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY {order}").fetchall()]
            for table, order in TABLES.items()
        }

    data["_meta"] = {
        "schema": database.DB_SCHEMA,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "counts": {table: len(data[table]) for table in TABLES},
    }

    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    target = folder / f"enev_rooming_{day}.json"
    partial = target.with_suffix(".json.partial")

    # Write fully first, then swap in, so a crash never leaves half a file
    partial.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    partial.replace(target)

    for old in sorted(folder.glob("enev_rooming_*.json"))[:-KEEP_DAYS]:
        old.unlink()

    return target


def main():
    if not database.DATABASE_URL:
        print("ENEV_DATABASE_URL is not set - skipping the backup.")
        return

    database.create_tables()  # a brand-new schema has no tables yet
    target = make_backup(backup_dir())
    database.close_pool()
    print(f"Backup: {target}")


if __name__ == "__main__":
    main()
