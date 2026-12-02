#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
HR Attendance-Schedule email template generator (eM Client v10).

Per HR person, produces:
  out/HR-Attendance_<Key>.xml           -> eM Client Signature settings XML (format-version 15)
  out/Import-HR-Attendance_<Key>.bat    -> double-click importer (Base64-embedded XML)
Plus:
  out/HR_Attendance_Template_preview.html -> standalone preview (light + dark, both people)
  out/Import-HR-Attendance-ALL.bat        -> imports every signature in one run

Design: bright orange accent + navy + white + gray, self-contained white card
so text stays crisp in BOTH light and dark mail themes.
House style: Tahoma/Arial, monochrome glyph icons, TCF company block.

Header  = "HR" badge + Human Resources Department (EN/TH). No person name, no company on right.
Body    = empty (type here).
Footer  = HR signature: name, dept, office + mobile phone, email + TCF company block.

Edit PEOPLE below, then re-run:  python3 generate.py
"""
import base64
import html
import uuid
from pathlib import Path

OUT = Path(__file__).parent / "out"
OUT.mkdir(exist_ok=True)

# ----------------------------------------------------------------------------
# EDITABLE DATA
# Set flag_email=True to render a visible ⚠ next to an email pending confirmation.
# ----------------------------------------------------------------------------
PEOPLE = [
    {
        "key": "Lalmisa",
        "name_en": "Lalmisa Phacharahemwong",
        "name_th": "ลัลญ์มิษาง์ พชรเหมวงศ์",
        "phone_office": "02-210-0038",
        "phone_mobile": "096-729-6402",
        "email": "plalmisa@tokyoconsultingfirmthailand.com",  # confirmed 2026-08-21
        "flag_email": False,
    },
    {
        "key": "Janissata",
        "name_en": "Janissata Siangpho",
        "name_th": "จณิสตา เสียงเพราะ",
        "phone_office": "02-210-0038",
        "phone_mobile": "098-226-7361",
        "email": "cjanissata@tokyoconsultingfirmthailand.com",   # confirmed 2026-08-21
        "flag_email": False,
    },
    {
        "key": "Surasak",
        "name_en": "Surasak Nakngam",
        "name_th": "สุรศักดิ์ นาคงาม",
        "phone_office": "02-210-0038",
        # Not supplied. An empty value omits the mobile line rather than
        # showing a blank field — the same rule the job title follows.
        "phone_mobile": "",
        "email": "ssurasak@tokyoconsultingfirmthailand.com",  # added 2026-08-22
        "flag_email": False,
    },
]

# Company block — confirmed from tokyoconsultingfirm.com/thailand/contact-us
COMPANY = {
    "name": "TOKYO CONSULTING FIRM CO., LTD.",
    "address": "Room 184, 18th Floor, Thai CC Tower, 43 South Sathorn Rd., "
               "Yannawa, Sathorn, Bangkok 10120",
    "phone": "+66 (0)2-210-0038",
    "web_label": "www.tokyoconsultingfirm.com/thailand",
    "web_url": "https://www.tokyoconsultingfirm.com/thailand",
}

# ----------------------------------------------------------------------------
# Palette (bright / สดใส) — Orange · Navy · White · Gray
# ----------------------------------------------------------------------------
C = {
    "navy":       "#0E2A47",
    "navy_deep":  "#0B2545",
    "orange":     "#FF7A1A",
    "white":      "#FFFFFF",
    "card_border":"#E6EAF1",
    "text":       "#25313F",
    "gray":       "#5B6572",
    "gray_light": "#8A94A0",
    "panel":      "#FFF7F0",
    "on_navy":    "#FFFFFF",
    "on_navy_sub":"#C7D3E4",
    "link":       "#123C6B",
    "warn":       "#B3261E",
}

FONT = "Tahoma, 'Segoe UI', Arial, sans-serif"
PHONE_ICON = "&#9742;"   # ☎ (desk phone)
MAIL_ICON = "&#9993;"    # ✉
DOT = "&nbsp;&nbsp;&middot;&nbsp;&nbsp;"

# Monochrome smartphone icon (inline SVG). Renders in eM Client/Chromium-based
# viewers; if a client strips SVG the adjacent text label keeps the meaning.
def mobile_svg(color: str) -> str:
    return (
        f'<svg width="11" height="13" viewBox="0 0 24 26" '
        f'style="vertical-align:-2px;" xmlns="http://www.w3.org/2000/svg">'
        f'<rect x="4" y="1" width="16" height="24" rx="3" ry="3" fill="none" '
        f'stroke="{color}" stroke-width="2.2"/>'
        f'<line x1="9.5" y1="4.5" x2="14.5" y2="4.5" stroke="{color}" '
        f'stroke-width="1.8" stroke-linecap="round"/>'
        f'<circle cx="12" cy="21" r="1.15" fill="{color}"/></svg>'
    )


def esc(s: str) -> str:
    return html.escape(s, quote=False)


# ----------------------------------------------------------------------------
# Template fragment (email-safe: tables + inline styles, one self-contained card)
# ----------------------------------------------------------------------------
def build_fragment(p: dict) -> str:
    name_en = esc(p["name_en"])
    name_th = esc(p["name_th"])
    office = esc(p["phone_office"])
    mobile = esc(p.get("phone_mobile", ""))

    # The mobile half of the contact line is dropped entirely when no number
    # was given, rather than rendering an icon with nothing after it.
    mobile_part = (
        f'{DOT}<span style="color:{C["navy"]};">{mobile_svg(C["navy"])}</span>'
        f'&nbsp;{mobile}&nbsp;'
        f'<span style="color:{C["gray_light"]};font-size:11px;">มือถือ&middot;Mobile</span>'
    ) if mobile else ""

    return f"""\
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0;padding:0;background:transparent;">
<tr><td align="center" style="padding:0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="640" style="width:640px;max-width:640px;background:{C['white']};border:1px solid {C['card_border']};border-radius:14px;overflow:hidden;font-family:{FONT};">

  <!-- ============ HEADER : HR badge + department ============ -->
  <tr><td style="background:{C['navy']};padding:20px 26px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" style="vertical-align:middle;padding-right:16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td align="center" valign="middle" style="width:54px;height:54px;background:{C['orange']};border-radius:12px;color:{C['white']};font-family:{FONT};font-size:21px;font-weight:bold;letter-spacing:1px;line-height:54px;text-align:center;">HR</td>
        </tr></table>
      </td>
      <td valign="middle" style="vertical-align:middle;">
        <div style="color:{C['on_navy']};font-family:{FONT};font-size:18px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;line-height:1.25;">Human Resources Department</div>
        <div style="color:{C['on_navy_sub']};font-family:{FONT};font-size:14px;line-height:1.5;margin-top:3px;">ฝ่ายทรัพยากรบุคคล</div>
      </td>
    </tr></table>
  </td></tr>

  <!-- ============ bright orange accent bar ============ -->
  <tr><td style="height:5px;line-height:5px;font-size:0;background:{C['orange']};">&nbsp;</td></tr>

  <!-- ============ SUBJECT LINE (attendance schedule) ============ -->
  <tr><td style="padding:18px 28px 4px 28px;font-family:{FONT};">
    <div style="color:{C['navy']};font-size:15px;font-weight:bold;line-height:1.4;">สรุปตารางการเข้างาน / Attendance Schedule Summary</div>
    <div style="color:{C['gray']};font-size:12px;line-height:1.6;margin-top:2px;">โปรดดูไฟล์สรุปตารางการเข้างานที่แนบมาพร้อมอีเมลนี้ &nbsp;|&nbsp; Please see the attendance schedule file attached to this email.</div>
  </td></tr>

  <!-- ============ BODY : intentionally empty (type here) ============ -->
  <tr><td style="padding:6px 28px 8px 28px;font-family:{FONT};color:{C['text']};font-size:13px;line-height:1.7;">
    <!-- ▼▼▼ พิมพ์ข้อความของคุณที่นี่ / Type your message here ▼▼▼ -->
    <div style="min-height:70px;">&nbsp;</div>
    <!-- ▲▲▲ end body ▲▲▲ -->
  </td></tr>

  <!-- ============ FOOTER : HR signature + company ============ -->
  <tr><td style="padding:0 28px 22px 28px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:{C['panel']};border:1px solid {C['card_border']};border-left:4px solid {C['orange']};border-radius:10px;">
      <tr><td style="padding:16px 18px;font-family:{FONT};">

        <div style="color:{C['navy']};font-size:15px;font-weight:bold;line-height:1.2;">{name_en}</div>
        <div style="color:{C['gray']};font-size:12px;line-height:1.25;">{name_th}</div>

        <div style="margin-top:6px;color:{C['text']};font-size:12px;line-height:1.4;">
          <span style="color:{C['navy']};font-weight:bold;">{PHONE_ICON}</span>&nbsp;{office}&nbsp;<span style="color:{C['gray_light']};font-size:11px;">โต๊ะ&middot;Office</span>{mobile_part}
        </div>

        <!-- divider: orange accent + navy hairline -->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:9px 0 8px 0;"><tr>
          <td style="width:56px;height:3px;line-height:3px;font-size:0;background:{C['orange']};border-radius:2px;">&nbsp;</td>
          <td style="height:1px;line-height:1px;font-size:0;background:{C['card_border']};">&nbsp;</td>
        </tr></table>

        <div style="color:{C['navy_deep']};font-size:12px;font-weight:bold;letter-spacing:0.6px;line-height:1.3;">{esc(COMPANY['name'])}</div>
        <div style="color:{C['gray']};font-size:11px;line-height:1.35;margin-top:1px;">{esc(COMPANY['address'])}</div>
        <div style="color:{C['gray']};font-size:11px;line-height:1.4;margin-top:1px;">
          <span style="color:{C['navy']};font-weight:bold;">{PHONE_ICON}</span>&nbsp;{esc(COMPANY['phone'])}{DOT}<a href="{esc(COMPANY['web_url'])}" style="color:{C['link']};text-decoration:none;">{esc(COMPANY['web_label'])}</a>
        </div>

      </td></tr>
    </table>
  </td></tr>

</table>
</td></tr>
</table>"""


# ----------------------------------------------------------------------------
# Standalone preview page (both people, light AND dark)
# ----------------------------------------------------------------------------
def build_preview(people: list) -> str:
    blocks = []
    for p in people:
        frag = build_fragment(p)
        blocks.append(f"""
    <h2>{esc(p['name_en'])} &nbsp;<span style="color:#8A94A0;font-weight:normal;font-size:14px;">({esc(p['name_th'])})</span></h2>
    <div class="mode">☀︎ Light background</div>
    <div class="stage light">{frag}</div>
    <div class="mode">☾ Dark background</div>
    <div class="stage dark">{frag}</div>
    <hr class="sep">""")
    body = "\n".join(blocks)
    warnnote = ('<div class="warnnote">⚠ อีเมลของทั้งสองคนดูเหมือนสลับกัน — โปรดยืนยันก่อนนำไป import '
                '(ดูเครื่องหมาย ⚠ ท้ายอีเมลในการ์ด)</div>') if any(p.get("flag_email") for p in people) else ""
    return f"""<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HR Attendance Template — Preview</title>
<style>
  body {{ margin:0; font-family:{FONT}; background:#EEF1F5; color:#25313F; }}
  .wrap {{ max-width:760px; margin:0 auto; padding:24px 16px 48px; }}
  h1 {{ font-size:18px; color:#0E2A47; margin:8px 0 4px; }}
  h2 {{ font-size:16px; color:#0E2A47; margin:26px 0 6px; }}
  .sub {{ font-size:13px; color:#5B6572; margin:0 0 8px; }}
  .warnnote {{ font-size:12px; color:#B3261E; background:#FDECEA; border:1px solid #F5C9C4;
              border-radius:8px; padding:8px 12px; margin:6px 0 8px; }}
  .mode {{ font-size:12px; font-weight:bold; letter-spacing:1px; text-transform:uppercase;
           color:#8A94A0; margin:16px 0 10px; }}
  .stage {{ padding:24px; border-radius:16px; }}
  .light {{ background:#F1F4F8; }}
  .dark  {{ background:#12161C; }}
  .sep {{ border:0; border-top:1px solid #D8DEE7; margin:30px 0 6px; }}
</style>
</head>
<body>
  <div class="wrap">
    <h1>HR — Attendance Schedule · Email Template</h1>
    <p class="sub">โทน ส้ม · กรม · ขาว · เทา — การ์ดสีขาวทำให้ตัวอักษรคมชัดทั้งพื้นหลังสว่างและมืด</p>
    {warnnote}
    {body}
  </div>
</body>
</html>"""


# ----------------------------------------------------------------------------
# eM Client Signature settings XML (format-version 15)
# ----------------------------------------------------------------------------
def build_xml(fragment: str, name: str) -> str:
    uid = str(uuid.uuid4())
    content = html.escape(fragment, quote=False)
    return f"""<?xml version="1.0" encoding="utf-8"?>
<settings>
  <format-version>15</format-version>
  <crypted>no</crypted>
  <signatures>
    <signature uid="{uid}" name="{html.escape(name)}" allow-edit="true" overwrite="false">
      <UseFor type="New"     position="BeforeQuotedText">email</UseFor>
      <UseFor type="Reply"   position="BeforeQuotedText">email</UseFor>
      <UseFor type="Forward" position="BeforeQuotedText">email</UseFor>
      <content>{content}</content>
    </signature>
  </signatures>
</settings>
"""


# ----------------------------------------------------------------------------
# Import .bat (Base64-embedded XML)
# ----------------------------------------------------------------------------
def build_bat(xml_text: str, name: str) -> str:
    b64 = base64.b64encode(xml_text.encode("utf-8")).decode("ascii")
    lines = [b64[i:i + 1000] for i in range(0, len(b64), 1000)]
    set_lines = "\r\n".join(f'set "B64=%B64%{ln}"' for ln in lines)
    safe = name.encode("ascii", "replace").decode("ascii")
    return (
        "@echo off\r\n"
        "setlocal enabledelayedexpansion\r\n"
        f"title Import eM Client signature - {safe}\r\n"
        "echo ============================================================\r\n"
        f"echo  Importing eM Client signature: {safe}\r\n"
        "echo ============================================================\r\n"
        "echo.\r\n"
        "set \"B64=\"\r\n"
        f"{set_lines}\r\n"
        "set \"TMPXML=%TEMP%\\hr_attendance_%RANDOM%.xml\"\r\n"
        "powershell -NoProfile -Command \"[IO.File]::WriteAllBytes('%TMPXML%', "
        "[Convert]::FromBase64String($env:B64))\"\r\n"
        "if not exist \"%TMPXML%\" ( echo [ERROR] Could not write temp XML. & pause & exit /b 1 )\r\n"
        "set \"EMC=\"\r\n"
        "for %%P in ("
        "\"%ProgramFiles%\\eM Client\\MailClient.exe\" "
        "\"%ProgramFiles(x86)%\\eM Client\\MailClient.exe\" "
        "\"%LocalAppData%\\Programs\\eM Client\\MailClient.exe\""
        ") do if exist \"%%~P\" set \"EMC=%%~P\"\r\n"
        "if not defined EMC for /f \"delims=\" %%W in ('where MailClient.exe 2^>nul') do set \"EMC=%%W\"\r\n"
        "if not defined EMC (\r\n"
        "  echo [ERROR] MailClient.exe not found.\r\n"
        "  echo Import manually: Menu ^> File ^> Import ^> Import settings from XML file\r\n"
        "  echo File: %TMPXML%\r\n"
        "  pause & exit /b 1\r\n"
        ")\r\n"
        "echo Using: %EMC%\r\n"
        "echo Please make sure eM Client is CLOSED for a reliable import.\r\n"
        "pause\r\n"
        "\"%EMC%\" /importsettings \"%TMPXML%\" -s\r\n"
        "echo.\r\n"
        "echo Done. Check: Menu ^> Settings ^> Mail ^> Templates and Signatures.\r\n"
        f"echo Signature name: {safe}\r\n"
        "pause\r\n"
    )


def build_all_bat(names_and_b64) -> str:
    """One .bat that writes and imports every signature sequentially."""
    parts = [
        "@echo off\r\n",
        "setlocal enabledelayedexpansion\r\n",
        "title Import ALL HR Attendance signatures\r\n",
        "set \"EMC=\"\r\n",
        "for %%P in ("
        "\"%ProgramFiles%\\eM Client\\MailClient.exe\" "
        "\"%ProgramFiles(x86)%\\eM Client\\MailClient.exe\" "
        "\"%LocalAppData%\\Programs\\eM Client\\MailClient.exe\""
        ") do if exist \"%%~P\" set \"EMC=%%~P\"\r\n",
        "if not defined EMC for /f \"delims=\" %%W in ('where MailClient.exe 2^>nul') do set \"EMC=%%W\"\r\n",
        "if not defined EMC ( echo [ERROR] MailClient.exe not found. & pause & exit /b 1 )\r\n",
        "echo Using: %EMC%\r\n",
        "echo Make sure eM Client is CLOSED. & pause\r\n",
    ]
    for i, (name, b64) in enumerate(names_and_b64):
        lines = [b64[j:j + 1000] for j in range(0, len(b64), 1000)]
        set_lines = "\r\n".join(f'set "B64=%B64%{ln}"' for ln in lines)
        safe = name.encode("ascii", "replace").decode("ascii")
        parts.append(
            "set \"B64=\"\r\n"
            f"{set_lines}\r\n"
            f"set \"TMPXML=%TEMP%\\hr_attendance_all_{i}_%RANDOM%.xml\"\r\n"
            "powershell -NoProfile -Command \"[IO.File]::WriteAllBytes('%TMPXML%', "
            "[Convert]::FromBase64String($env:B64))\"\r\n"
            f"echo Importing: {safe}\r\n"
            "\"%EMC%\" /importsettings \"%TMPXML%\" -s\r\n"
        )
    parts.append("echo. & echo All done. & pause\r\n")
    return "".join(parts)


def main():
    all_nb = []
    for p in PEOPLE:
        name = f"HR – Attendance Schedule ({p['name_en']})"
        frag = build_fragment(p)
        xml_text = build_xml(frag, name)
        bat_text = build_bat(xml_text, name)
        (OUT / f"HR-Attendance_{p['key']}.xml").write_text(xml_text, encoding="utf-8")
        (OUT / f"Import-HR-Attendance_{p['key']}.bat").write_bytes(bat_text.encode("utf-8"))
        all_nb.append((name, base64.b64encode(xml_text.encode("utf-8")).decode("ascii")))

    (OUT / "HR_Attendance_Template_preview.html").write_text(
        build_preview(PEOPLE), encoding="utf-8")
    (OUT / "Import-HR-Attendance-ALL.bat").write_bytes(
        build_all_bat(all_nb).encode("utf-8"))

    print("Wrote:")
    for f in sorted(OUT.iterdir()):
        if f.suffix in (".xml", ".bat", ".html"):
            print(f"  {f.name}  ({f.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
