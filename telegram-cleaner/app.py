"""Local desktop UI + a Saved Messages-only userbot."""
from __future__ import annotations

import asyncio
from datetime import datetime
import os
import json
from pathlib import Path
import queue
import re
import threading
import tkinter as tk
from tkinter import font as tkfont, messagebox, scrolledtext, simpledialog, ttk

from telethon import TelegramClient, errors, events
from cleaner import BANGKOK, Cleaner, CleanupStopped, save_report, saved_command
from session_lock import SessionLock

DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "TelegramTodayCleaner"


class App:
    def __init__(self, root):
        self.root = root
        root.title("Telegram Today Cleaner — ตัวช่วยลบข้อความวันนี้")
        width = min(1100, root.winfo_screenwidth() - 60)
        height = min(900, root.winfo_screenheight() - 100)
        root.geometry(f"{width}x{height}")
        root.minsize(min(760, width), min(620, height))
        self.font_size = 16
        self.style = ttk.Style(root)
        self.custom_fonts = {}
        self.apply_font_size()
        self.events = queue.Queue()
        self.cancel = threading.Event()
        self.client = None
        self.session_lock = None
        self.cleaner = None
        self.busy = False
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()

        viewport = ttk.Frame(root)
        viewport.pack(fill="both", expand=True)
        self.canvas = tk.Canvas(viewport, highlightthickness=0)
        scrollbar = ttk.Scrollbar(viewport, orient="vertical", command=self.canvas.yview)
        scrollbar.pack(side="right", fill="y")
        self.canvas.pack(side="left", fill="both", expand=True)
        self.canvas.configure(yscrollcommand=scrollbar.set)
        frame = ttk.Frame(self.canvas, padding=22)
        content_id = self.canvas.create_window((0, 0), window=frame, anchor="nw")
        frame.bind("<Configure>", lambda _: self.canvas.configure(scrollregion=self.canvas.bbox("all")))
        self.canvas.bind("<Configure>", lambda event: self.resize_content(event.width, content_id))
        root.bind("<MouseWheel>", self.scroll_page)
        header = ttk.Frame(frame)
        header.pack(fill="x")
        ttk.Button(header, text="A+", width=3, command=lambda: self.change_font(2)).pack(side="right", padx=(6, 0))
        ttk.Button(header, text="A−", width=3, command=lambda: self.change_font(-2)).pack(side="right")
        self.heading = ttk.Label(header, text="ตัวช่วยลบข้อความวันนี้",
                                 font=("Tahoma", 24, "bold"))
        self.heading.pack(side="left", anchor="w")
        today = datetime.now(BANGKOK).date().isoformat()
        ttk.Label(frame, text=f"วันนี้: {today} • เขตเวลาไทย UTC+7 • บัญชีของคุณเท่านั้น").pack(anchor="w", pady=(5, 12))
        form = ttk.LabelFrame(frame, text="เข้าสู่ระบบบนเครื่องนี้", padding=10)
        form.pack(fill="x")
        self.api_id, self.api_hash, self.phone = tk.StringVar(), tk.StringVar(), tk.StringVar()
        for row, (label, variable, masked) in enumerate([
            ("API ID", self.api_id, False), ("API Hash", self.api_hash, True),
            ("เบอร์โทร เช่น +66…", self.phone, False),
        ]):
            ttk.Label(form, text=label).grid(row=row, column=0, sticky="w", padx=(0, 10), pady=4)
            ttk.Entry(form, textvariable=variable, show="•" if masked else "", width=32,
                      font="CleanerEntryFont").grid(
                row=row, column=1, sticky="ew", pady=4)
        form.columnconfigure(1, weight=1)
        self.login_button = ttk.Button(form, text="เข้าสู่ระบบ / รับรหัสจาก Telegram", command=self.login)
        self.login_button.grid(row=3, column=0, columnspan=2, sticky="ew", pady=(8, 0))
        self.status = tk.StringVar(value="กรอก API ID/API Hash จาก my.telegram.org แล้วเข้าสู่ระบบ")
        ttk.Label(frame, textvariable=self.status, wraplength=740).pack(anchor="w", pady=10)

        buttons = ttk.Frame(frame)
        buttons.pack(fill="x")
        self.preview = ttk.Button(buttons, text="ตรวจจำนวนก่อนลบ", command=lambda: self.run_job(False), state="disabled")
        self.preview.pack(side="left", padx=(0, 8))
        self.delete = ttk.Button(buttons, text="ลบข้อความที่ส่งวันนี้ทั้งหมด", command=lambda: self.run_job(True), state="disabled")
        self.delete.pack(side="left", padx=(0, 8))
        self.stop = ttk.Button(buttons, text="หยุดงาน", command=self.cancel.set, state="disabled")
        self.stop.pack(side="left")
        ttk.Label(frame, text="ลบข้อความขาออกตั้งแต่ 00:00 น. ถึงเวลาเริ่มตรวจ รวมแชทที่เก็บถาวร\n"
                  "ขอลบให้ทั้งสองฝ่ายเมื่อ Telegram อนุญาต และไม่ลบข้อความที่ผู้อื่นส่งมา",
                  wraplength=740).pack(anchor="w", pady=(10, 6))
        ttk.Label(frame, text="หลังเข้าสู่ระบบ สั่งใน Saved Messages ของคุณได้: /clean_preview หรือ /delete_today",
                  wraplength=740).pack(anchor="w", pady=(0, 8))
        self.log_box = scrolledtext.ScrolledText(frame, height=8, font="CleanerLogFont", state="disabled")
        self.log_box.pack(fill="both", expand=True)
        ttk.Label(frame, text="รหัสเข้าสู่ระบบและ API Hash ไม่ถูกบันทึกลงรายงาน • ปิดโปรแกรมเพื่อหยุดบอท",
                  wraplength=740).pack(anchor="w", pady=(8, 0))
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.poll)
        root.after(200, self.try_resume)

    def apply_font_size(self):
        size = self.font_size
        for name in ("TkDefaultFont", "TkTextFont", "TkMenuFont", "TkCaptionFont"):
            tkfont.nametofont(name, root=self.root).configure(family="Tahoma", size=size)
        for name, font_size in (("CleanerEntryFont", size + 2), ("CleanerLogFont", size - 1)):
            if name not in tkfont.names(root=self.root):
                self.custom_fonts[name] = tkfont.Font(root=self.root, name=name, family="Tahoma", size=font_size)
            else:
                tkfont.nametofont(name, root=self.root).configure(size=font_size)
        self.style.configure(".", font=("Tahoma", size))
        self.style.configure("TButton", font=("Tahoma", size), padding=(14, 10))
        self.style.configure("TEntry", padding=(10, 8))
        self.style.configure("TLabelframe.Label", font=("Tahoma", size + 1, "bold"))

    def change_font(self, delta):
        self.font_size = max(12, min(24, self.font_size + delta))
        self.apply_font_size()
        self.heading.configure(font=("Tahoma", self.font_size + 8, "bold"))

    def resize_content(self, width, content_id):
        self.canvas.itemconfigure(content_id, width=width)
        def resize_labels(widget):
            for child in widget.winfo_children():
                if isinstance(child, ttk.Label) and int(child.cget("wraplength") or 0) > 0:
                    child.configure(wraplength=max(240, width - 60))
                resize_labels(child)
        resize_labels(self.canvas)

    def scroll_page(self, event):
        if not isinstance(event.widget, tk.Text):
            self.canvas.yview_scroll(-int(event.delta / 120), "units")

    def log(self, text):
        self.events.put(("log", str(text)))

    def poll(self):
        try:
            while True:
                kind, value = self.events.get_nowait()
                if kind == "log":
                    self.log_box.configure(state="normal")
                    self.log_box.insert("end", value + "\n")
                    self.log_box.see("end")
                    self.log_box.configure(state="disabled")
                elif kind == "status":
                    self.status.set(value)
                elif kind == "connected":
                    self.api_hash.set("")
                    self.login_button.configure(state="disabled")
                    self.preview.configure(state="normal")
                    self.delete.configure(state="normal")
                elif kind == "finished":
                    self.preview.configure(state="normal" if self.cleaner else "disabled")
                    self.delete.configure(state="normal" if self.cleaner else "disabled")
                    self.stop.configure(state="disabled")
                    if not self.cleaner:
                        self.login_button.configure(state="normal")
                elif kind == "started":
                    self.preview.configure(state="disabled")
                    self.delete.configure(state="disabled")
                    self.stop.configure(state="normal")
                elif kind == "prompt":
                    title, label, secret, future = value
                    answer = simpledialog.askstring(title, label, show="•" if secret else None, parent=self.root)
                    self.loop.call_soon_threadsafe(future.set_result, answer)
        except queue.Empty:
            pass
        self.root.after(100, self.poll)

    async def prompt(self, title, label, secret=False):
        future = self.loop.create_future()
        self.events.put(("prompt", (title, label, secret, future)))
        answer = await future
        if not answer:
            raise CleanupStopped("ยกเลิกการเข้าสู่ระบบ")
        return answer.strip()

    def submit(self, coroutine):
        future = asyncio.run_coroutine_threadsafe(coroutine, self.loop)
        def done(result):
            try:
                result.result()
            except Exception as exc:
                # Never print exception arguments that could contain auth data.
                self.log("งานหยุด: " + type(exc).__name__)
                self.events.put(("status", "งานหยุด กรุณาตรวจสถานะ/ข้อมูลแล้วลองอีกครั้ง"))
                self.events.put(("finished", None))
        future.add_done_callback(done)

    def login(self):
        aid, ahash, phone = self.api_id.get().strip(), self.api_hash.get().strip(), self.phone.get().strip()
        if not aid.isdigit() or int(aid) <= 0 or not re.fullmatch(r"[0-9a-fA-F]{32}", ahash):
            messagebox.showerror("ข้อมูลไม่ครบ", "API ID ต้องเป็นตัวเลข และ API Hash ต้องมี 32 ตัวอักษร", parent=self.root)
            return
        if not re.fullmatch(r"\+[1-9]\d{6,14}", phone):
            messagebox.showerror("เบอร์โทร", "กรอกเบอร์แบบสากล เช่น +66…", parent=self.root)
            return
        self.login_button.configure(state="disabled")
        self.submit(self.connect(int(aid), ahash, phone))

    def try_resume(self):
        path = DATA / "client.json"
        if not path.is_file() or not (DATA / "account.session").is_file():
            return
        try:
            settings = json.loads(path.read_text(encoding="utf-8"))
            api_id, account_id = int(settings["api_id"]), int(settings["account_id"])
        except (ValueError, TypeError, KeyError, OSError):
            return
        self.api_id.set(str(api_id))
        self.login_button.configure(state="disabled")
        self.submit(self.connect(api_id, "existing-session-only", "", account_id, True))

    async def connect(self, api_id, api_hash, phone, expected_account=None, session_only=False):
        DATA.mkdir(parents=True, exist_ok=True)
        self.session_lock = SessionLock(DATA)
        client = TelegramClient(str(DATA / "account"), api_id, api_hash,
                                device_model="Telegram Today Cleaner", app_version="1.0",
                                flood_sleep_threshold=0, request_retries=2)
        try:
            await client.connect()
            if not await client.is_user_authorized():
                if session_only:
                    raise RuntimeError("Existing session expired; sign in manually")
                self.events.put(("status", "ส่งคำขอรหัสไปยังแอป Telegram ของคุณแล้ว"))
                sent = await client.send_code_request(phone)
                code = await self.prompt("รหัสเข้าสู่ระบบ Telegram", "กรอกรหัสจากแอป Telegram ที่นี่เท่านั้น", True)
                try:
                    await client.sign_in(phone=phone, code=code, phone_code_hash=sent.phone_code_hash)
                except errors.SessionPasswordNeededError:
                    password = await self.prompt("Telegram Two-Step Verification", "กรอกรหัสผ่านเพิ่มเติมของบัญชีคุณ", True)
                    await client.sign_in(password=password)
            me = await client.get_me()
            if me.bot:
                raise RuntimeError("A user account is required")
            if expected_account is not None and me.id != expected_account:
                raise RuntimeError("Account does not match the saved settings")
            (DATA / "client.json").write_text(json.dumps({"api_id": api_id, "account_id": me.id}), encoding="utf-8")
            self.client = client
            self.cleaner = Cleaner(client, me.id, self.log, self.cancel.is_set)

            async def command(event):
                mode = saved_command(event.message, me.id)
                if mode is None:
                    return
                if self.busy:
                    await client.send_message("me", "กำลังทำงานอยู่ ดูสถานะในโปรแกรมบนคอม")
                    return
                await self.job(mode == "delete", reply=True)

            client.add_event_handler(command, events.NewMessage(outgoing=True, chats=me.id,
                                                               pattern=r"^/(?:delete_today|clean_preview)\s*$"))
            self.events.put(("connected", None))
            self.events.put(("status", f"เชื่อมต่อแล้ว: {me.first_name or ''} (บัญชี {me.id}) • บอทพร้อมรับคำสั่งใน Saved Messages"))
            self.log("พร้อมรับคำสั่ง — กดปุ่มลบหรือสั่ง /delete_today เมื่อต้องการเริ่มงาน")
            try:
                latest = json.loads((DATA / "worker-status.json").read_text(encoding="utf-8"))
                source = json.loads(Path(latest["source_report"]).read_text(encoding="utf-8"))
                if (latest.get("phase") == "verified" and source["plan"]["account_id"] == me.id
                        and latest["day"] == datetime.now(BANGKOK).date().isoformat()
                        and not latest["remaining"] and not latest["errors"]):
                    cutoff = datetime.fromisoformat(latest["cutoff"]).astimezone(BANGKOK).strftime("%H:%M")
                    self.log(f"ผลล่าสุด: ลบครบ {latest['removed']}/{latest['planned']} ข้อความ "
                             f"ใน {latest['chats']} แชท — ตรวจซ้ำแล้วไม่เหลือรายการค้าง")
                    self.log(f"ขอบเขต: ข้อความที่ส่งวันนี้ถึง {cutoff} น. ตามเวลาไทย")
                    self.log("รายงานตรวจยืนยัน: " + latest["report"])
            except (OSError, ValueError, TypeError, KeyError):
                pass
        except BaseException:
            await client.disconnect()
            self.session_lock.close()
            raise

    def run_job(self, delete):
        if self.busy or not self.cleaner:
            return
        self.preview.configure(state="disabled")
        self.delete.configure(state="disabled")
        self.stop.configure(state="normal")
        self.submit(self.job(delete))

    async def job(self, delete, reply=False):
        if self.busy:
            return
        self.busy = True
        self.cancel.clear()
        self.events.put(("started", None))
        try:
            day = datetime.now(BANGKOK).date()
            self.events.put(("status", f"กำลังตรวจข้อความขาออกของวันที่ {day} ตามเวลาไทย…"))
            plan = await self.cleaner.scan(day)
            report = save_report(DATA / "reports", plan)
            self.log(f"พบ {plan.count} ข้อความ ใน {len(plan.chats)} แชท; ตรวจไม่ได้ {len(plan.scan_errors)} แชท")
            result = None
            if delete and plan.count:
                self.events.put(("status", f"กำลังลบ {plan.count} ข้อความให้ทั้งสองฝ่าย…"))
                result = await self.cleaner.delete(plan)
                report = save_report(DATA / "reports", plan, result)
                summary = (f"วันที่ {day}: ลบสำเร็จ {result.deleted}/{plan.count}, "
                           f"หายไปแล้ว {result.already_gone}, ไม่ตรงเงื่อนไข {result.rejected}, "
                           f"ชุดที่ลบไม่สำเร็จ {len(result.failed)}, ตรวจไม่ได้ {len(plan.scan_errors)} แชท")
                if result.stopped:
                    summary += " — งานหยุดก่อนเสร็จ"
            else:
                summary = f"วันที่ {day}: พบ {plan.count} ข้อความขาออก ใน {len(plan.chats)} แชท; ตรวจไม่ได้ {len(plan.scan_errors)} แชท"
            self.log(summary)
            self.log("รายงาน: " + str(report))
            self.events.put(("status", summary))
            if reply:
                # Only Saved Messages, never another person's conversation.
                await self.client.send_message("me", summary + "\nผลสรุปนี้สร้างหลังเวลาเริ่มตรวจ จึงเป็นข้อความใหม่")
        except CleanupStopped:
            self.events.put(("status", "หยุดตามคำสั่งแล้ว"))
        except errors.FloodWaitError as exc:
            self.events.put(("status", f"Telegram ให้รอ {exc.seconds} วินาที ก่อนลองใหม่"))
            self.log("หยุดเนื่องจาก Telegram จำกัดอัตราคำขอ")
        finally:
            self.busy = False
            self.events.put(("finished", None))

    def close(self):
        self.cancel.set()
        async def shutdown():
            if self.client:
                await self.client.disconnect()
            if self.session_lock:
                self.session_lock.close()
        future = asyncio.run_coroutine_threadsafe(shutdown(), self.loop)
        def finish():
            if future.done():
                self.loop.call_soon_threadsafe(self.loop.stop)
                self.root.destroy()
            else:
                self.root.after(50, finish)
        self.root.after(50, finish)


if __name__ == "__main__":
    App(tk.Tk()).root.mainloop()
