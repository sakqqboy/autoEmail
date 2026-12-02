import { unwrapEmployeeResponse, type TcgWorkspaceEmployee } from "../../core/employees/api";
import type { AuthUser } from "../../shared/auth";
import type { AttendanceDay, AttendanceEmployee, AttendanceRecordSet } from "../../shared/attendance";
import type { EmployeeLeaveBalance } from "../../shared/employeeProfile";

export const DEFAULT_TCG_WORKSPACE_URL = "https://tcgworkspace.com";

export interface TcgWorkspaceAuthentication {
     token: string;
     user: AuthUser;
}

export async function authenticateTcgWorkspace(username: string, password: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch): Promise<TcgWorkspaceAuthentication> {
     if (!username.trim() || !password) {
          throw new Error("Employee ID and password are required.");
     }

     const response = await request(new URL("/api/auth/login", normalizedBaseUrl(baseUrl)), {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ username: username.trim(), password }),
          signal: AbortSignal.timeout(30_000),
     });
     const payload = (await response.json().catch(() => null)) as {
          token?: unknown;
          user?: Record<string, unknown>;
          needs_setup?: unknown;
          must_change?: unknown;
          error?: unknown;
     } | null;

     if (!response.ok) {
          throw Object.assign(new Error(typeof payload?.error === "string" ? payload.error : "TCG Workspace login failed."), { status: response.status });
     }
     if (payload?.needs_setup || payload?.must_change) {
          throw Object.assign(new Error("Complete the password setup in TCG Workspace before signing in here."), { status: 403 });
     }
     if (typeof payload?.token !== "string") {
          throw new Error("TCG Workspace login did not return an access token.");
     }

     return { token: payload.token, user: normalizeAuthUser(payload.user, payload.token) };
}

export async function loginToTcgWorkspace(username: string, password: string, baseUrl = DEFAULT_TCG_WORKSPACE_URL, request: typeof fetch = fetch): Promise<string> {
     return (await authenticateTcgWorkspace(username, password, baseUrl, request)).token;
}

export async function fetchTcgEmployees(token: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch): Promise<TcgWorkspaceEmployee[]> {
     if (!token.trim()) throw new Error("A TCG Workspace access token is required.");
     assertFullDirectoryToken(token);

     return fetchTcgEmployeeScope(token, baseUrl, request);
}

/** The server narrows this list to the caller's own team when their role requires it. */
export async function fetchTcgEmployeeScope(token: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch): Promise<TcgWorkspaceEmployee[]> {
     if (!token.trim()) throw new Error("A TCG Workspace access token is required.");

     const url = new URL("/api/items/employees", normalizedBaseUrl(baseUrl));
     const response = await request(url, {
          method: "GET",
          headers: {
               Accept: "application/json",
               Authorization: `Bearer ${token.trim()}`,
          },
          signal: AbortSignal.timeout(30_000),
     });

     if (response.status === 401) {
          throw new Error("TCG Workspace rejected the access token or it has expired.");
     }
     if (response.status === 403) {
          throw new Error("This TCG Workspace account cannot read the complete employee list.");
     }
     if (!response.ok) {
          throw new Error(`TCG Workspace employee API returned HTTP ${response.status}.`);
     }

     return unwrapEmployeeResponse(await response.json());
}

export async function fetchTcgAttendance(token: string, startDate: string, endDate: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch): Promise<AttendanceRecordSet> {
     if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
          throw new Error("A valid attendance period is required.");
     }
     if (startDate > endDate) throw new Error("The attendance period is reversed.");

     const url = new URL("/api/attendance/processed", normalizedBaseUrl(baseUrl));
     url.searchParams.set("startDate", startDate);
     url.searchParams.set("endDate", endDate);
     const response = await request(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token.trim()}` },
          signal: AbortSignal.timeout(30_000),
     });
     if (response.status === 401) throw new Error("TCG Workspace rejected the access token or it has expired.");
     if (response.status === 403) throw new Error("This account is not allowed to read attendance records.");
     if (!response.ok) throw new Error(`TCG Workspace attendance API returned HTTP ${response.status}.`);

     const payload = (await response.json()) as Record<string, unknown>;
     const rawEmployees = Array.isArray(payload.employees) ? payload.employees : [];
     return {
          startDate: stringValue(payload.startDate) || startDate,
          endDate: stringValue(payload.endDate) || endDate,
          employees: rawEmployees.map((raw) => normalizeAttendanceEmployee(raw)).filter((row): row is AttendanceEmployee => !!row),
     };
}

export async function fetchTcgAttendanceMonths(token: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch): Promise<string[]> {
     const response = await request(new URL("/api/attendance/months", normalizedBaseUrl(baseUrl)), {
          headers: { Accept: "application/json", Authorization: `Bearer ${token.trim()}` },
          signal: AbortSignal.timeout(30_000),
     });
     if (!response.ok) throw new Error(`TCG Workspace attendance month API returned HTTP ${response.status}.`);
     const payload = await response.json();
     return (Array.isArray(payload) ? payload : [])
          .filter((value): value is string => typeof value === "string" && /^\d{4}-\d{2}$/.test(value))
          .sort()
          .reverse();
}

/** Calendar-month profile attendance, using TCG Workspace's own employee filter. */
export async function fetchTcgProfileAttendance(
     token: string, employeeId: string, employeeCode: string | null, month: string,
     baseUrl = configuredBaseUrl(), request: typeof fetch = fetch
): Promise<AttendanceEmployee | null> {
     if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("A valid attendance month is required.");
     if (!token.trim() || !employeeId.trim() || employeeId.length > 200) throw new Error("A signed-in employee and profile are required.");
     // The processed-attendance filter is the scanner's user ID, not eid or
     // the employee UUID. Resolve it from the authenticated Workspace roster.
     const directory = await fetchTcgEmployeeScope(token, baseUrl, request);
     const person = directory.find((row) => identifierValue(row.id) === employeeId);
     if (!person) throw new Error("Your employee record could not be found in TCG Workspace.");
     const identifier = identifierValue(person.deviceUserId) || identifierValue(person.device_user_id);
     if (!identifier) throw new Error("TCG Workspace has not linked your employee record to a time-clock user.");
     const url = new URL("/api/attendance/processed", normalizedBaseUrl(baseUrl));
     url.searchParams.set("month", month);
     url.searchParams.set("employee_id", identifier);
     const response = await request(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token.trim()}` },
          signal: AbortSignal.timeout(30_000),
     });
     if (response.status === 401) throw new Error("TCG Workspace sign-in has expired.");
     if (response.status === 403) throw new Error("TCG Workspace does not allow this attendance to be viewed.");
     if (!response.ok) throw new Error(`TCG Workspace attendance API returned HTTP ${response.status}.`);
     const payload: unknown = await response.json();
     if (!payload || typeof payload !== "object") throw new Error("TCG Workspace returned invalid attendance data.");
     const employees = (payload as { employees?: unknown }).employees;
     if (!Array.isArray(employees)) throw new Error("TCG Workspace returned invalid attendance data.");
     const people = employees.map((raw) => normalizeAttendanceEmployee(raw, month)).filter((row): row is AttendanceEmployee => !!row);
     return people.find((row) => row.id === identifier || row.id === employeeId ||
          Boolean(employeeCode && row.employeeCode?.toLowerCase() === employeeCode.toLowerCase())) ?? null;
}

/** Live balances from the same endpoint used by TCG Workspace's employee profile. */
export async function fetchTcgLeaveBalance(
     token: string, employeeId: string, baseUrl = configuredBaseUrl(), request: typeof fetch = fetch
): Promise<EmployeeLeaveBalance[]> {
     const id = employeeId.trim();
     if (!token.trim() || !id || id.length > 200) throw new Error("A signed-in employee and profile are required.");
     const response = await request(new URL(`/api/leaves/balance/${encodeURIComponent(id)}`, normalizedBaseUrl(baseUrl)), {
          headers: { Accept: "application/json", Authorization: `Bearer ${token.trim()}` },
          signal: AbortSignal.timeout(15_000),
     });
     if (response.status === 401) throw new Error("TCG Workspace sign-in has expired.");
     if (response.status === 403) throw new Error("TCG Workspace does not allow this leave balance to be viewed.");
     if (!response.ok) throw new Error(`TCG Workspace leave balance API returned HTTP ${response.status}.`);
     return normalizeLeaveBalance(await response.json());
}

export function normalizeLeaveBalance(payload: unknown): EmployeeLeaveBalance[] {
     if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
     return Object.entries(payload as Record<string, unknown>).flatMap(([code, raw]) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
          const item = raw as Record<string, unknown>;
          if (item.restricted === true) return [];
          const amount = (value: unknown): number | null => {
               if (value === null || value === undefined || value === "") return null;
               const number = Number(value);
               return Number.isFinite(number) ? number : null;
          };
          return [{
               code,
               name: stringValue(item.name) || code,
               quota: amount(item.quota),
               used: amount(item.used),
               remaining: amount(item.remaining),
          }];
     });
}

function normalizeAttendanceEmployee(raw: unknown, month?: string): AttendanceEmployee | null {
     if (!raw || typeof raw !== "object") return null;
     const value = raw as Record<string, unknown>;
     const id = identifierValue(value.user_id) || identifierValue(value.id);
     const name = stringValue(value.user_name) || stringValue(value.employee_name);
     if (!id || !name) return null;
     const daily: Record<string, AttendanceDay> = {};
     if (value.daily && typeof value.daily === "object") {
          for (const [date, entry] of Object.entries(value.daily as Record<string, unknown>)) {
               if (!entry || typeof entry !== "object") continue;
               const fullDate = month && /^\d{1,2}$/.test(date) ? `${month}-${date.padStart(2, "0")}` : date;
               if (!/^\d{4}-\d{2}-\d{2}$/.test(fullDate)) continue;
               const day = entry as Record<string, unknown>;
               const flags = day.flags && typeof day.flags === "object" ? (day.flags as Record<string, unknown>) : {};
               const leave = day.leave && typeof day.leave === "object" ? (day.leave as Record<string, unknown>) : {};
               daily[fullDate] = {
                    date: fullDate,
                    clockIn: nullableString(day.clock_in),
                    clockOut: nullableString(day.clock_out),
                    totalHours: finiteNumber(day.total_hours),
                    status: stringValue(day.status) || "unknown",
                    leaveType: nullableString(leave.code) ?? nullableString(day.leave_type),
                    flags: {
                         isLate: flags.is_late === true,
                         isEarlyOut: flags.is_early_out === true,
                         missingClockOut: flags.missing_clock_out === true,
                    },
               };
          }
     }
     const summary = value.summary && typeof value.summary === "object" ? (value.summary as Record<string, unknown>) : {};
     return {
          id,
          employeeCode: nullableString(value.eid) ?? nullableString(value.employee_id),
          name,
          department: nullableString(value.department),
          team: nullableString(value.team),
          daily,
          summary: {
               daysWorked: finiteNumber(summary.days_worked),
               daysLate: finiteNumber(summary.days_late),
               daysAbsent: finiteNumber(summary.days_absent),
               totalHours: finiteNumber(summary.total_hours),
          },
     };
}

/**
 * `/api/items/employees` returns HTTP 200 even when it has silently narrowed
 * the list to the caller's team. Refuse those roles before syncing; otherwise
 * a Staff token could make every employee outside that team look deleted.
 * This is only a client-side safety check. The server still verifies the JWT.
 */
function assertFullDirectoryToken(token: string): void {
     const parts = token.trim().split(".");
     if (parts.length !== 3 || !parts[1]) {
          throw new Error("The TCG Workspace access token is not a valid JWT.");
     }

     try {
          const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
               role?: unknown;
          };
          const role = typeof payload.role === "string" ? payload.role : "";
          const fullDirectoryRoles = new Set(["Management", "HR", "Super Admin", "Admin", "Admin/HR"]);
          if (!fullDirectoryRoles.has(role)) {
               throw new Error("This TCG Workspace account is limited to a team and cannot synchronize the full employee directory.");
          }
     } catch (error) {
          if (error instanceof Error && error.message.includes("limited to a team")) throw error;
          throw new Error("The TCG Workspace access token payload could not be read.");
     }
}

function normalizedBaseUrl(value: string): string {
     const url = new URL(value);
     if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
          throw new Error("The employee API must use HTTPS.");
     }
     return url.origin;
}

export function configuredBaseUrl(): string {
     return process.env["TCG_WORKSPACE_API_URL"]?.trim() || DEFAULT_TCG_WORKSPACE_URL;
}

function normalizeAuthUser(raw: Record<string, unknown> | undefined, token: string): AuthUser {
     const claims = readTokenClaims(token);
     if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string") {
          throw new Error("TCG Workspace login did not return valid employee details.");
     }

     return {
          id: raw.id,
          employeeId: stringValue(raw.eid) || stringValue(claims.eid) || "",
          name: raw.name,
          username: nullableString(raw.username),
          role: stringValue(raw.role) || stringValue(claims.role) || "Staff",
          designation: nullableString(raw.designation),
          ...(raw.position !== undefined ? { position: nullableString(raw.position) } : {}),
          ...(raw.department !== undefined ? { department: nullableString(raw.department) } : {}),
          email: nullableString(raw.email),
          status: stringValue(raw.status) || "Active",
          entityId: nullableString(raw.entityId),
     };
}

export function readTokenClaims(token: string): Record<string, unknown> {
     const parts = token.trim().split(".");
     if (parts.length !== 3 || !parts[1]) return {};
     try {
          return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
     } catch {
          return {};
     }
}

function stringValue(value: unknown): string {
     return typeof value === "string" ? value.trim() : "";
}

function nullableString(value: unknown): string | null {
     const text = stringValue(value);
     return text || null;
}

function identifierValue(value: unknown): string {
     if (typeof value === "number" && Number.isFinite(value)) return String(value);
     return stringValue(value);
}

function finiteNumber(value: unknown): number {
     const number = typeof value === "number" ? value : Number(value);
     return Number.isFinite(number) ? number : 0;
}
