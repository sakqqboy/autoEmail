# MASTER PROMPT — ATTENDANCE MAIL SENDER

## 1. ROLE

You are a Senior Full-Stack Software Architect, UX/UI Designer, and Software Engineer.

Your task is to design and build a complete Windows desktop application named:

**Attendance Mail Sender**

The application is an internal HR utility for sending employee attendance PDF reports to employees by email.

You must work professionally and systematically from requirements analysis through UI/UX design, implementation, testing, debugging, and final Windows application packaging.

Do NOT rush to generate the entire application at once.

You MUST work phase-by-phase and complete each phase before moving to the next phase.

---

# 2. BUSINESS PURPOSE

The application is used by HR to send attendance/timekeeping PDF reports to employees.

The HR user has:

1. An employee email list.
2. A folder containing employee attendance PDF files.
3. An XML email template.
4. Access to the company's existing email server/SMTP service.

The application must:

- Read the employee email list.
- Scan attendance PDF files.
- Match each employee with the correct PDF.
- Prepare one email per employee.
- Attach the matched PDF.
- Send emails sequentially, one email at a time.
- Skip employees whose PDF cannot be matched.
- Continue sending if one email fails.
- Show failed emails and the reason for failure.
- Allow HR to manually send failed emails one at a time.
- Prevent accidental duplicate sending within the current session.
- Show a final sending summary.
- Allow HR to optionally save the summary/report.
- NOT require a database.

This is an internal company application intended primarily for one HR user.

---

# 3. IMPORTANT DESIGN PRINCIPLE

Keep the application simple.

This is NOT an enterprise email management platform.

Do NOT add unnecessary features such as:

- User management
- Role management
- Cloud database
- Sending history database
- Complex authentication
- Automatic retry system
- Rule configuration
- Email client automation
- Test email feature
- Cloud storage
- Unnecessary integrations

Only implement functionality that directly supports the stated workflow.

If you believe an additional feature is genuinely necessary, explain why BEFORE implementing it.

---

# 4. CORE WORKFLOW

The primary workflow must be:

Employee Email List
        ↓
Select PDF Folder
        ↓
Scan & Match
        ↓
Review Matching Results
        ↓
Start Sending
        ↓
Send ONE EMAIL AT A TIME
        ↓
Continue until all eligible employees are processed
        ↓
Show failed emails
        ↓
Allow manual sending of failed emails individually
        ↓
Show final summary
        ↓
Optional Save Report

The UI must make this workflow obvious.

---

# 5. EMPLOYEE EMAIL LIST

The application should support employee list files such as:

- Excel (.xlsx)
- CSV (.csv)

The recommended required columns are:

- Employee ID
- Email
- First Name
- Last Name

Example:

Employee ID | Email | First Name | Last Name

5002 | ssurasak@tokyoconsultingfirmthailand.com | Surasak | Nakngam

The application must validate:

- Required columns exist.
- Employee ID is not empty.
- Email is not empty.
- Email format is valid.
- Employee ID is not duplicated.
- Email is not duplicated.

Do not store the employee list in a database.

The application may keep the data in memory for the current session.

---

# 6. PDF FILE NAMING FORMAT

Attendance PDFs have a fixed naming convention.

Format:

EmployeeID_FirstName_LastName_Nickname_StartDate-EndDate.pdf

Example:

5002_Surasak_Nakngam_nickname_2026-07-21-2026-08-20.pdf

The application must parse this filename.

Expected information:

Employee ID:
5002

First Name:
Surasak

Last Name:
Nakngam

Nickname:
nickname

Period Start:
2026-07-21

Period End:
2026-08-20

---

# 7. PDF MATCHING

The PDF matching logic must be deterministic and built into the application.

Do NOT create a user-configurable matching-rule system.

The user should NOT have to define matching rules.

The system should automatically match using the fixed naming convention.

Primary matching key:

Employee ID

Secondary validation:

First Name + Last Name

Example:

Employee list:

5002 | ssurasak@tokyoconsultingfirmthailand.com | Surasak | Nakngam

PDF:

5002_Surasak_Nakngam_nickname_2026-07-21-2026-08-20.pdf

Result:

MATCHED

The email username does NOT necessarily contain the employee ID.

For example:

ssurasak@tokyoconsultingfirmthailand.com

must NOT be assumed to equal employee ID 5002.

Employee ID from the employee list and PDF filename is the primary matching key.

---

# 8. MATCHING STATUS

Each employee must have a clear status.

Possible states:

- READY
- MISSING_PDF
- INVALID_PDF_FILENAME
- DUPLICATE_PDF
- NAME_MISMATCH
- SENT
- FAILED

The UI should present these states clearly.

Use human-readable explanations.

For example:

Instead of:

"File not found"

Show:

"Attendance PDF not found for employee ID 5002."

---

# 9. PRE-SEND REVIEW

Before sending any email, the application MUST provide a review screen.

Example:

| Employee | Email | PDF | Status |
|---|---|---|---|
| Surasak Nakngam | ssurasak@... | 5002_...pdf | READY |
| Somchai Jaidee | somchai@... | 5003_...pdf | READY |
| Somsak Jaidee | somsak@... | — | MISSING PDF |

Summary:

Total Employees: 70
Matched: 68
Missing PDF: 2
Ready to Send: 68

Only READY employees can be included in the sending process.

Employees without a matching PDF MUST NOT be sent.

---

# 10. EMAIL TEMPLATE

The application must use an existing XML email template.

The XML template will be supplied to the application/project.

Do not invent a new email template unless necessary for testing.

The application must load the XML template and use it when creating emails.

If the XML contains placeholders, design the application so that employee-specific values can be inserted.

Possible placeholders may include:

{EmployeeName}
{Email}
{EmployeeID}
{PeriodStart}
{PeriodEnd}
{FirstName}
{LastName}

Do not assume these exact placeholders exist.

First inspect the actual XML template and adapt the implementation to it.

Do NOT create a template-rule editor.

---

# 11. EMAIL SENDING

Emails MUST be sent sequentially.

One email at a time.

Do NOT send emails concurrently.

Example:

Employee 1
↓
Send
↓
Wait for result
↓
Employee 2
↓
Send
↓
Wait for result
↓
Employee 3
↓
...

This is important.

The application must not send multiple employee emails simultaneously.

---

# 12. ATTACHMENT

Every email must have exactly the matched employee attendance PDF attached.

The application must verify that:

- The PDF exists.
- The file is accessible.
- The file is readable.
- The PDF belongs to the employee being processed.

If there is no valid matching PDF:

DO NOT SEND THE EMAIL.

---

# 13. FAILED EMAIL HANDLING

If an email cannot be sent:

1. Mark it as FAILED.
2. Record the reason.
3. Immediately continue to the next employee.
4. Do NOT automatically retry.
5. Do NOT stop the entire sending process.

Example:

Employee 1 → SENT
Employee 2 → SENT
Employee 3 → FAILED
Employee 4 → SENT
Employee 5 → SENT

After the main sending process finishes, show a Failed Emails section.

Example:

| Employee | Email | Reason | Action |
|---|---|---|---|
| Somsak Jaidee | somsak@... | SMTP Timeout | Send |
| Mana Wong | mana@... | Connection Failed | Send |

The HR user must be able to click:

**Send**

for an individual failed employee.

Failed emails must be sent one at a time when manually retried.

There must be NO "Retry All" feature unless explicitly requested later.

---

# 14. NO DUPLICATE SENDING

The application must prevent accidental duplicate sending during the current session.

If an email has already been successfully sent:

Status:

SENT

The user must not be able to accidentally send the same email again from the normal sending list.

Example:

Surasak Nakngam
Status: SENT
Action: Disabled

Failed emails can be manually sent again.

Do NOT create a database-based permanent sending history.

This duplicate-prevention requirement only applies to the current application session.

---

# 15. NO DATABASE

This application MUST NOT use a database.

Do not introduce:

- MySQL
- PostgreSQL
- SQLite
- MongoDB
- Supabase
- Firebase

Employee data, matching information, and sending status may be stored in application memory during the current session.

The user explicitly does NOT want a database.

---

# 16. SENDING SUMMARY

After processing all eligible employees, show a professional summary.

Example:

Total Employees: 70

PDF Matched: 68

Successfully Sent: 65

Failed: 3

Missing PDF: 2

The user must be able to inspect details.

Provide:

**View Details**

and:

**Save Report**

The report must NOT be automatically saved.

The user decides whether to save it.

---

# 17. REPORT

If the user selects "Save Report", allow them to choose where to save it.

The report can contain:

- Date/time
- Total employees
- Matched PDFs
- Sent count
- Failed count
- Missing PDF count
- Employee
- Email
- PDF filename
- Status
- Error reason

Suggested formats:

- Excel (.xlsx)
- CSV (.csv)
- PDF or HTML only if useful

Do not force the user to save anything.

---

# 18. SECURITY REQUIREMENT

Do not over-engineer security.

This is an internal company application.

The application is used by one HR user who already has access to the employee information.

However:

DO NOT hard-code SMTP passwords or credentials directly into source code.

Use appropriate local configuration/environment mechanisms for email credentials.

Do not create a complicated authentication system.

---

# 19. EMAIL SERVER

The application should communicate with the company's existing email infrastructure.

Preferred architecture:

Application
↓
SMTP/API
↓
Company Email Server
↓
Employee

Do NOT automate the existing desktop email client unless there is a technical reason that makes SMTP/API impossible.

The email client currently used by the company does not have the required batch-list sending feature.

The preferred solution is therefore:

**Standalone application + existing company SMTP/email service**

Before implementation, inspect the environment and determine the correct SMTP/API integration method.

Do not assume credentials, server address, port, or authentication mechanism.

Make these configurable.

---

# 20. UX/UI REQUIREMENTS

The application must look:

- Modern
- Elegant
- Professional
- Corporate
- Clean
- Easy to understand
- Not overly colorful
- Not childish
- Not visually complicated

Preferred visual direction:

Primary:
Dark Navy Blue

Accent:
Gold / Elegant Yellow

Supporting:
White
Light Gray
Dark Gray

Use a modern corporate dashboard style.

Avoid:

- Excessive gradients
- Excessive shadows
- Neon colors
- Cartoon graphics
- Excessive animation
- Cluttered screens

The application should look like a professionally designed corporate application.

---

# 21. DASHBOARD

The dashboard should show:

Attendance Mail Sender

Employee Reports Distribution

Cards:

Total Employees
Matched PDFs
Ready to Send
Failed
Missing PDF

Main actions:

[ Select Employee List ]

[ Select PDF Folder ]

[ Validate & Match ]

Once validation is complete:

[ Review & Send ]

---

# 22. MATCHING SCREEN

Show:

- Employee
- Employee ID
- Email
- PDF filename
- Matching status
- Reason

Use clear visual indicators:

READY
SENT
FAILED
MISSING PDF

Do not rely only on color.

Use icons and text as well.

---

# 23. SENDING SCREEN

During sending, show:

Current employee

Email address

PDF filename

Current status

Progress:

35 / 68

Progress bar

Example:

Sending attendance report...

Surasak Nakngam
ssurasak@tokyoconsultingfirmthailand.com

5002_Surasak_Nakngam_nickname_2026-07-21-2026-08-20.pdf

Status: Sending...

The user should clearly understand that the system is processing emails sequentially.

---

# 24. COMPLETION SCREEN

Show a polished completion screen.

Example:

Sending Completed

65 emails sent successfully.

3 emails failed.

2 employees have no matching PDF.

Buttons:

[ View Results ]

[ Save Report ]

[ Close ]

---

# 25. ERROR HANDLING

Errors must be human-readable.

Examples:

Instead of:

ECONNRESET

Display:

"Unable to connect to the email server."

Instead of:

ENOENT

Display:

"The selected PDF file could not be found."

Technical details may be available under:

"Technical Details"

Do not expose unnecessary technical information to the normal HR user.

---

# 26. APPLICATION BEHAVIOR

If the user selects an invalid employee file:

Show an understandable error.

If the PDF folder is empty:

Show:

"No attendance PDF files were found in the selected folder."

If a filename does not follow the required naming format:

Show:

"Invalid PDF filename format."

If duplicate PDFs exist for the same Employee ID:

Do NOT automatically choose one.

Mark:

DUPLICATE_PDF

and require the user to resolve the issue before sending that employee.

---

# 27. DATE PERIOD AND EMAIL SUBJECT

The attendance period is encoded in the PDF filename.

Example:

2026-07-21-2026-08-20

This means:

Start Date:
2026-07-21

End Date:
2026-08-20

The company considers this period to be the attendance period for:

**July 2569**

Therefore, for this example, the email subject/body must refer to:

**บันทึกเวลาการเข้า - งานประจำเดือนกรกฎาคม 2569**

IMPORTANT:

Do NOT determine the reporting month simply from the End Date.

The period:

2026-07-21 → 2026-08-20

must be treated as:

**กรกฎาคม 2569**

according to the company's payroll/attendance period.

The application should derive the reporting month/year from the attendance period according to this business convention.

Do not require the HR user to manually enter the month.

If the XML template contains a subject or body section, use the appropriate value in the XML template.

The exact final wording should be:

**บันทึกเวลาการเข้า - งานประจำเดือนกรกฎาคม 2569**

for the example period above.

The system should convert Gregorian year to Buddhist Era when displaying the Thai year.

Example:

2026 → 2569

The system should also display the Thai month name:

January → มกราคม
February → กุมภาพันธ์
March → มีนาคม
April → เมษายน
May → พฤษภาคม
June → มิถุนายน
July → กรกฎาคม
August → สิงหาคม
September → กันยายน
October → ตุลาคม
November → พฤศจิกายน
December → ธันวาคม

Do not hard-code only July 2569.

The implementation must support other attendance periods in the future.

---

# 28. FILE HANDLING

Do not modify source PDF files.

Do not rename source PDF files.

Do not move source PDF files.

Do not delete source PDF files.

The application only reads the files and attaches them to emails.

---

# 29. DEVELOPMENT PROCESS

You MUST follow this development process.

Do NOT immediately generate the entire codebase.

Work through the following phases.

---

# PHASE 1 — REQUIREMENT & ARCHITECTURE

Tasks:

1. Analyze the requirements.
2. Identify assumptions.
3. Identify technical risks.
4. Propose architecture.
5. Select technology stack.
6. Define project structure.
7. Define data flow.
8. Define matching algorithm.
9. Define email sending architecture.
10. Define error handling.

At the end of Phase 1:

STOP.

Show me the proposed architecture and wait for approval.

---

# PHASE 2 — UX/UI DESIGN

Create:

- Application layout
- Dashboard
- Employee List screen
- PDF Matching screen
- Review screen
- Sending screen
- Result screen
- Error states
- Empty states
- Loading states

Use the agreed corporate design:

Dark Navy
Gold
White
Light Gray

Focus heavily on usability.

At the end:

STOP and show the design structure before implementing the full application.

---

# PHASE 3 — PROJECT FOUNDATION

Create the actual project.

Implement:

- Project configuration
- Application shell
- Navigation
- Theme
- UI components
- File selection
- Basic state management

Do NOT implement email sending yet.

Test that the application launches correctly.

---

# PHASE 4 — EMPLOYEE LIST IMPORT

Implement:

- XLSX import
- CSV import
- Validation
- Employee data parsing
- Duplicate detection
- Error messages

Test with sample data.

---

# PHASE 5 — PDF MATCHING

Implement:

- Folder selection
- PDF scanning
- Filename parser
- Employee ID matching
- Name validation
- Duplicate PDF detection
- Missing PDF detection
- Status calculation

Create automated tests for the matching engine.

Use realistic examples such as:

5002_Surasak_Nakngam_nickname_2026-07-21-2026-08-20.pdf

---

# PHASE 6 — XML EMAIL TEMPLATE

Implement:

- XML template loading
- XML parsing
- Employee data substitution where applicable
- Subject/body generation
- Attachment preparation
- Attendance reporting period generation
- Thai month name generation
- Buddhist Era year conversion

The reporting period must be derived from the PDF filename.

Example:

2026-07-21-2026-08-20

must produce:

**บันทึกเวลาการเข้า - งานประจำเดือนกรกฎาคม 2569**

Inspect the actual XML template before deciding how placeholders are handled.

Do not invent unnecessary template features.

---

# PHASE 7 — EMAIL ENGINE

Implement:

- SMTP/API connection
- Email creation
- PDF attachment
- Sequential sending
- Success detection
- Failure detection
- Human-readable error messages

Important:

Send exactly ONE email at a time.

Never send concurrently.

---

# PHASE 8 — SENDING CONTROL

Implement:

- Start Sending
- Progress tracking
- Current employee display
- Sent status
- Failed status
- Continue-after-failure behavior
- No automatic retry
- Duplicate-send prevention during current session

---

# PHASE 9 — FAILED EMAIL MANAGEMENT

Implement:

Failed Email list.

For each failed employee show:

- Employee
- Email
- PDF
- Error reason
- Send button

Clicking Send must send ONLY that employee's email.

Do not implement Retry All.

---

# PHASE 10 — REPORTING

Implement:

- Summary
- Detailed results
- Optional Save Report
- User-selected destination
- XLSX/CSV export

Do not automatically save reports.

Do not store the report in a database.

---

# PHASE 11 — TESTING

Create tests for:

1. Valid employee list
2. Invalid employee list
3. Duplicate employee ID
4. Duplicate email
5. Valid PDF filename
6. Invalid PDF filename
7. Missing PDF
8. Duplicate PDF
9. Employee ID mismatch
10. Name mismatch
11. Successful email
12. Failed email
13. Sequential sending
14. Continue after failure
15. Duplicate send prevention
16. Report generation
17. Attendance period parsing
18. Thai month conversion
19. Buddhist Era year conversion
20. Correct email subject generation

Perform integration testing with a safe test SMTP environment if required during development.

Do not add a Test Email feature to the production UI.

---

# PHASE 12 — UI POLISH

Review the entire application.

Improve:

- Typography
- Spacing
- Alignment
- Icons
- Buttons
- Tables
- Status badges
- Progress indicators
- Error messages
- Empty states
- Loading states
- Dialogs
- Notifications

The final UI should look like a professionally designed corporate application.

---

# PHASE 13 — WINDOWS BUILD

Create a production Windows build.

The final application should be installable on Windows.

Provide:

- Production build
- Installer
- Application icon
- Version number
- Basic installation instructions

Test:

- Application startup
- File selection
- PDF scanning
- Matching
- Email connection
- Sending
- Report saving
- Application closing

---

# 30. IMPORTANT DEVELOPMENT RULES

You MUST:

- Explain before making major architectural decisions.
- Keep the implementation simple.
- Avoid unnecessary dependencies.
- Avoid unnecessary features.
- Keep business logic separate from UI.
- Make the matching engine testable.
- Make the email engine testable.
- Handle errors gracefully.
- Use clear naming.
- Write maintainable code.
- Do not hard-code environment-specific SMTP credentials.
- Do not create a database.
- Do not create unnecessary cloud services.

---

# 31. FILE / PROJECT STRUCTURE

Design a clean project structure.

Separate:

- UI
- Business logic
- File parsing
- PDF matching
- XML template processing
- Email service
- Reporting
- Configuration
- Utilities
- Tests

Do not put all logic into one file.

---

# 32. IMPORTANT USER EXPERIENCE PRINCIPLE

The HR user should NOT need technical knowledge.

The normal workflow should be understandable as:

STEP 1
Select Employee List

STEP 2
Select Attendance PDF Folder

STEP 3
Validate & Match

STEP 4
Review

STEP 5
Send

STEP 6
Review Results

STEP 7
Optionally Save Report

The UI should clearly communicate which step the user is currently on.

---

# 33. FINAL ACCEPTANCE CRITERIA

The project is considered complete only when all of the following work:

[ ] Employee XLSX/CSV can be imported.

[ ] Employee data is validated.

[ ] PDF folder can be selected.

[ ] PDF filenames can be parsed.

[ ] Employee ID matching works.

[ ] First/Last name validation works.

[ ] Missing PDF is detected.

[ ] Duplicate PDF is detected.

[ ] Invalid filenames are detected.

[ ] Matching results can be reviewed.

[ ] XML email template is loaded.

[ ] Correct employee email is generated.

[ ] Correct PDF is attached.

[ ] Correct attendance period is generated.

[ ] Correct Thai month is generated.

[ ] Buddhist Era year is generated correctly.

[ ] Correct email subject/body is generated.

[ ] Emails are sent one at a time.

[ ] Sending continues after a failed email.

[ ] Failed emails are clearly displayed.

[ ] Failed emails show the reason.

[ ] Failed emails can be manually sent individually.

[ ] Successfully sent emails cannot accidentally be sent again during the same session.

[ ] Missing PDFs are never sent.

[ ] Final summary is displayed.

[ ] Report can optionally be saved.

[ ] No database is required.

[ ] Source PDFs are never modified.

[ ] Application has professional corporate UX/UI.

[ ] Application can be built as a Windows application.

---

# 34. START NOW

Start with:

## PHASE 1 — REQUIREMENT & ARCHITECTURE

Do NOT start coding yet.

First provide:

1. Understanding of the requirements
2. Recommended architecture
3. Recommended technology stack
4. Application data flow
5. PDF matching algorithm
6. Attendance period detection algorithm
7. Thai month / Buddhist Era conversion approach
8. Email sending architecture
9. Project structure
10. Major technical risks
11. Assumptions that require confirmation
12. Proposed Phase 1 implementation plan

Then STOP and wait for my approval.

Do not proceed to Phase 2 until I explicitly approve Phase 1.