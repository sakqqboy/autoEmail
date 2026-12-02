// Isolated UI fixtures. No real credentials, directory access, or email operations.
const { contextBridge } = require('electron')
const ok = (value) => ({ ok: true, value })
contextBridge.exposeInMainWorld('api', {
  auth: {
    session: async () => ok(null),
    login: async () => ok({ user: { id: 'test', employeeId: 'TEST001', name: 'Preview User', role: 'HR' }, signedInAt: new Date().toISOString(), expiresAt: null }),
    logout: async () => ok(null)
  },
  onRunProgress: () => () => {},
  organization: {
    employees: async () => ok([{ id: 'test', fullName: 'Example Team Member', isActive: true, externalDepartment: 'HR', email: 'team@example.com' }]),
    catalog: async () => ok({ units: [], positions: [] })
  }
})
