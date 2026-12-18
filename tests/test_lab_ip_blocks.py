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

        # Turn on strict mode in this disposable fixture and simulate a long gap.
        from cjudge.labs import network
        with identity.engine().begin() as conn:
            conn.execute(sa.update(labs.labs).where(labs.labs.c.id == lab_id).values(strict_ip=True))
        beat = student_path + '/heartbeat'
        assert write(learner, beat, {}, sc).status_code == 204
        assert write(learner, beat, {}, sc).status_code == 204
        with identity.engine().begin() as conn:
            conn.exec_driver_sql("UPDATE lab_presence SET seen=now()-interval '3 minutes'")
        network.sweep()
        network.sweep()
        assert write(learner, beat, {}, sc).status_code == 204
        with identity.engine().connect() as conn:
            assert conn.exec_driver_sql('SELECT count(*) FROM lab_gaps WHERE alerted AND resumed IS NOT NULL').scalar() == 1
        with TestClient(app, base_url=ORIGIN, client=('192.0.2.2', 1234)) as changed:
            changed.cookies.update(learner.cookies)
            assert write(changed, beat, {}, sc).status_code == 401
        assert learner.get(student_path).status_code == 401
        sc = login(learner, 'IP-001', password)['csrf_token']
        assert learner.get(student_path).status_code == 423
        view = admin.get(admin_path + "/network", params={"student_id": str(student)}).json()
        assert view["members"][str(student)]["changed"] == "192.0.2.2"
        assert view["history"][0]["action"] == "network_locked"
        assert admin.get(admin_path + "/submissions").status_code == 200
        path = f'{admin_path}/students/{student}'
        assert write(admin, path + '/release', {'reason':'PC'}, csrf).status_code == 423
        assert write(admin, path + '/unlock', {'reason':' '}, csrf).status_code == 400
        assert write(admin, path + '/unlock', {'reason':'Verified'}, csrf).status_code == 204
        assert write(learner, beat, {}, sc).status_code == 204
        assert learner.get(admin_path + '/network').status_code == 403
        assert write(learner, beat, {}, 'invalid').status_code == 403
        with identity.engine().begin() as conn:
            other = identity.add_student(conn, 'IP-002', 'Frequent gaps')
            conn.execute(sa.insert(labs.enrollments).values(lab_id=lab_id, account_id=other))
            for minutes in (8, 6, 4):
                network.gap(conn, lab_id, other, now - timedelta(minutes=minutes), '192.0.2.3',
                            now - timedelta(minutes=minutes-1), True)
            for i in range(5):
                account = identity.add_student(conn, f'OUT-{i}', 'Outage')
                conn.execute(sa.insert(labs.enrollments).values(lab_id=lab_id, account_id=account))
                network.gap(conn, lab_id, account, now - timedelta(seconds=40+i), '192.0.2.4', now, True)
        status = admin.get(admin_path + '/network').json()
        assert status['outage']
        assert status['members'][str(other)]['review']
        assert not status['members'][str(account)]['review']
        assert not status['members'][str(student)]['missing']
