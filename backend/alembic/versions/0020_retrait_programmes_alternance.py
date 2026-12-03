"""Retrait des programmes « alternance » du Master eBIHAR (D-69).

Le Master eBIHAR se suit en téléapprentissage, sans alternance : les cibles « candidats en
recherche d'alternance » et « entreprises accueillant des apprentis » n'existent pas. Les campagnes
perdent ces cibles ; les prospects rattachés gardent leur fiche, sans programme.

Revision ID: 0020
Revises: 0019
"""

import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

TARGETS = [
    ("master_candidates", "Master eBIHAR - candidats", "Candidats en recherche d'alternance."),
    ("master_companies", "Master eBIHAR - entreprises",
     "Entreprises susceptibles d'accueillir des apprentis."),
]  # fmt: skip


def upgrade() -> None:
    op.execute(
        "DELETE FROM campaign_targets WHERE target_id IN "
        "(SELECT id FROM targets WHERE code IN ('master_candidates', 'master_companies'))"
    )
    op.execute(
        "UPDATE prospects SET target_id = NULL WHERE target_id IN "
        "(SELECT id FROM targets WHERE code IN ('master_candidates', 'master_companies'))"
    )
    op.execute("DELETE FROM targets WHERE code IN ('master_candidates', 'master_companies')")


def downgrade() -> None:
    targets = sa.table(
        "targets",
        sa.column("code", sa.String),
        sa.column("name", sa.String),
        sa.column("description", sa.Text),
    )
    op.bulk_insert(targets, [{"code": c, "name": n, "description": d} for c, n, d in TARGETS])
