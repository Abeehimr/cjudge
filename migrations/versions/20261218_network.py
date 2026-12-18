"""Keep heartbeat writes off authorization rows."""
from alembic import op

revision = '20261218_network'
down_revision = '20261126_blocked_ips'


def upgrade() -> None:
    op.execute("""
        ALTER TABLE lab_enrollments ADD COLUMN network_locked_at timestamptz;
        CREATE TABLE lab_presence (
            lab_id uuid, account_id uuid, seen timestamptz NOT NULL,
            PRIMARY KEY (lab_id, account_id),
            FOREIGN KEY (lab_id, account_id) REFERENCES lab_enrollments ON DELETE CASCADE
        );
        CREATE TABLE lab_gaps (
            lab_id uuid, account_id uuid, seen timestamptz, resumed timestamptz,
            ip varchar(45) NOT NULL, alerted boolean NOT NULL DEFAULT false,
            PRIMARY KEY (lab_id, account_id, seen),
            FOREIGN KEY (lab_id, account_id) REFERENCES lab_enrollments ON DELETE CASCADE
        )
    """)


def downgrade() -> None:
    op.drop_table('lab_gaps')
    op.drop_table('lab_presence')
    op.drop_column('lab_enrollments', 'network_locked_at')
