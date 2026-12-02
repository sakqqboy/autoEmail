export interface AuthUser {
  id: string
  employeeId: string
  name: string
  username: string | null
  role: string
  designation: string | null
  position?: string | null
  department?: string | null
  email: string | null
  status: string
  entityId: string | null
}

/** Safe session data that may cross into the renderer. The JWT never does. */
export interface AuthSession {
  needsAutomaticEnrollment?: boolean
  user: AuthUser
  signedInAt: string
  expiresAt: string | null
}

export interface LoginRequest {
  employeeId: string
  remember?: boolean
  password: string
}

