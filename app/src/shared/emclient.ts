/**
 * The vocabulary of the eM Client signature builder: who a signature is for,
 * which house style it is cut in, and what each department's own colours and
 * wording are.
 *
 * The building itself is in `core/emclient/build.ts`. This file is only what
 * both processes need to name the same thing — the renderer draws the form
 * from it, the main process hands it to the builder.
 *
 * ── Why the department list is not `DepartmentId` ─────────────────────────
 *
 * The customer supplied six signature files and the shell opens onto five
 * departments: there is a Management signature, for the Managing Director, and
 * no Management department behind it. Widening `departments.ts` to make the
 * lists match would put a sixth card on the home screen that leads nowhere, so
 * the two lists are allowed to differ and this one says why.
 */
import { departmentFromName } from './departmentContacts'

export type SignatureDepartmentId =
  | 'accounting'
  | 'hr'
  | 'it'
  | 'legal'
  | 'ma'
  | 'management'

/** HR department names are free text; only known names may choose a signature automatically. */
export function signatureDepartmentForHandover(value: string): SignatureDepartmentId | null {
  const name = value.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  const departments: Record<string, SignatureDepartmentId> = {
    accounting: 'accounting', account: 'accounting', finance: 'accounting',
    hr: 'hr', humanresources: 'hr',
    it: 'it', informationtechnology: 'it',
    legal: 'legal',
    ma: 'ma', mergersandacquisitions: 'ma',
    management: 'management', managementdepartment: 'management', executive: 'management',
    บัญชี: 'accounting', ฝ่ายบัญชี: 'accounting', การเงิน: 'accounting',
    บุคคล: 'hr', ฝ่ายบุคคล: 'hr', ทรัพยากรบุคคล: 'hr',
    ไอที: 'it', ฝ่ายไอที: 'it', เทคโนโลยีสารสนเทศ: 'it',
    กฎหมาย: 'legal', ฝ่ายกฎหมาย: 'legal',
    ควบรวมกิจการ: 'ma', ฝ่ายควบรวมกิจการ: 'ma',
    ผู้บริหาร: 'management', ฝ่ายบริหาร: 'management'
  }
  return departments[name] ?? null
}

export interface SignatureDepartment {
  id: SignatureDepartmentId
  /** What the picker calls it. */
  name: string
  /**
   * What eM Client calls the entries it imports — "TCF IT - Somchai", "TCF MA".
   * Its own field because the supplied files write M & A as "MA" there and
   * "MERGERS AND ACQUISITIONS" inside the signature, and neither is the other
   * with punctuation removed.
   */
  entryName: string
  /** The department line printed inside the signature, in full and in caps. */
  label: string
  /** The rule down the left of the signature and across the top of the template. */
  accent: string
  /**
   * The same colour darkened for text. Kept as its own value rather than
   * derived: these came out of the supplied files, and a formula that happened
   * to match five of them would silently invent the sixth.
   */
  ink: string
  /** Legal is a separate company, and says so. */
  company: string
  /** The wordmark across the template's masthead. */
  wordmark: string
  /** Legal is one room along the corridor from everybody else. */
  address: string
}

const SATHORN = '43 South Sathorn Rd., Yannawa, Sathorn, Bangkok 10120'
const TOKYO_CONSULTING = 'TOKYO CONSULTING FIRM CO., LTD.'

export const SIGNATURE_DEPARTMENTS: readonly SignatureDepartment[] = [
  {
    id: 'accounting',
    name: 'Accounting',
    entryName: 'Accounting',
    label: 'ACCOUNTING',
    accent: '#1B7A5E',
    ink: '#12604A',
    company: TOKYO_CONSULTING,
    wordmark: 'TOKYO CONSULTING FIRM',
    address: `Room 184, 18th Floor, Thai CC Tower, ${SATHORN}`
  },
  {
    id: 'hr',
    name: 'HR',
    entryName: 'HR',
    label: 'HUMAN RESOURCES',
    accent: '#C25F41',
    ink: '#A44E36',
    company: TOKYO_CONSULTING,
    wordmark: 'TOKYO CONSULTING FIRM',
    address: `Room 184, 18th Floor, Thai CC Tower, ${SATHORN}`
  },
  {
    id: 'it',
    name: 'IT',
    entryName: 'IT',
    label: 'INFORMATION TECHNOLOGY',
    accent: '#5A4CAE',
    ink: '#4B3F91',
    company: TOKYO_CONSULTING,
    wordmark: 'TOKYO CONSULTING FIRM',
    address: `Room 184, 18th Floor, Thai CC Tower, ${SATHORN}`
  },
  {
    id: 'legal',
    name: 'Legal',
    entryName: 'Legal',
    label: 'LEGAL',
    accent: '#2E5F9E',
    ink: '#204779',
    company: 'TCF LEGAL FIRM CO., LTD.',
    wordmark: 'TCF LEGAL FIRM',
    address: `Room 183, 18th Floor, Thai CC Tower, ${SATHORN}`
  },
  {
    id: 'ma',
    name: 'M & A',
    entryName: 'MA',
    label: 'MERGERS AND ACQUISITIONS',
    accent: '#247F89',
    ink: '#185F67',
    company: TOKYO_CONSULTING,
    wordmark: 'TOKYO CONSULTING FIRM',
    address: `Room 184, 18th Floor, Thai CC Tower, ${SATHORN}`
  },
  {
    id: 'management',
    name: 'Management',
    entryName: 'Management',
    label: 'MANAGEMENT',
    accent: '#C0983F',
    ink: '#856520',
    company: TOKYO_CONSULTING,
    wordmark: 'TOKYO CONSULTING FIRM',
    address: `Room 184, 18th Floor, Thai CC Tower, ${SATHORN}`
  }
] as const

/** The switchboard, identical on every signature the firm has issued. */
export const DIRECT_LINE = '02-210-0038'
export const OFFICE_PHONE = '+66 (0)2-210-0038'
export const WEBSITE = 'www.tokyoconsultingfirm.com/thailand'
export const WEBSITE_URL = 'https://www.tokyoconsultingfirm.com/thailand'

/**
 * A house style: one way of setting the three pieces eM Client wants.
 *
 * There is one today, the set the customer supplied. It is an id and a list
 * rather than a hard-coded layout so that a second set is a second entry here
 * and a second branch in the builder, not a rewrite.
 */
export type SignatureStyleId = 'start-emclients-2029'

export interface SignatureStyle {
  id: SignatureStyleId
  name: string
  /** What the operator is choosing between, in one line. */
  summary: string
}

export const SIGNATURE_STYLES: readonly SignatureStyle[] = [
  {
    id: 'start-emclients-2029',
    name: 'Start Emclients 2029',
    summary:
      'Department rule down the left, name in Georgia, contact block, and a white masthead template.'
  }
] as const

/** Everything the builder needs about the person the signature is for. */
export interface SignatureRequest {
  style: SignatureStyleId
  department: SignatureDepartmentId
  /** As it should read on the signature, not as the directory stores it. */
  name: string
  /** The line under the name — "Senior Accountant", "Managing Director". */
  jobTitle?: string
  email: string
  mobile: string
  output?: 'all' | 'signatures' | 'template'
}

/** Fill a signature from the company directory. */
export function signatureDetailsFromDirectory(
  employee: import('./organization').StoredEmployee
): Pick<SignatureRequest, 'department' | 'name' | 'jobTitle' | 'email' | 'mobile'> & { departmentNeedsReview: boolean } {
  const directoryDepartment = employee.externalDepartment?.trim() ||
    (employee.organizationUnitType === 'DEPARTMENT' ? employee.organizationUnitName : null)
  const department = directoryDepartment
    ? SIGNATURE_DEPARTMENTS.find(entry => entry.id === departmentFromName(directoryDepartment))?.id ?? signatureDepartmentForHandover(directoryDepartment)
    : null
  return {
    department: department ?? 'it',
    departmentNeedsReview: department === null,
    name: employee.fullName.trim(),
    jobTitle: employee.positionName?.trim() || employee.externalPosition?.trim() || '',
    email: employee.email?.trim() ?? '',
    mobile: employee.phone?.trim() || ''
  }
}

export interface SignatureShareRequest {
  request: SignatureRequest
  senderProfileId: string
}

export interface SignatureShareResult {
  recipient: string
  sender: string
  archiveName: string
  sentAt: string
}

export function findSignatureDepartment(
  id: SignatureDepartmentId
): SignatureDepartment | undefined {
  return SIGNATURE_DEPARTMENTS.find((department) => department.id === id)
}

export function findSignatureStyle(id: SignatureStyleId): SignatureStyle | undefined {
  return SIGNATURE_STYLES.find((style) => style.id === id)
}

/**
 * What is missing, in the order the form asks for it. An empty list means the
 * request can be built.
 */
export function signatureProblems(request: SignatureRequest): string[] {
  if (!request || typeof request !== 'object') return ['Enter the signature details.']
  if (['name', 'email', 'mobile', 'department', 'style'].some((key) => typeof request[key as keyof SignatureRequest] !== 'string') ||
      (request.jobTitle !== undefined && typeof request.jobTitle !== 'string')) return ['Enter valid text in each field.']
  const problems: string[] = []
  if (!request.name.trim()) problems.push('Enter the name as it should appear.')
  if (!findSignatureDepartment(request.department)) problems.push('Choose a department.')
  if (!findSignatureStyle(request.style)) problems.push('Choose a style.')
  // Deliberately loose. An address the firm uses that this refused would be a
  // bug the operator cannot work around, and eM Client is the thing that has to
  // accept it, not this.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.email.trim())) {
    problems.push('Enter a valid email address.')
  }
  if (!request.mobile.trim()) problems.push('Enter the mobile number.')
  else if (!/^[+\d\s().-]+$/.test(request.mobile.trim()) || request.mobile.replace(/\D/g, '').length < 7 || request.mobile.replace(/\D/g, '').length > 15) problems.push('Enter a valid mobile number (7–15 digits).')
  if (request.output !== undefined && !['all', 'signatures', 'template'].includes(request.output)) problems.push('Choose what to export.')
  if ([request.name, request.jobTitle ?? '', request.email, request.mobile].some((value) => /[\x00-\x1f]/.test(value) || value.length > 254)) problems.push('Use one line per field, up to 254 characters.')
  return problems
}
