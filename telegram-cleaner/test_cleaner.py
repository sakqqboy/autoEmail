import asyncio
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace as NS
import unittest
from unittest.mock import AsyncMock, patch

from telethon import errors, types
from cleaner import (ChatPlan, Cleaner, Plan, day_window, eligible, message_removed, saved_command)

UTC = timezone.utc
DAY = date(2026, 10, 25)
START = datetime(2026, 10, 24, 17, tzinfo=UTC)
END = START + timedelta(days=1)
ME = 1001


def msg(mid=1, peer=2002, sender=ME, outgoing=True, stamp=None, action=None):
    return NS(id=mid, peer_id=types.PeerUser(peer), sender_id=sender, out=outgoing,
              date=stamp or START + timedelta(hours=5), action=action)


class RulesTests(unittest.TestCase):
    def test_thai_day_has_correct_utc_boundaries(self):
        self.assertEqual(day_window(DAY, END + timedelta(hours=2)), (START, END))

    def test_today_is_capped_at_scan_start(self):
        now = START + timedelta(hours=3)
        self.assertEqual(day_window(DAY, now), (START, now))

    def test_future_or_naive_time_is_rejected(self):
        for now in [START - timedelta(seconds=1), START, datetime(2026, 10, 25)]:
            with self.assertRaises(ValueError):
                day_window(DAY, now)

    def test_half_open_date_boundaries(self):
        for stamp, expected in [(START - timedelta(microseconds=1), False),
                                (START, True), (END - timedelta(microseconds=1), True),
                                (END, False)]:
            self.assertEqual(eligible(msg(stamp=stamp), ME, 2002, START, END), expected)

    def test_never_deletes_incoming_other_sender_wrong_peer_or_service(self):
        for message in [None, msg(outgoing=False), msg(sender=9999),
                        msg(peer=3003), msg(action=object())]:
            self.assertFalse(eligible(message, ME, 2002, START, END))

    def test_only_self_saved_messages_commands(self):
        base = dict(out=True, sender_id=ME, chat_id=ME, fwd_from=None,
                    via_bot_id=None, raw_text="/delete_today")
        self.assertEqual(saved_command(NS(**base), ME), "delete")
        for field, val in [("out", False), ("sender_id", 9999), ("chat_id", 2002),
                           ("fwd_from", object()), ("via_bot_id", 22),
                           ("raw_text", "/delete_today extra")]:
            changed = {**base, field: val}
            self.assertIsNone(saved_command(NS(**changed), ME))
        self.assertEqual(saved_command(NS(**{**base, "raw_text": "/clean_preview"}), ME), "preview")

    def test_clear_history_marker_is_not_remaining_content(self):
        marker = msg(action=types.MessageActionHistoryClear())
        self.assertTrue(message_removed(marker))
        self.assertFalse(eligible(marker, ME, 2002, START, END))
        self.assertFalse(message_removed(msg(action=object())))


class FakeClient:
    def __init__(self, messages, account=ME):
        self.messages = {(2002, m.id): m for m in messages}
        self.account = account
        self.deleted = []
        self.forbidden = set()
        self.keep = set()
        self.bad_peers = set()
        self.dialog_options = None
        self.message_options = []

    async def get_me(self):
        return NS(id=self.account, bot=False)

    async def get_input_entity(self, peer):
        if peer in self.bad_peers:
            raise ValueError("Inaccessible peer")
        return peer

    async def get_messages(self, peer, ids):
        return [self.messages.get((peer, mid)) for mid in ids]

    async def delete_messages(self, peer, ids, revoke):
        if any(mid in self.forbidden for mid in ids):
            raise errors.MessageDeleteForbiddenError(request=None)
        self.deleted.append((peer, list(ids), revoke))
        for mid in ids:
            if mid not in self.keep:
                self.messages.pop((peer, mid), None)

    async def iter_dialogs(self, **options):
        self.dialog_options = options
        for peer in [2002, 3003]:
            yield NS(id=peer, name=str(peer), input_entity=peer,
                     message=NS(date=START + timedelta(hours=7)))
        yield NS(id=4004, name="Yesterday", input_entity=4004,
                 message=NS(date=START - timedelta(seconds=1)))

    async def iter_messages(self, peer, **options):
        self.message_options.append((peer, options))
        for (p, _), message in sorted(self.messages.items(), reverse=True):
            if p == peer:
                yield message


class OperationsTests(unittest.IsolatedAsyncioTestCase):
    def plan(self, ids):
        return Plan(ME, DAY.isoformat(), START, END, [ChatPlan(2002, "Test", ids)])

    async def test_scan_uses_sender_filter_and_all_folders(self):
        client = FakeClient([msg(1), msg(2, sender=9999), msg(3, outgoing=False)])
        cleaner = Cleaner(client, ME, lambda _: None)
        plan = await cleaner.scan(DAY)
        self.assertEqual(plan.count, 1)
        self.assertEqual(plan.chats[0].ids, [1])
        self.assertEqual(client.dialog_options, {"ignore_migrated": True})
        self.assertTrue(all(options["from_user"] == ME for _, options in client.message_options))
        self.assertNotIn(4004, [peer for peer, _ in client.message_options])

    async def test_revalidates_before_deleting_and_always_revokes(self):
        client = FakeClient([msg(1), msg(2, outgoing=False), msg(3, peer=3003),
                             msg(4, stamp=START - timedelta(seconds=1)), msg(5, sender=9999)])
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1, 2, 3, 4, 5, 6]))
        self.assertEqual(client.deleted, [(2002, [1], True)])
        self.assertEqual(result.deleted, 1)
        self.assertEqual(result.rejected, 4)
        self.assertEqual(result.already_gone, 1)

    async def test_chunks_at_100_and_verifies_removal(self):
        client = FakeClient([msg(i) for i in range(1, 206)])
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan(list(range(1, 206))))
        self.assertEqual([len(ids) for _, ids, _ in client.deleted], [100, 100, 5])
        self.assertEqual(result.deleted, 205)

    async def test_undeletable_message_does_not_block_other_messages(self):
        client = FakeClient([msg(1), msg(2), msg(3)])
        client.forbidden.add(2)
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1, 2, 3]))
        self.assertEqual(result.deleted, 2)
        self.assertEqual(result.failed[0]["ids"], [2])
        self.assertTrue(all(revoke for _, _, revoke in client.deleted))

    async def test_does_not_claim_success_if_server_keeps_message(self):
        client = FakeClient([msg(1)])
        client.keep.add(1)
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1]))
        self.assertEqual(result.deleted, 0)
        self.assertEqual(result.failed[0]["error"], "StillPresentAfterDelete")

    async def test_replaced_message_counts_as_deleted_content(self):
        client = FakeClient([msg(1)])
        async def replace(peer, ids, revoke):
            self.assertTrue(revoke)
            for mid in ids:
                client.messages[(peer, mid)].action = types.MessageActionHistoryClear()
        client.delete_messages = replace
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1]))
        self.assertEqual(result.deleted, 1)
        self.assertEqual(result.failed, [])

    async def test_wrong_account_cannot_delete(self):
        client = FakeClient([msg(1)], account=9999)
        with self.assertRaises(RuntimeError):
            await Cleaner(client, ME, lambda _: None).delete(self.plan([1]))
        self.assertEqual(client.deleted, [])

    async def test_inaccessible_peer_is_reported(self):
        client = FakeClient([msg(1)])
        client.bad_peers.add(2002)
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1]))
        self.assertEqual(result.deleted, 0)
        self.assertEqual(len(result.failed), 1)

    async def test_long_flood_wait_stops_without_deleting(self):
        client = FakeClient([msg(1)])
        async def blocked(*args, **kwargs):
            raise errors.FloodWaitError(request=None, capture=120)
        client.delete_messages = blocked
        result = await Cleaner(client, ME, lambda _: None).delete(self.plan([1]))
        self.assertTrue(result.stopped)
        self.assertEqual(result.deleted, 0)

    async def test_iterator_resumes_same_position_after_short_flood_wait(self):
        class RateLimitedIterator:
            def __init__(self):
                self.calls = 0
            def __aiter__(self):
                return self
            async def __anext__(self):
                self.calls += 1
                if self.calls == 1:
                    return "first"
                if self.calls == 2:
                    raise errors.FloodWaitError(request=None, capture=1)
                if self.calls == 3:
                    return "second"
                raise StopAsyncIteration
        cleaner = Cleaner(FakeClient([]), ME, lambda _: None)
        source = RateLimitedIterator()
        with patch("cleaner.asyncio.sleep", new_callable=AsyncMock):
            values = [value async for value in cleaner.iterate(source)]
        self.assertEqual(values, ["first", "second"])
        self.assertEqual(source.calls, 4)


if __name__ == "__main__":
    unittest.main()
