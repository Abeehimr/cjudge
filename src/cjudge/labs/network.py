"""Shared presence across API workers. Only incident transitions notify admins."""
from datetime import datetime, timedelta
from uuid import UUID

import sqlalchemy as sa

from cjudge import identity, labs
from cjudge.events import publish

# Network changes should not cause every admin judge panel to reload.
CHANNEL = UUID(int=1)


def notify(conn: sa.Connection) -> None:
    publish(conn, lab_id=CHANNEL)


def incident(conn: sa.Connection, lab_id: UUID, student: UUID, action: str, **detail) -> None:
    identity.audit(conn, action, subject_id=student, detail={'lab_id': str(lab_id), **detail})
    notify(conn)


def gap(conn: sa.Connection, lab_id: UUID, account_id: UUID, seen: datetime,
        ip: str, now: datetime, resumed: bool) -> None:
    seconds = int((now - seen).total_seconds())
    if seconds < 30:
        return
    row = conn.execute(sa.text("""
        INSERT INTO lab_gaps (lab_id, account_id, seen, ip, resumed, alerted)
        VALUES (:lab, :student, :seen, :ip, :back, :alert)
        ON CONFLICT (lab_id, account_id, seen) DO UPDATE SET
            resumed = excluded.resumed, alerted = lab_gaps.alerted OR excluded.alerted
        WHERE lab_gaps.resumed IS NULL AND (excluded.resumed IS NOT NULL
              OR (excluded.alerted AND NOT lab_gaps.alerted))
        RETURNING seen
    """), dict(lab=lab_id, student=account_id, seen=seen, ip=ip,
               back=now if resumed else None, alert=seconds >= 120)).first()
    if row:
        incident(conn, lab_id, account_id, 'network_return' if resumed else 'network_gap',
                 ip=ip, last_contact=seen.isoformat(), seconds=seconds)


def contact(conn: sa.Connection, lab_id: UUID, student: UUID, ip: str, now: datetime) -> None:
    # PostgreSQL 17 cannot return OLD from UPSERT. Serialize only this presence row.
    params = dict(lab=lab_id, student=student, now=now)
    seen = conn.execute(sa.text("""
        SELECT seen FROM lab_presence WHERE lab_id=:lab AND account_id=:student FOR UPDATE
    """), params).scalar()
    if seen is not None:
        gap(conn, lab_id, student, seen, ip, now, True)
    else:
        incident(conn, lab_id, student, 'network_connected', ip=ip)
    conn.execute(sa.text("""
        INSERT INTO lab_presence VALUES (:lab,:student,:now)
        ON CONFLICT (lab_id,account_id) DO UPDATE SET seen=greatest(lab_presence.seen,excluded.seen)
    """), params)


def clear(conn: sa.Connection, lab_id: UUID, student: UUID) -> None:
    if conn.execute(sa.text('DELETE FROM lab_presence WHERE lab_id=:lab AND account_id=:student'),
                    dict(lab=lab_id, student=student)).rowcount:
        notify(conn)


def sweep() -> None:
    with identity.engine().begin() as conn:
        if not conn.exec_driver_sql('SELECT pg_try_advisory_xact_lock(51006)').scalar():
            return
        now = labs.now(conn)
        rows = conn.execute(sa.text("""
            SELECT p.lab_id,p.account_id,p.seen,e.bound_ip
            FROM lab_presence p JOIN labs l ON l.id=p.lab_id
            JOIN lab_enrollments e USING (lab_id,account_id)
            LEFT JOIN lab_gaps g USING (lab_id,account_id,seen)
            WHERE l.strict_ip AND :now BETWEEN l.starts_at AND l.ends_at
              AND l.archived_at IS NULL AND l.first_released_at IS NULL
              AND p.seen <= :cutoff AND (g.seen IS NULL OR (NOT g.alerted AND p.seen <= :long))
            FOR UPDATE OF p SKIP LOCKED FOR KEY SHARE OF e SKIP LOCKED
        """), dict(now=now, cutoff=now-timedelta(seconds=30), long=now-timedelta(seconds=120)))
        for lab, student, seen, ip in rows:
            gap(conn, lab, student, seen, ip, now, False)
