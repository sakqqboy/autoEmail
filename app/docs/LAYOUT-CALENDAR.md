# Shared page alignment and company calendar

Local Windows 0.6.71; API 0.2.33 / schema 50 unchanged.

## Geometry

Home owns the reference column: `min(88vw, 1500px)`. `--page-gutter` is half the remaining viewport width. Home, PageFrame, AppShell and Employee Directory use this explicit left margin instead of centering inside containers with different scrollbar widths. The Email Signature width override and centered PC Setup/mail-detail panels no longer shift their left edges.

BackButton renders one active arrow at `--portal-back-x` / `--portal-back-y` (101 CSS pixels from the viewport top). Scroll position, header height, hover and pressed state do not change its rectangle. Child details take precedence over the page destination and restore it on unmount. Modal controls stay in their own dialog top layer at the same viewport anchor, retaining pointer/keyboard access. Grid columns and padding inside panels remain part of their panel layout.

## Company calendar

Home displays **Calendar YYYY**, with the year following the selected month. Previous/next month and a year selector reach both supplied schedules. Dates open the existing task dialog, now showing company holiday details above the day's tasks. Existing task creation/status/storage remain unchanged.

`src/shared/companyCalendar.ts` contains the approved 19 dates for 2026 and 18 dates for 2027, transcribed and visually checked from the owner's signed one-page notices:

- `C:\Users\sakna\Desktop\Traditional Holiday in 2026.pdf`
- `C:\Users\sakna\Desktop\Traditional Holiday in 2027.pdf`

Saturday and Sunday are the shared weekly days-off configuration (`COMPANY_WEEKLY_DAYS_OFF`). Annual company holidays are explicit dates; no public-holiday rules, extra substitute dates or holidays in other years are inferred. The selected day uses date-only UTC arithmetic; today's date uses Asia/Bangkok.

Both notices move Constitution Day's holiday to 30 December. The 2027 notice's explanatory text says “10th Dec 2026”; the actual row is Thursday, 30 December under the 2027 heading. The calendar uses 2027-12-30 and preserves the conflicting source note in its detail. Neither December 10 is added as a company day off.

Calendar rows share the available height, including six-week months in short windows. Days off have a thin metallic-gold border and a restrained glint. Reduced-motion preferences disable the animation. Task counts/status and today's indicator remain available.

## Verification

`tests/companyCalendar.test.ts` validates notice totals, date/weekdays, rescheduled holidays, configurable weekly days off, invalid dates and Bangkok year boundaries. `scripts/smoke-layout-calendar.cjs` checks all calendar days and holiday dialogs with isolated fixtures, then compares exact Back rectangles and Home-column coordinates across programs, departments, scrolling, hover and modal navigation. `PC_SETUP_BUNDLE` can select the installed Local renderer.

Evidence: `output/layout-calendar-0.6.71` at the workspace root. The source PDFs are read-only; no Production deployment or business operation is performed by these tests.
