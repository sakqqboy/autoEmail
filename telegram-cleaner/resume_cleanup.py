"""Resume an already-authorized local Cleaner session. Never starts login."""
import argparse
import asyncio
from dataclasses import asdict
from datetime import date, datetime
import json
import os
from pathlib import Path
import re

from telethon import TelegramClient
from cleaner import BANGKOK, ChatPlan, Cleaner, Plan, message_removed, save_report
from session_lock import SessionLock

DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "TelegramTodayCleaner"


def status(**values):
    state = {"updated_at": datetime.now(BANGKOK).isoformat(), **values}
    temp = DATA / "worker-status.tmp"
    temp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    temp.replace(DATA / "worker-status.json")


async def main(args):
    if not (DATA / "account.session").is_file():
        raise RuntimeError("Sign in through the desktop app first")
    lock = SessionLock(DATA)
    # API hash is used only to authorize a NEW session. This runner exclusively
    # reuses our app's authorized session and never calls sign_in/send_code.
    client = TelegramClient(str(DATA / "account"), args.api_id, "existing-session-only",
                            device_model="Telegram Today Cleaner", app_version="1.0",
                            receive_updates=False, flood_sleep_threshold=0, request_retries=2)
    found_chats = found_messages = 0

    def log(line):
        nonlocal found_chats, found_messages
        match = re.match(r"Found (\d+) messages:", line)
        if match:
            found_chats += 1
            found_messages += int(match.group(1))
            status(phase="scanning", found_messages=found_messages, found_chats=found_chats)
            if found_chats % 10 == 0:
                print(f"SCAN messages={found_messages} chats={found_chats}", flush=True)
        elif line.startswith("Deleted "):
            status(phase="deleting", progress=line)
            print(line, flush=True)
        elif "pause" in line:
            status(phase="waiting", detail=line, found_messages=found_messages, found_chats=found_chats)
            print(line, flush=True)
        else:
            print(line, flush=True)

    try:
        await client.connect()
        if not await client.is_user_authorized():
            raise RuntimeError("Existing session is no longer authorized; use the desktop app")
        me = await client.get_me()
        if me.bot or me.id != args.account_id:
            raise RuntimeError("The existing session is not the expected user account")
        (DATA / "client.json").write_text(json.dumps({"api_id": args.api_id, "account_id": me.id}), encoding="utf-8")
        day = date.fromisoformat(args.date)
        if day != datetime.now(BANGKOK).date():
            raise ValueError("This runner only cleans the current Thai date")
        cleaner = Cleaner(client, me.id, log)
        if args.verify_report:
            previous = json.loads(Path(args.verify_report).read_text(encoding="utf-8"))
            raw = previous["plan"]
            if raw["account_id"] != me.id or raw["day"] != day.isoformat():
                raise ValueError("Verification report does not match the current account and day")
            checked = removed = 0
            remaining, verification_errors = [], []
            for chat in raw["chats"]:
                try:
                    entity = await cleaner.request(lambda: client.get_input_entity(chat["peer_id"]))
                    for offset in range(0, len(chat["ids"]), 100):
                        ids = chat["ids"][offset:offset + 100]
                        messages = await cleaner.request(lambda: client.get_messages(entity, ids=ids))
                        if len(messages) != len(ids):
                            raise ValueError("Unexpected verification response length")
                        for mid, message in zip(ids, messages):
                            checked += 1
                            if message_removed(message):
                                removed += 1
                            else:
                                remaining.append({"peer_id": chat["peer_id"], "id": mid})
                except Exception as exc:
                    verification_errors.append({"peer_id": chat["peer_id"], "error": type(exc).__name__})
            verification = {"phase": "verified", "day": raw["day"], "cutoff": raw["end"],
                            "planned": sum(len(c["ids"]) for c in raw["chats"]),
                            "chats": len(raw["chats"]), "checked": checked, "removed": removed,
                            "remaining": remaining, "errors": verification_errors,
                            "source_report": str(args.verify_report)}
            path = DATA / "reports" / ("verification-" + datetime.now(BANGKOK).strftime("%Y%m%dT%H%M%S") + ".json")
            path.write_text(json.dumps(verification, indent=2), encoding="utf-8")
            status(**verification, report=str(path))
            print(json.dumps({**verification, "report": str(path)}), flush=True)
            return
        if args.retry_report:
            previous = json.loads(Path(args.retry_report).read_text(encoding="utf-8"))
            raw = previous["plan"]
            if raw["account_id"] != me.id or raw["day"] != day.isoformat():
                raise ValueError("Retry report does not match the current account and day")
            failures = {}
            for failure in previous["result"]["failed"]:
                failures.setdefault(failure["peer_id"], set()).update(failure["ids"])
            chats = [ChatPlan(c["peer_id"], c["title"],
                              [mid for mid in c["ids"] if mid in failures.get(c["peer_id"], set())])
                     for c in raw["chats"]]
            plan = Plan(me.id, raw["day"], datetime.fromisoformat(raw["start"]),
                        datetime.fromisoformat(raw["end"]), [c for c in chats if c.ids], raw["scan_errors"])
        else:
            status(phase="scanning", found_messages=0, found_chats=0)
            plan = await cleaner.scan(day)
        report = save_report(DATA / "reports", plan)
        print(f"PLAN messages={plan.count} chats={len(plan.chats)} scan_errors={len(plan.scan_errors)}", flush=True)
        if args.delete:
            result = await cleaner.delete(plan)
            report = save_report(DATA / "reports", plan, result)
            status(phase="complete" if not result.stopped else "stopped", result=asdict(result),
                   scan_errors=plan.scan_errors, report=str(report))
            print(json.dumps({"result": asdict(result), "scan_errors": plan.scan_errors,
                              "report": str(report)}), flush=True)
        else:
            status(phase="preview", count=plan.count, chats=len(plan.chats), report=str(report))
    except Exception as exc:
        status(phase="error", error=type(exc).__name__)
        print("ERROR " + type(exc).__name__, flush=True)
        raise
    finally:
        await client.disconnect()
        lock.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-id", required=True, type=int)
    parser.add_argument("--account-id", required=True, type=int)
    parser.add_argument("--date", default=datetime.now(BANGKOK).date().isoformat())
    parser.add_argument("--delete", action="store_true")
    parser.add_argument("--retry-report", help="Recheck/retry only failed IDs from a local report")
    parser.add_argument("--verify-report", help="Read-only verification of every ID from a local plan")
    asyncio.run(main(parser.parse_args()))
