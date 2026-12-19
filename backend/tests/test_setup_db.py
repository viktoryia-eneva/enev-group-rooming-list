"""setup_db: the app's role owns only its schema and sees nothing of Management.
Everything runs in one transaction that is rolled back, so the TEST database
keeps no role or schema from these tests."""
import psycopg
import pytest

import database
import setup_db

SCHEMA = "rooming_pytest_setup"
ROLE = "rooming_pytest_app"


@pytest.fixture()
def connection():
    with psycopg.connect(database.DATABASE_URL) as conn:
        yield conn
        conn.rollback()


def test_role_owns_its_schema_and_nothing_else(connection):
    setup_db.setup(connection, SCHEMA, ROLE, password=None)
    assert setup_db.verify(connection, SCHEMA, ROLE)


def test_role_can_work_in_its_schema_but_not_read_management(connection):
    connection.execute("CREATE TABLE IF NOT EXISTS public.rooming_pytest_secret (egn text)")
    setup_db.setup(connection, SCHEMA, ROLE, password=None)

    connection.execute(f"SET ROLE {ROLE}")
    connection.execute(f"INSERT INTO {SCHEMA}.stays (trip_id, hotel) VALUES (1, 'Hotel')")
    assert connection.execute(f"SELECT count(*) FROM {SCHEMA}.stays").fetchone()[0] == 1
    # The app's own migrations still run as the role
    database.migrate(connection, SCHEMA)

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        connection.execute("SELECT * FROM public.rooming_pytest_secret")


def test_running_it_again_changes_nothing(connection):
    setup_db.setup(connection, SCHEMA, ROLE, password=None)
    setup_db.setup(connection, SCHEMA, ROLE, password=None)
    assert setup_db.verify(connection, SCHEMA, ROLE)


def test_app_address_uses_the_role():
    url = setup_db.app_url("postgresql://postgres.abc:secret@host.example:6543/postgres", "p@ss")
    assert url == "postgresql://rooming_app.abc:p%40ss@host.example:6543/postgres"
