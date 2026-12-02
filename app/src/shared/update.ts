export interface UpdateStatus {
  phase: 'checking' | 'downloading' | 'verifying' | 'installing' | 'error'
  message: string
  progress: number | null
  version?: string
}

export interface UpdateBridge {
  status(): Promise<UpdateStatus>
  retry(): Promise<void>
  quit(): Promise<void>
}
