"""Annuler et clôturer un rendez-vous depuis la console (décision D-60)."""

from datetime import UTC, datetime, timedelta

from app.api.dependencies import get_calendar
from app.graph.ports import CalendarError, CalendarNotConfiguredError, Slot
from app.main import app
from app.models import Appointment, CampaignProspect
from app.models.enums import AppointmentStatus, ConversionStage, UserRole
from sqlalchemy import select

from .test_agent_workflow import conversation, lead
from .test_agent_workflow import env as env  # noqa: F401  (fixture)

API = "/api/v1"


class Agenda:
    """Agenda du conseiller : créneaux libres, suppressions et déplacements reçus, ou panne."""

    def __init__(self, error=None, notes=(), slots=()):
        self.error, self.notes, self.cancelled = error, list(notes), []
        self.slots, self.moved = list(slots), []

    async def get_available_slots(self, count, *, advisor_email=None, advisor_id=None):
        return self.slots[:count]

    async def move_event(self, event_id, slot, *, zoom_meeting_id=None, **_):
        if self.error:
            raise self.error
        self.moved.append((event_id, zoom_meeting_id, slot.start))
        return self.notes

    async def cancel_event(
        self, event_id, *, zoom_meeting_id=None, advisor_email=None, advisor_id=None
    ):
        if self.error:
            raise self.error
        self.cancelled.append((event_id, zoom_meeting_id))
        return self.notes


def use(agenda):
    app.dependency_overrides[get_calendar] = lambda: agenda
    return agenda


async def book(session_factory, pid, *, start, minutes=30):
    async with session_factory() as s:
        appointment = Appointment(
            prospect_id=pid,
            calendar_event_id=f"evt-{start.isoformat()}",
            zoom_meeting_id=f"zoom-{start.isoformat()}",
            meeting_url="https://zoom.us/j/42",
            start_at=start,
            end_at=start + timedelta(minutes=minutes),
            status=AppointmentStatus.SCHEDULED,
        )
        s.add(appointment)
        await s.commit()
        return appointment.id


async def messages(client, cid, mode):
    return [
        m
        for m in (await conversation(client, cid))["messages"]
        if (m.get("metadata") or {}).get("mode") == mode
    ]


def later(hours=48):
    return datetime.now(UTC).replace(microsecond=0) + timedelta(hours=hours)


async def test_cancelling_removes_the_event_and_tells_the_prospect(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    start = later()
    aid = await book(session_factory, pid, start=start)
    agenda = use(Agenda())

    response = await client.post(
        f"{API}/appointments/{aid}/cancel", json={"reason": "Conseiller indisponible"}
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["prospect_notified"] is True and body["notes"] == []
    assert body["appointment"]["status"] == "cancelled"
    assert body["appointment"]["status_reason"] == "Conseiller indisponible"
    assert body["appointment"]["status_changed_by_name"] == "admin-user"
    assert agenda.cancelled == [(f"evt-{start.isoformat()}", f"zoom-{start.isoformat()}")]
    [message] = await messages(client, cid, "appointment_cancelled")
    assert message["metadata"]["delivery"] == "not_sent"  # part sans brouillon, comme le rappel
    assert message["content"].startswith("Bonjour Jean,")
    assert "est annulé" in message["content"]
    assert "il suffit de répondre à ce message" in message["content"]
    # Deux clics, ou deux conseillers : la seconde annulation est refusée.
    again = await client.post(f"{API}/appointments/{aid}/cancel", json={"reason": "Doublon"})
    assert again.status_code == 409


async def test_when_the_calendar_refuses_nothing_changes(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later())
    use(Agenda(error=CalendarError("Google Calendar : suppression refusée (403)")))

    response = await client.post(f"{API}/appointments/{aid}/cancel", json={"reason": "Test"})

    assert response.status_code == 502
    assert "rien n'a changé" in response.json()["detail"]
    async with session_factory() as s:
        assert (await s.get(Appointment, aid)).status is AppointmentStatus.SCHEDULED
    assert await messages(client, cid, "appointment_cancelled") == []


async def test_without_a_connected_calendar_the_cancellation_says_what_is_left_to_do(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, _ = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later())
    use(Agenda(error=CalendarNotConfiguredError("Agenda non branché")))

    body = (await client.post(f"{API}/appointments/{aid}/cancel", json={"reason": "Annulé"})).json()

    assert body["appointment"]["status"] == "cancelled"
    assert any("à supprimer à la main" in note for note in body["notes"])


async def test_a_reason_is_required_and_only_upcoming_meetings_are_cancelled(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, _ = await lead(client, text=None)
    upcoming = await book(session_factory, pid, start=later())
    past = await book(session_factory, pid, start=later(-3))
    use(Agenda())

    blank = await client.post(f"{API}/appointments/{upcoming}/cancel", json={"reason": "  "})
    assert blank.status_code == 422
    over = await client.post(f"{API}/appointments/{past}/cancel", json={"reason": "Trop tard"})
    assert over.status_code == 409
    assert "indiquez plutôt s'il a eu lieu" in over.json()["detail"]
    early = await client.post(f"{API}/appointments/{upcoming}/close", json={"outcome": "done"})
    assert early.status_code == 422


async def test_a_meeting_done_moves_the_journey_to_meeting_done(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later(-3))
    async with session_factory() as s:
        membership = await s.scalar(
            select(CampaignProspect).where(CampaignProspect.prospect_id == pid)
        )
        membership.conversion_stage = ConversionStage.MEETING_SCHEDULED
        await s.commit()

    response = await client.post(f"{API}/appointments/{aid}/close", json={"outcome": "done"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["appointment"]["status"] == "done"
    assert body["prospect_notified"] is False
    async with session_factory() as s:
        membership = await s.scalar(
            select(CampaignProspect).where(CampaignProspect.prospect_id == pid)
        )
        assert membership.conversion_stage is ConversionStage.MEETING_DONE
    assert await messages(client, cid, "appointment_missed") == []


async def test_a_missed_meeting_offers_another_one_unless_unticked(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    first = await book(session_factory, pid, start=later(-30))
    second = await book(session_factory, pid, start=later(-3))

    body = (
        await client.post(
            f"{API}/appointments/{first}/close",
            json={"outcome": "no_show", "reason": "Pas de connexion"},
        )
    ).json()
    assert body["appointment"]["status"] == "no_show"
    assert body["appointment"]["status_reason"] == "Pas de connexion"
    assert body["prospect_notified"] is True
    [message] = await messages(client, cid, "appointment_missed")
    assert "Nous ne vous avons pas vu au rendez-vous prévu" in message["content"]

    quiet = (
        await client.post(
            f"{API}/appointments/{second}/close",
            json={"outcome": "no_show", "notify_prospect": False},
        )
    ).json()
    assert quiet["prospect_notified"] is False
    assert len(await messages(client, cid, "appointment_missed")) == 1


async def test_only_the_prospects_advisor_or_an_admin_can_act(
    client,
    make_client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, _ = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later())
    use(Agenda())
    viewer = await make_client(UserRole.VIEWER)
    advisor = await make_client(UserRole.ADVISOR)  # sans prospect dans son périmètre

    denied = await viewer.post(f"{API}/appointments/{aid}/cancel", json={"reason": "Non"})
    assert denied.status_code == 403
    hidden = await advisor.post(f"{API}/appointments/{aid}/cancel", json={"reason": "Non"})
    assert hidden.status_code == 404


async def test_a_finished_meeting_waits_in_the_work_queue_until_closed(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later(-3))
    await book(session_factory, pid, start=later())  # à venir : rien à clôturer

    queue = (await client.get(f"{API}/todo", params={"kind": "appointment"})).json()
    assert queue["counts"]["appointment"] == 1
    [item] = queue["items"]
    assert item["id"] == f"appointment:{aid}"
    assert item["title"] == "Rendez-vous à clôturer"
    assert item["conversation_id"] == cid
    assert item["appointment"]["id"] == aid
    assert item["prospect"]["id"] == pid
    single = await client.get(f"{API}/todo/item", params={"id": f"appointment:{aid}"})
    assert single.status_code == 200 and single.json()["appointment"]["id"] == aid

    await client.post(f"{API}/appointments/{aid}/close", json={"outcome": "done"})

    after = (await client.get(f"{API}/todo")).json()
    assert "appointment" not in after["counts"]
    gone = await client.get(f"{API}/todo/item", params={"id": f"appointment:{aid}"})
    assert gone.status_code == 404


def free(start, minutes=30):
    return Slot(f"s-{start.isoformat()}", start, start + timedelta(minutes=minutes), "Europe/Paris")


async def test_moving_offers_free_slots_and_tells_the_prospect_the_new_time(
    client,
    env,
    session_factory,
    mongo_db,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    start = later(30)
    aid = await book(session_factory, pid, start=start)
    # Le rappel de la veille était déjà réclamé : il repartira pour la nouvelle heure.
    await mongo_db["appointment_reminders"].insert_one({"_id": f"{aid}:24h", "appointment_id": aid})
    target = (later(72)).replace(hour=9, minute=0)
    agenda = use(Agenda(slots=[free(target), free(target + timedelta(hours=1))]))

    slots = (await client.get(f"{API}/appointments/{aid}/slots")).json()
    assert len(slots["items"]) == 2 and slots["timezone"]
    assert datetime.fromisoformat(slots["items"][0]["start_at"].replace("Z", "+00:00")) == target

    response = await client.post(
        f"{API}/appointments/{aid}/reschedule",
        json={
            "start_at": target.isoformat(),
            "end_at": (target + timedelta(minutes=30)).isoformat(),
            "reason": "Demande du prospect",
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["prospect_notified"] is True
    assert body["appointment"]["status"] == "scheduled"
    assert body["appointment"]["status_reason"] == "Déplacé : Demande du prospect"
    assert agenda.moved == [(f"evt-{start.isoformat()}", f"zoom-{start.isoformat()}", target)]
    async with session_factory() as s:
        moved = await s.get(Appointment, aid)
        assert moved.start_at.replace(tzinfo=UTC) == target
    assert await mongo_db["appointment_reminders"].find_one({"_id": f"{aid}:24h"}) is None
    [message] = await messages(client, cid, "appointment_moved")
    assert "est déplacé : il aura lieu" in message["content"]
    assert "Le lien de connexion ne change pas : https://zoom.us/j/42" in message["content"]
    assert message["metadata"]["delivery"] == "not_sent"


async def test_a_slot_that_is_no_longer_free_is_refused(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, cid = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later(30))
    taken = later(72)
    agenda = use(Agenda(slots=[free(taken + timedelta(hours=2))]))

    response = await client.post(
        f"{API}/appointments/{aid}/reschedule",
        json={"start_at": taken.isoformat(), "end_at": (taken + timedelta(minutes=30)).isoformat()},
    )

    assert response.status_code == 409
    assert "n'est plus libre" in response.json()["detail"]
    assert agenda.moved == []
    assert await messages(client, cid, "appointment_moved") == []


async def test_when_the_calendar_refuses_the_move_nothing_changes(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, _ = await lead(client, text=None)
    start = later(30)
    aid = await book(session_factory, pid, start=start)
    target = later(72)
    use(Agenda(slots=[free(target)], error=CalendarError("Créneau pris entre-temps")))

    response = await client.post(
        f"{API}/appointments/{aid}/reschedule",
        json={
            "start_at": target.isoformat(),
            "end_at": (target + timedelta(minutes=30)).isoformat(),
        },
    )

    assert response.status_code == 502
    async with session_factory() as s:
        assert (await s.get(Appointment, aid)).start_at.replace(tzinfo=UTC) == start


async def test_a_started_meeting_cannot_be_moved(
    client,
    env,
    session_factory,  # noqa: F811
):
    pid, _, _ = await lead(client, text=None)
    aid = await book(session_factory, pid, start=later(-0.25), minutes=60)
    use(Agenda(slots=[free(later(72))]))
    response = await client.get(f"{API}/appointments/{aid}/slots")
    assert response.status_code == 409
    assert "a commencé" in response.json()["detail"]
