"""Add per-lab student IP blocks."""
from alembic import op
import sqlalchemy as sa

revision = '20261126_blocked_ips'
down_revision = '20261015_concurrent_labs'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('labs', sa.Column('blocked_ips', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    op.drop_column('labs', 'blocked_ips')
