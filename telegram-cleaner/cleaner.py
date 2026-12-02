"""Account-owned Telegram cleanup. No BotFather token or imported sessions."""
from __future__ import annotations

import asyncio
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, time, timedelta, timezone
import json
from pathlib import Path
from typing import Any, Callable

from telethon import errors, types, utils

BANGKOK = timezone(timedelta(hours=7), "Asia/Bangkok")
UTC = timezone.utc


def message_removed(message) -> bool:
    # Telegram can replace the last deleted message with this service marker.
    return (message is None or getattr(message, "date", None) is None
            or isinstance(getattr(message, "action", None), types.MessageActionHistoryClear))


def day_window(day: date, now: datetime | None = None):
    """Half-open [Thai midnight, next midnight), capped at the scan start."""
    now = now or datetime.now(UTC)
    if now.tzinfo is None:
        raise ValueError("An aware datetime is required")
    start = datetime.combine(day, time.min, BANGKOK).astimezone(UTC)
    end = min(start + timedelta(days=1), now.astimezone(UTC))
    if end <= start:
        raise ValueError("The selected day has not started in Thailand")
    return start, end


def eligible(message, account_id: int, peer_id: int, start, end) -> bool:
    """Check ownership, chat and date again immediately before deleting."""
    if message is None or getattr(message, "action", None) is not None:
        return False
    stamp = getattr(message, "date", None)
    if stamp is None or stamp.tzinfo is None:
        return False
    try:
        actual_peer = utils.get_peer_id(message.peer_id)
    except (TypeError, ValueError, AttributeError):
        return False
    return bool(
        message.out
        and message.sender_id == account_id
        and actual_peer == peer_id
        and start <= stamp.astimezone(UTC) < end
    )


def saved_command(message, account_id: int) -> str | None:
    """Never accept commands from other chats, forwards or inline bots."""
    if (
        not getattr(message, "out", False)
        or getattr(message, "sender_id", None) != account_id
        or getattr(message, "chat_id", None) != account_id
        or getattr(message, "fwd_from", None) is not None
        or getattr(message, "via_bot_id", None) is not None
    ):
        return None
    command = (getattr(message, "raw_text", "") or "").strip()
    return {"/clean_preview": "preview", "/delete_today": "delete"}.get(command)


@dataclass
class ChatPlan:
    peer_id: int
    title: str
    ids: list[int] = field(default_factory=list)


@dataclass
class Plan:
    account_id: int
    day: str
    start: datetime
    end: datetime
    chats: list[ChatPlan] = field(default_factory=list)
    scan_errors: list[dict] = field(default_factory=list)

    @property
    def count(self):
        return sum(len(chat.ids) for chat in self.chats)


@dataclass
class Result:
    requested: int
    deleted: int = 0
    already_gone: int = 0
    rejected: int = 0
    failed: list[dict] = field(default_factory=list)
    stopped: bool = False


class CleanupStopped(Exception):
    pass


class Cleaner:
    def __init__(self, client, account_id: int, log: Callable[[str], Any] = print,
                 cancelled: Callable[[], bool] = lambda: False):
        self.client, self.account_id = client, account_id
        self.log, self.cancelled = log, cancelled

    def check_cancel(self):
        if self.cancelled():
            raise CleanupStopped("Stopped by user")

    async def request(self, operation):
        for attempt in range(3):
            self.check_cancel()
            try:
                return await operation()
            except errors.FloodWaitError as exc:
                if exc.seconds > 60 or attempt == 2:
                    raise
                self.log(f"Telegram requests a {exc.seconds}s pause")
                for _ in range(exc.seconds + 1):
                    self.check_cancel()
                    await asyncio.sleep(1)
        raise RuntimeError("Retry limit reached")

    async def verify_account(self):
        me = await self.request(lambda: self.client.get_me())
        if me is None or me.id != self.account_id or getattr(me, "bot", False):
            raise RuntimeError("Account changed or is a BotFather bot; cleanup stopped")

    async def iterate(self, source):
        """Retry the same page after FloodWait, preserving iterator offsets."""
        iterator = aiter(source)
        while True:
            try:
                item = await self.request(lambda: anext(iterator))
            except StopAsyncIteration:
                return
            yield item

    async def scan(self, day: date) -> Plan:
        await self.verify_account()
        start, end = day_window(day)
        plan = Plan(self.account_id, day.isoformat(), start, end)
        # All folders, including Archive. Each dialog is searched on the server
        # with from_user=self; no incoming chat history is downloaded en masse.
        async for dialog in self.iterate(self.client.iter_dialogs(ignore_migrated=True)):
            self.check_cancel()
            latest = getattr(getattr(dialog, "message", None), "date", None)
            if latest is not None and latest < start:
                continue
            peer_id = dialog.id
            title = str(dialog.name or peer_id)
            entry = ChatPlan(peer_id, title)
            try:
                async for msg in self.iterate(self.client.iter_messages(
                    dialog.input_entity, from_user=self.account_id,
                    offset_date=end, limit=None, wait_time=1,
                )):
                    self.check_cancel()
                    if msg.date is not None and msg.date < start:
                        break
                    if eligible(msg, self.account_id, peer_id, start, end):
                        entry.ids.append(msg.id)
                entry.ids = sorted(set(entry.ids))
                if entry.ids:
                    plan.chats.append(entry)
                    self.log(f"Found {len(entry.ids)} messages: {title}")
            except CleanupStopped:
                raise
            except errors.FloodWaitError:
                # Do not silently treat an incomplete, rate-limited scan as complete.
                raise
            except (errors.RPCError, ValueError) as exc:
                plan.scan_errors.append({"peer_id": peer_id, "error": type(exc).__name__})
                self.log(f"Could not scan {title}: {type(exc).__name__}")
        return plan

    async def delete(self, plan: Plan) -> Result:
        await self.verify_account()
        if plan.account_id != self.account_id:
            raise RuntimeError("This plan belongs to another account")
        expected_start, _ = day_window(date.fromisoformat(plan.day), plan.end)
        if plan.start != expected_start or not plan.start < plan.end <= plan.start + timedelta(days=1):
            raise ValueError("Invalid date window")
        result = Result(plan.count)
        try:
            for chat in plan.chats:
                try:
                    entity = await self.request(lambda: self.client.get_input_entity(chat.peer_id))
                except errors.FloodWaitError as exc:
                    result.stopped = True
                    result.failed.append({"peer_id": chat.peer_id, "ids": chat.ids,
                                          "error": f"FloodWaitError:{exc.seconds}s"})
                    return result
                except (errors.RPCError, ValueError) as exc:
                    result.failed.append({"peer_id": chat.peer_id, "ids": chat.ids,
                                          "error": type(exc).__name__})
                    continue
                for offset in range(0, len(chat.ids), 100):
                    self.check_cancel()
                    ids = chat.ids[offset:offset + 100]
                    try:
                        messages = await self.request(lambda: self.client.get_messages(entity, ids=ids))
                        valid = []
                        for msg in messages:
                            if message_removed(msg):
                                result.already_gone += 1
                            elif eligible(msg, self.account_id, chat.peer_id, plan.start, plan.end):
                                valid.append(msg.id)
                            else:
                                result.rejected += 1
                        if valid:
                            await self.delete_batch(entity, valid, chat.peer_id, result)
                    except errors.FloodWaitError as exc:
                        result.stopped = True
                        result.failed.append({"peer_id": chat.peer_id, "ids": ids,
                                              "error": f"FloodWaitError:{exc.seconds}s"})
                        return result
                    except errors.RPCError as exc:
                        result.failed.append({"peer_id": chat.peer_id, "ids": ids,
                                              "error": type(exc).__name__})
                    self.log(f"Deleted {result.deleted}/{result.requested}")
        except CleanupStopped:
            result.stopped = True
        return result

    async def delete_batch(self, entity, ids, peer_id, result):
        try:
            # Never fall back to revoke=False; request deletion for participants.
            await self.request(lambda: self.client.delete_messages(entity, ids, revoke=True))
            remaining = await self.request(lambda: self.client.get_messages(entity, ids=ids))
            remaining_ids = {m.id for m in remaining if not message_removed(m)}
            result.deleted += len(set(ids) - remaining_ids)
            if remaining_ids:
                result.failed.append({"peer_id": peer_id, "ids": sorted(remaining_ids),
                                      "error": "StillPresentAfterDelete"})
        except (errors.MessageDeleteForbiddenError, errors.MessageIdInvalidError):
            # Isolate an undeletable item instead of losing the rest of the batch.
            if len(ids) == 1:
                result.failed.append({"peer_id": peer_id, "ids": ids, "error": "DeleteForbidden"})
                return
            for mid in ids:
                await self.delete_batch(entity, [mid], peer_id, result)


def save_report(folder: Path, plan: Plan, result: Result | None = None) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    payload = {"plan": asdict(plan), "result": asdict(result) if result else None}
    # IDs and chat names only. No message bodies, OTPs, API hashes or sessions.
    path = folder / ("cleanup-" + datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
    path.write_text(json.dumps(payload, default=lambda x: x.isoformat(), ensure_ascii=False,
                               indent=2), encoding="utf-8")
    return path
