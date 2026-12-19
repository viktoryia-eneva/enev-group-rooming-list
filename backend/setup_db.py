"""Set up a database for the rooming app: its own login role and schema.

Usage:
    python setup_db.py [--dry-run]           the TEST project
    python setup_db.py --real [--dry-run]    the REAL project

The app logs in as `rooming_app`, like Bus Check logs in as bus_check_app:
  - it owns the `rooming` schema and its tables (so its own migrations run
    when it starts), and nothing else;
  - it gets no rights at all on Management's tables (trips, bookings and
    passengers come through Management's read-only door, never from SQL);
  - nobody else (PUBLIC, Supabase's anon / authenticated) can use the schema.

Needs (environment or local-secrets.txt):
    TEST: ENEV_TEST_DATABASE_URL (the postgres address of the TEST project)
    REAL: ENEV_REAL_ADMIN_URL (the postgres address of the real project). Give
          it only for this run (environment); it is never written to a file.
The role's password is made the first time and kept in local-secrets.txt
(ENEV_TEST_APP_DB_PASSWORD / ENEV_REAL_APP_DB_PASSWORD), and so is the app's
address (ENEV_TEST_APP_DATABASE_URL / ENEV_REAL_DATABASE_URL, user rooming_app).

Run it on the TEST project first. Everything happens in one transaction and
is checked before it is saved. It prints names and yes/no checks only.
"""
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

import psycopg
from psycopg import sql

import database

ROLE = "rooming_app"
SCHEMA = "rooming"
SECRETS = Path(__file__).with_name("local-secrets.txt")
REAL_REF = "xzuiykxsipenqlkzzgjt"  # the real Supabase project (same as Bus Check)
OUTSIDERS = ("anon", "authenticated")  # Supabase's API roles


def setting(key: str) -> str:
    value = os.environ.get(key, "")
    if not value and SECRETS.exists():
        for line in SECRETS.read_text(encoding="utf-8").splitlines():
            name, sep, rest = line.partition("=")
            if sep and name.strip() == key:
                value = rest.strip()
    return value


def keep_secret(key: str, value: str) -> None:
    with SECRETS.open("a", encoding="utf-8") as file:
        file.write(f"\n{key}={value}\n")


def app_url(admin_url: str, password: str) -> str:
    """The same address, but as rooming_app with its own password."""
    parts = urlsplit(admin_url)
    user = parts.username or ""
    app_user = ROLE + user[len("postgres"):] if user.startswith("postgres") else ROLE
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    return urlunsplit(parts._replace(netloc=f"{app_user}:{quote(password, safe='')}@{host}"))


def ensure_role(connection, role: str, password: str | None) -> None:
    """Create the role or update its password. Without a password it cannot
    log in (the tests use that and switch to it with SET ROLE)."""
    exists = connection.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)).fetchone()
    login = sql.SQL("LOGIN PASSWORD {}").format(sql.Literal(password)) if password else sql.SQL("NOLOGIN")
    connection.execute(sql.SQL("{} ROLE {} {}").format(
        sql.SQL("ALTER" if exists else "CREATE"), sql.Identifier(role), login))
    # The admin must be a member to hand the schema over to the role
    connection.execute(sql.SQL("GRANT {} TO CURRENT_USER").format(sql.Identifier(role)))


def setup(connection, schema: str, role: str, password: str | None) -> None:
    """Role, schema ownership, tables and locks, in the caller's transaction."""
    ensure_role(connection, role, password)
    ident_schema, ident_role = sql.Identifier(schema), sql.Identifier(role)

    if connection.execute("SELECT to_regnamespace(%s) IS NULL", (schema,)).fetchone()[0]:
        connection.execute(sql.SQL("CREATE SCHEMA {} AUTHORIZATION {}").format(ident_schema, ident_role))
    else:
        connection.execute(sql.SQL("ALTER SCHEMA {} OWNER TO {}").format(ident_schema, ident_role))
        for (table,) in connection.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = %s", (schema,)
        ).fetchall():
            connection.execute(sql.SQL("ALTER TABLE {}.{} OWNER TO {}").format(
                ident_schema, sql.Identifier(table), ident_role))

    # The tables are made (or upgraded) by the role itself, as the app does
    connection.execute(sql.SQL("SET ROLE {}").format(ident_role))
    database.migrate(connection, schema)
    connection.execute("RESET ROLE")

    outsiders = [r for r in OUTSIDERS if connection.execute(
        "SELECT 1 FROM pg_roles WHERE rolname = %s", (r,)).fetchone()]
    connection.execute(sql.SQL("REVOKE ALL ON SCHEMA {} FROM PUBLIC").format(ident_schema))
    for (table,) in connection.execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = %s", (schema,)
    ).fetchall():
        target = sql.SQL("{}.{}").format(ident_schema, sql.Identifier(table))
        # Row-level security with no policies: only the owner (the app) sees rows
        connection.execute(sql.SQL("ALTER TABLE {} ENABLE ROW LEVEL SECURITY").format(target))
        connection.execute(sql.SQL("REVOKE ALL ON {} FROM PUBLIC").format(target))
        for outsider in outsiders:
            connection.execute(sql.SQL("REVOKE ALL ON {} FROM {}").format(target, sql.Identifier(outsider)))
    for outsider in outsiders:
        connection.execute(sql.SQL("REVOKE ALL ON SCHEMA {} FROM {}").format(ident_schema, sql.Identifier(outsider)))


def verify(connection, schema: str, role: str) -> bool:
    """Yes/no checks; prints no data."""
    ok = True

    def check(label, good):
        nonlocal ok
        print(f"{label:58} {'ok' if good else 'WRONG'}")
        ok &= bool(good)

    powers = connection.execute(
        "SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls "
        "FROM pg_roles WHERE rolname = %s", (role,)).fetchone()[0]
    check(f"{role} has no special powers", not powers)
    check(f"{role} owns schema {schema}", connection.execute(
        "SELECT pg_get_userbyid(nspowner) = %s FROM pg_namespace WHERE nspname = %s", (role, schema)).fetchone()[0])

    tables = [t for (t,) in connection.execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = %s ORDER BY 1", (schema,)).fetchall()]
    check(f"{len(tables)} rooming tables, all owned by {role}", len(tables) >= 6 and all(
        connection.execute("SELECT tableowner = %s FROM pg_tables WHERE schemaname = %s AND tablename = %s",
                           (role, schema, t)).fetchone()[0] for t in tables))
    check("row-level security on every rooming table", all(
        connection.execute("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(%s)",
                           (f"{schema}.{t}",)).fetchone()[0] for t in tables))

    # Nothing of Management (or anything else outside its schema) is readable
    readable = connection.execute(
        """
        SELECT count(*) FROM pg_tables
        WHERE schemaname NOT IN (%s, 'pg_catalog', 'information_schema')
          AND has_table_privilege(%s, quote_ident(schemaname) || '.' || quote_ident(tablename), 'SELECT')
        """, (schema, role)).fetchone()[0]
    check(f"{role} can read no table outside {schema}", readable == 0)
    check(f"{role} cannot create anything in public", not connection.execute(
        "SELECT has_schema_privilege(%s, 'public', 'CREATE')", (role,)).fetchone()[0])
    check(f"{role} cannot create schemas", not connection.execute(
        "SELECT has_database_privilege(%s, current_database(), 'CREATE')", (role,)).fetchone()[0])
    for outsider in ("public",) + OUTSIDERS:
        if outsider == "public" or connection.execute("SELECT 1 FROM pg_roles WHERE rolname = %s",
                                                      (outsider,)).fetchone():
            can = connection.execute(
                "SELECT has_schema_privilege(%s, %s, 'USAGE')", (outsider, schema)).fetchone()[0]
            check(f"{outsider} cannot use schema {schema}", not can)
    return ok


def main():
    dry_run = "--dry-run" in sys.argv
    real = "--real" in sys.argv

    if real:
        url = os.environ.get("ENEV_REAL_ADMIN_URL", "")
        if not url:
            sys.exit("Set ENEV_REAL_ADMIN_URL (the real project's postgres address) for this run.")
        if REAL_REF not in url:
            sys.exit("Stopped: ENEV_REAL_ADMIN_URL is not the real project.")
        password_key, url_key = "ENEV_REAL_APP_DB_PASSWORD", "ENEV_REAL_DATABASE_URL"
    else:
        url = setting("ENEV_TEST_DATABASE_URL")
        if not url:
            sys.exit("ENEV_TEST_DATABASE_URL is not set.")
        if REAL_REF in url:
            sys.exit("Stopped: this is the real project. Use --real for it.")
        password_key, url_key = "ENEV_TEST_APP_DB_PASSWORD", "ENEV_TEST_APP_DATABASE_URL"

    password = setting(password_key)
    if not password:
        password = secrets.token_urlsafe(30)
        if not dry_run:
            keep_secret(password_key, password)
            print(f"A password for {ROLE} was made and kept in local-secrets.txt")

    print(f"Database: {'REAL' if real else 'TEST'} project{' (dry run)' if dry_run else ''}\n")
    with psycopg.connect(url) as connection:
        setup(connection, SCHEMA, ROLE, password)
        ok = verify(connection, SCHEMA, ROLE)
        if not ok:
            connection.rollback()
            sys.exit("\nStopped: a check failed. Nothing was saved.")
        if dry_run:
            connection.rollback()
            print("\nDry run: everything checked, nothing was saved.")
            return
        connection.commit()

    print(f"\nDone: schema {SCHEMA} belongs to {ROLE}, which can see nothing else.")
    if not setting(url_key):
        keep_secret(url_key, app_url(url, password))
        print(f"The app's address ({url_key}) is now in local-secrets.txt.")


if __name__ == "__main__":
    main()
