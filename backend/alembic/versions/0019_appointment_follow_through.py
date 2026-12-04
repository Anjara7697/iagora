"""Suivi d'un rendez-vous par le conseiller : motif, auteur et date du dernier statut (D-60).

Revision ID: 0019
Revises: 0018
"""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("appointments", sa.Column("status_reason", sa.String(500), nullable=True))
    op.add_column(
        "appointments",
        sa.Column(
            "status_changed_by",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "appointments", sa.Column("status_changed_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("appointments", "status_changed_at")
    op.drop_column("appointments", "status_changed_by")
    op.drop_column("appointments", "status_reason")
