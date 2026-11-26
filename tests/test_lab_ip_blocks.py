"""Per-lab IP policy integration checks against a disposable database."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import sqlalchemy as sa

from cjudge import identity, labs
from cjudge.api import app
from test_ta_gate import ta_database, login, write, ORIGIN


def test_lab_ip_policy(ta_database, tmp_path, monkeypatch):
    key = tmp_path / 'credentials.key'
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setattr(identity, 'KEY_FILE', key)
    identity.create_admin('test-admin-password')
    lab_id, other_id = uuid4(), uuid4()
    now = datetime.now(timezone.utc)
    with identity.engine().begin() as conn:
        student = identity.add_student(conn, 'IP-001', 'Student')
        password = identity.cipher().decrypt(conn.execute(sa.select(
            identity.accounts.c.encrypted_password).where(identity.accounts.c.id == student)).scalar_one()).decode()
        for identifier in (lab_id, other_id):
            conn.execute(sa.insert(labs.labs).values(id=identifier, title='IP test', version=1,
                strict_ip=False, compiler_feedback='short', starts_at=now - timedelta(minutes=1),
                ends_at=now + timedelta(hours=1) if identifier == lab_id else now,
                first_released_at=None if identifier == lab_id else now))
            conn.execute(sa.insert(labs.enrollments).values(lab_id=identifier, account_id=student))
    admin_path = f'/api/admin/labs/{lab_id}'
    student_path = f'/api/labs/{lab_id}'
    with TestClient(app, base_url=ORIGIN) as admin, TestClient(app, base_url=ORIGIN, client=('192.0.2.1', 1234)) as learner:
        csrf = login(admin, 'ADMIN', 'test-admin-password')['csrf_token']
        sc = login(learner, 'IP-001', password)['csrf_token']
        assert write(learner, student_path + '/enter', {}, sc).status_code == 200
        assert write(learner, f'/api/labs/{other_id}/enter', {}, sc).status_code == 200
        def save(version, addresses):
            return write(admin, admin_path + '/blocked-ips', {'version': version, 'blocked_ips': addresses}, csrf, 'put')
        assert save(1, ['invalid']).status_code == 400
        result = save(1, ['192.0.2.1', '2001:0db8::1'])
        assert result.status_code == 200, result.text
        assert result.json()['blocked_ips'] == ['192.0.2.1', '2001:db8::1']
        assert save(1, []).status_code == 409
        assert learner.get(student_path).status_code == 403
        assert write(learner, student_path + '/enter', {}, sc).status_code == 403
        assert learner.get(student_path + '/events').status_code == 403
        response = learner.post(student_path + '/submissions', params={'revision_id': str(uuid4()), 'filename': 'main.c'},
            content=b'int main(void) { return 0; }', headers={'Origin': ORIGIN, 'X-CSRF-Token': sc,
                'Idempotency-Key': str(uuid4()), 'Content-Type': 'application/octet-stream'})
        assert response.status_code == 403 and 'blocked from your IP' in response.json()['detail']['message']
        assert learner.get(f'/api/labs/{other_id}').status_code == 200
        assert admin.get(admin_path).status_code == 200
        assert save(2, []).status_code == 200
        assert learner.get(student_path).status_code == 200
