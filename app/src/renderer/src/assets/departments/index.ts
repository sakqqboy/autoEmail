import type { DepartmentId, ModuleId } from '@shared/departments'
import programNetworkMonitor from '../portal/program-network-monitor.png'
import { DEPARTMENTS, announcementModuleId, assetModuleId } from '@shared/departments'
import programDocuments from '../portal/program-document-mail-sender.png'
import programAnnouncement from '../portal/program-announcement.webp'
import programAsset from '../portal/program-asset.png'
import programAttendance from '../portal/program-attendance-mail-sender.png'
import programTimeAttendance from '../portal/program-time-attendance.svg'
import programEmailSignature from '../portal/program-email-signature.webp'
import programEmployeeDirectory from '../portal/program-employee-directory.webp'
import programNewEmployeeEmail from '../portal/program-new-employee-email.png'
import programNewEmployeeComputers from '../portal/program-new-employee-computers.png'
import programResetEmailPassword from '../portal/program-reset-email-password.png'
import programItIssueReport from '../portal/program-it-issue-report.webp'
import programConfigurationReminders from '../portal/program-configuration-reminders.png'
import programAppControl from '../portal/program-app-control.png'
import requestUpload from '../portal/request-upload.webp'
import requestsFromOther from '../portal/requests-from-other-department.png'
import requestsMine from '../portal/requests-my-request.png'
import accounting from '../portal/accounting.png'
import audit from '../portal/audit.svg'
import hr from '../portal/hr.png'
import it from '../portal/it.png'
import legal from '../portal/legal.png'
import ma from '../portal/ma.png'

/**
 * The badge for each department.
 *
 * Generated blue and gold artwork shared by the portal and its department
 * transitions. Source prompts are recorded in build/portal-art-prompts.md.
 *
 * Typed as a total map over `DepartmentId`, so adding a department to the
 * catalogue without cutting its badge is a compile error rather than a broken
 * picture on the home screen.
 */
export const DEPARTMENT_BADGE: Record<DepartmentId, string> = {
  accounting,
  audit,
  hr,
  it,
  legal,
  ma
}

/**
 * The picture on each department's stores program.
 *
 * The common ASSET entrance picture supplied for every department. It is
 * encoded by `make-portal-art.py` like every other portal badge.
 *
 * Total over `DepartmentId` for the same reason as the badges above: a new
 * department without one is a compile error, not a gap on its page.
 */
export const ASSET_ARTWORK: Record<DepartmentId, string> = {
  accounting: programAsset,
  audit: programAsset,
  hr: programAsset,
  it: programAsset,
  legal: programAsset,
  ma: programAsset
}

/**
 * The picture on a program's card, for the programs that have one.
 *
 * Deliberately partial. A program without a picture falls back to the line art
 * `DepartmentScreen` draws for it, so a new tool reaches its card looking like
 * the rest rather than like a gap. Generated department-wide programs share
 * the supplied ASSET and Announcement entrance pictures.
 */
export const PROGRAM_ARTWORK: Partial<Record<ModuleId, string>> = {
  'network-monitor': programNetworkMonitor,
  'time-attendance': programTimeAttendance,
  'attendance-mail-sender': programAttendance,
  'document-mail-sender': programDocuments,
  'email-signature': programEmailSignature,
  'employee-directory': programEmployeeDirectory,
  'new-employee-email': programNewEmployeeEmail,
  'pc-setup': programNewEmployeeComputers,
  'new-employee-computers': programNewEmployeeComputers,
  'reset-email-password': programResetEmailPassword,
  'it-issue-report': programItIssueReport,
  'configuration-reminders': programConfigurationReminders,
  'app-control': programAppControl,
  ...Object.fromEntries(DEPARTMENTS.map((department) => [assetModuleId(department.id), programAsset])),
  ...Object.fromEntries(DEPARTMENTS.map((department) => [announcementModuleId(department.id), programAnnouncement]))
}

/** Artwork used by the Requests section on department pages. */
export const REQUESTS_ARTWORK = requestUpload
export const REQUEST_QUEUE_ARTWORK = { incoming: requestsFromOther, mine: requestsMine }

/*
 * There was a second map here — `DEPARTMENT_BACKDROP`, the large picture on the
 * right of a department's own page, plus `DEPARTMENT_BACKDROP_VIDEO` for the one
 * department (IT) whose picture was a video. The customer asked for that artwork
 * to be taken off the department pages, so both maps went with it.
 *
 * The art was deliberately not deleted: `../portal/backdrop-*.webp` and
 * `../it-infinity.mp4` are still there, and `make-portal-art.py` still encodes
 * the WebP ones. Nothing imports them, so Vite no longer bundles them. Bringing
 * the picture back means restoring a map here and a tag in `GlobeBackdrop.tsx`,
 * not regenerating the artwork.
 */
