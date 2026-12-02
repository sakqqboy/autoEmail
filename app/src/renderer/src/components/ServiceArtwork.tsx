import reference from '@renderer/assets/portal/home-reference.png'
import attendance from '@renderer/assets/portal/service-attendance.webp'
import support from '@renderer/assets/portal/service-support.webp'
import documentRequest from '@renderer/assets/portal/program-document-request.webp'
import { ASSET_ARTWORK, PROGRAM_ARTWORK } from '@renderer/assets/departments'
import { DEPARTMENTS, announcementModuleId, assetModuleId } from '@shared/departments'

/** Metal, blue and gold badges shared by the home service shortcuts. */
const BADGES: Record<string, string> = {
  'network-monitor': PROGRAM_ARTWORK['network-monitor']!,
  attendance,
  documents: documentRequest,
  'it-support': support,
  'document-mail-sender': PROGRAM_ARTWORK['document-mail-sender']!,
  'attendance-mail-sender': PROGRAM_ARTWORK['attendance-mail-sender']!,
  'employee-directory': PROGRAM_ARTWORK['employee-directory']!,
  'email-signature': PROGRAM_ARTWORK['email-signature']!,
  'new-employee-email': PROGRAM_ARTWORK['new-employee-email']!,
  'pc-setup': PROGRAM_ARTWORK['pc-setup']!,
  'new-employee-computers': PROGRAM_ARTWORK['new-employee-computers']!,
  'reset-email-password': PROGRAM_ARTWORK['reset-email-password']!,
  'it-issue-report': PROGRAM_ARTWORK['it-issue-report']!,
  'configuration-reminders': PROGRAM_ARTWORK['configuration-reminders']!,
  'app-control': PROGRAM_ARTWORK['app-control']!,
  // One per department: `asset-it` is the IT store's own picture, with IT on
  // its nameplate. Spread rather than listed, for the same reason the programs
  // themselves are generated — a new department brings its own.
  ...Object.fromEntries(DEPARTMENTS.map((department) => [assetModuleId(department.id), ASSET_ARTWORK[department.id]])),
  ...Object.fromEntries(DEPARTMENTS.map((department) => [
    announcementModuleId(department.id),
    PROGRAM_ARTWORK[announcementModuleId(department.id)]!
  ]))
}

/** Original artwork, displayed through an SVG viewport; the reference file stays intact. */
const CROPS: Record<string, string> = {
  attendance: '202 386 126 111',
  documents: '518 385 112 111',
  'it-support': '821 385 120 111',
  'attendance-mail-sender': '202 386 126 111',
  'document-mail-sender': '518 385 112 111',
  'employee-directory': '350 666 76 57',
  announcements: '124 825 54 49'
}

export function ServiceArtwork({ service }: { service: string }): React.JSX.Element {
  if (BADGES[service]) return <img className={`service-artwork service-artwork--badge service-artwork--${service}`} src={BADGES[service]} alt="" draggable={false} />
  return <svg className={`service-artwork service-artwork--${service}`} viewBox={CROPS[service] || CROPS.documents} aria-hidden="true" focusable="false">
    <image href={reference} width="1672" height="941" />
  </svg>
}
