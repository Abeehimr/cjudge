"""Login lock behaviour against a disposable PostgreSQL database."""
from datetime import timedelta

from argon2.exceptions import VerificationError
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import sqlalchemy as sa

from cjudge import identity
from cjudge.api import app
from test_ta_gate import ORIGIN, login, ta_database, write


def attempt(client: TestClient, username: str, password: str):
    return client.post('/api/auth/login', json={'identifier': username, 'password': password}, headers={'Origin': ORIGIN})


def test_lock_is_explained_and_a_reset_clears_it(ta_database, tmp_path, monkeypatch) -> None:
    key = tmp_path / 'credentials.key'
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setattr(identity, 'KEY_FILE', key)
    identity.create_admin('login-lock-admin')
    with identity.engine().begin() as conn:
        student = identity.add_student(conn, 'LOCK-1', 'Ada')
        password = identity.cipher().decrypt(conn.execute(sa.select(identity.accounts.c.encrypted_password)
            .where(identity.accounts.c.id == student)).scalar_one()).decode()
    with TestClient(app, base_url=ORIGIN) as client, TestClient(app, base_url=ORIGIN) as admin:
        # A failed check, such as low memory, is not a wrong password and never counts towards the lock.
        with monkeypatch.context() as patch:
            def fail(*_):
                raise VerificationError('Memory allocation error')
            patch.setattr(identity, 'verify_password', fail)
            assert [attempt(client, 'lock-1', password).status_code for _ in range(6)] == [503] * 6
        login(client, 'lock-1', password)

        assert [attempt(client, 'lock-1', 'wrong').status_code for _ in range(5)] == [401] * 5
        locked = attempt(client, 'lock-1', password)
        assert locked.status_code == 429 and f"locked for {locked.headers['retry-after']} more seconds" in locked.json()['detail']
        assert 0 < int(locked.headers['retry-after']) <= 60
        with identity.engine().connect() as conn:
            assert conn.execute(sa.select(sa.func.count()).select_from(identity.audit_events)
                .where(identity.audit_events.c.action == 'login_throttled')).scalar_one() == 1

        csrf = login(admin, 'admin', 'login-lock-admin')['csrf_token']
        reset = write(admin, f'/api/admin/students/{student}/reset', {}, csrf)
        assert reset.status_code == 200, reset.text
        login(client, 'lock-1', reset.json()['password'])

        assert [attempt(client, 'lock-1', 'wrong').status_code for _ in range(5)] == [401] * 5
        with identity.engine().begin() as conn:
            conn.execute(sa.update(identity.login_attempts).values(
                window_start=identity.now() - identity.LOGIN_WINDOW - timedelta(seconds=1)))
        login(client, 'lock-1', reset.json()['password'])


def test_reset_does_not_wait_for_a_login_in_progress(ta_database) -> None:
    identity.create_admin('login-lock-admin')
    with identity.engine().begin() as conn:
        conn.execute(sa.insert(identity.login_attempts).values(identifier='ADMIN', window_start=identity.now(), failures=5))
        admin_id = conn.execute(sa.select(identity.accounts.c.id)).scalar_one()
    with identity.engine().begin() as holder, identity.engine().begin() as conn:
        holder.execute(sa.select(identity.login_attempts).with_for_update())
        conn.execute(sa.text("SET LOCAL statement_timeout = '2s'"))
        identity.clear_login_lock(conn, admin_id)
