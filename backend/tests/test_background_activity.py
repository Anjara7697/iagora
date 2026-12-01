"""Tâches de fond visibles dans la bulle de l'agent (D-56) : phases de la boîte email, relances
en cours, messages validés en attente d'envoi ; seulement des phases, des heures et des nombres."""

import contextlib
from datetime import UTC, datetime, timedelta

from app.agents import auto
from app.config import Settings
from app.database.collections import BACKGROUND_ACTIVITY
from app.models import FollowUp, Prospect
from app.models.enums import UserRole
from app.services import background_activity, conversations, email_sync

from .fakes import FakeEmailClient

API = "/api/v1"
WEDNESDAY = datetime(2027, 3, 3, 9, 0, tzinfo=UTC)  # jour ouvré, dans la fenêtre d'envoi


def settings(**over) -> Settings:
    return Settings(
        _env_file=None,
        email_enabled=True,
        email_username="agent@datum.test",
        email_send_enabled=True,
        email_reply_grouping_seconds=0,
        **over,
    )


async def _doc(db, task):
    return await db[BACKGROUND_ACTIVITY].find_one({"_id": task}) or {}


async def test_an_email_cycle_records_its_phases_then_ends_idle(
    session_factory, mongo_db, monkeypatch
):
    seen: list[str | None] = []
    deliver = email_sync.deliver_outbox

    async def watch_deliver(*args, **kwargs):
        seen.append((await _doc(mongo_db, background_activity.EMAIL)).get("phase"))
        return await deliver(*args, **kwargs)

    inbound = email_sync.sync_inbound

    async def watch_inbound(*args, **kwargs):
        seen.append((await _doc(mongo_db, background_activity.EMAIL)).get("phase"))
        return await inbound(*args, **kwargs)

    monkeypatch.setattr(email_sync, "sync_inbound", watch_inbound)
    monkeypatch.setattr(email_sync, "deliver_outbox", watch_deliver)
    await email_sync.run_email_cycle(session_factory, mongo_db, FakeEmailClient(), settings())
    assert seen == ["receiving", "sending"]
    doc = await _doc(mongo_db, background_activity.EMAIL)
    assert doc["phase"] is None and doc["finished_at"] is not None


async def test_a_mailbox_failure_still_ends_the_phase(session_factory, mongo_db, monkeypatch):
    async def broken(*args, **kwargs):
        raise RuntimeError("panne")

    monkeypatch.setattr(email_sync, "sync_inbound", broken)
    with contextlib.suppress(RuntimeError):
        await email_sync.run_email_cycle(session_factory, mongo_db, FakeEmailClient(), settings())
    assert (await _doc(mongo_db, background_activity.EMAIL))["phase"] is None


async def test_running_follow_ups_are_counted_then_cleared(session_factory, mongo_db, monkeypatch):
    """Une relance échue : « 1 en cours » pendant l'exécution, remis à zéro après (D-56)."""
    async with session_factory() as s:
        prospect = Prospect(first_name="Léa", email="lea@example.com")
        s.add(prospect)
        await s.flush()
        s.add(FollowUp(prospect_id=prospect.id, scheduled_at=WEDNESDAY - timedelta(hours=1)))
        await s.commit()
    during: list[int] = []

    async def fake_execute(due, summary, *args, **kwargs):
        during.append((await _doc(mongo_db, background_activity.FOLLOW_UPS))["running"])
        summary.executed = len(due)

    monkeypatch.setattr(auto, "_execute_due", fake_execute)
    summary = await auto.run_due_follow_ups(
        session_factory, mongo_db, llm=None, calendar=None, knowledge=None,
        settings=settings(), now=WEDNESDAY,
    )  # fmt: skip
    assert during == [1] and summary.executed == 1
    doc = await _doc(mongo_db, background_activity.FOLLOW_UPS)
    assert doc["running"] == 0 and doc["last_executed"] == 1


async def test_an_interrupted_pass_is_not_shown_as_running(mongo_db):
    old = datetime.now(UTC) - timedelta(minutes=30)
    await mongo_db[BACKGROUND_ACTIVITY].insert_one(
        {"_id": "email", "phase": "receiving", "updated_at": old}
    )
    await mongo_db[BACKGROUND_ACTIVITY].insert_one(
        {"_id": "follow_ups", "running": 4, "updated_at": old}
    )
    data = await background_activity.snapshot(
        mongo_db, poll_seconds=60, email_enabled=True, email_state={}, outbox={}
    )
    assert data["email"]["phase"] is None and data["follow_ups"]["running"] == 0


async def test_the_next_pass_follows_the_last_one_and_a_failure_is_a_flag_only(mongo_db):
    last = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    data = await background_activity.snapshot(
        mongo_db,
        poll_seconds=60,
        email_enabled=True,
        email_state={"last_run_at": last, "last_error": "réception : mot de passe refusé"},
        outbox={"not_sent": 2, "sending": 1, "sent": 40},
    )
    assert data["email"]["next_run_at"] == last + timedelta(seconds=60)
    assert data["email"]["failed"] is True and "mot de passe" not in str(data)
    assert data["outbox"] == {"waiting": 2, "sending": 1}


async def test_api_background_counts_only_what_each_role_may_see(make_client, mongo_db):
    """Administrateur et observateur : toute l'équipe, comme ailleurs. Conseiller : seulement ses
    prospects (SEC-006) ; ici aucun, donc zéro. Jamais de nom ni de contenu."""
    await mongo_db[conversations.COLLECTION].insert_one(
        {
            "_id": "c-bg",
            "channel": "email",
            "prospect_id": 1,
            "messages": [
                {"id": "m1", "content": "Bonjour", "metadata": {"delivery": "not_sent"}},
                {"id": "m2", "content": "Suite", "metadata": {"delivery": "sending"}},
            ],
        }
    )
    await background_activity.follow_ups_started(mongo_db, [1, 2])
    for role in (UserRole.ADMIN, UserRole.VIEWER):
        everything = (await (await make_client(role)).get(f"{API}/agent/background")).json()
        assert everything["outbox"] == {"waiting": 1, "sending": 1}, role
        assert everything["follow_ups"]["running"] == 2, role
    response = await (await make_client(UserRole.ADVISOR)).get(f"{API}/agent/background")
    assert response.status_code == 200
    body = response.json()
    assert body["outbox"] == {"waiting": 0, "sending": 0} and body["follow_ups"]["running"] == 0
    assert "Bonjour" not in response.text and "prospect" not in response.text


async def test_running_follow_ups_are_limited_to_visible_prospects(mongo_db):
    await background_activity.follow_ups_started(mongo_db, [1, 2, 3])
    data = await background_activity.snapshot(
        mongo_db, poll_seconds=60, email_enabled=True, email_state={}, outbox={}, visible=[2, 9]
    )
    assert data["follow_ups"]["running"] == 1
