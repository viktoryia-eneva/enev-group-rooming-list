"""Creates backend/local-secrets.txt for running the rooming app locally.

The app uses the same office password and the same Supabase project as
Enev Group Management, so most values are copied from Management's own
local-secrets.txt, never printed:
  ENEV_PASSWORD_HASH        the shared office password (same hash)
  ENEV_DATABASE_URL         the same database; rooming uses its own schema
  ENEV_TEST_DATABASE_URL    the TEST database for pytest
New here:
  ENEV_SECRET_KEY           this app's own token key
  ENEV_ROOMING_API_KEY      the key for Management's read-only door; it is also
                            added to Management's local-secrets.txt if missing
  ENEV_MANAGEMENT_URL       Management's local API (start.bat there: port 8001)

    python setup_secrets.py "<path to enev-group-management>"
"""
import secrets
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SECRETS_FILE = HERE / "local-secrets.txt"
COPIED = ("ENEV_PASSWORD_HASH", "ENEV_DATABASE_URL", "ENEV_TEST_DATABASE_URL")


def read(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        key, separator, value = line.partition("=")
        if separator:
            values[key.strip()] = value.strip()
    return values


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)

    management_secrets = Path(sys.argv[1]) / "backend" / "local-secrets.txt"
    if not management_secrets.exists():
        print("Management's local-secrets.txt was not found - run Management's start.bat once first.")
        sys.exit(1)

    theirs = read(management_secrets)
    ours = read(SECRETS_FILE) if SECRETS_FILE.exists() else {}

    for key in COPIED:
        if key in theirs:
            ours[key] = theirs[key]
    ours.setdefault("ENEV_SECRET_KEY", secrets.token_hex(32))
    ours.setdefault("ENEV_MANAGEMENT_URL", "http://127.0.0.1:8001")
    door_key = theirs.get("ENEV_ROOMING_API_KEY") or ours.get("ENEV_ROOMING_API_KEY") or secrets.token_urlsafe(32)
    ours["ENEV_ROOMING_API_KEY"] = door_key

    SECRETS_FILE.write_text("".join(f"{k}={v}\n" for k, v in ours.items()), encoding="utf-8")

    if "ENEV_ROOMING_API_KEY" not in theirs:
        text = management_secrets.read_text(encoding="utf-8")
        if text and not text.endswith("\n"):
            text += "\n"
        management_secrets.write_text(text + f"ENEV_ROOMING_API_KEY={door_key}\n", encoding="utf-8")

    missing = [k for k in COPIED if k not in ours]
    print("local-secrets.txt is ready." + (f" Missing in Management: {', '.join(missing)}" if missing else ""))


if __name__ == "__main__":
    main()
