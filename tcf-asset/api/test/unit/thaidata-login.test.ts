import { describe, expect, it, vi } from 'vitest'
import { createThaiDataLogin } from '../../src/modules/provisioning/thaidata-login.ts'

describe('THAI DATA attended renewal sign-in', () => {
  it('exchanges the encrypted account and an optional trusted device for an access token', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: { accessToken: 'header.payload.signature' }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const login = createThaiDataLogin({ baseUrl: 'https://auth-api.example', fetch: request })

    await expect(login.begin('admin@example.com', 'private-password', 'trusted-device'))
      .resolves.toEqual({
        status: 'authenticated',
        accessToken: 'header.payload.signature',
        deviceToken: null,
        deviceTokenExpiresAt: null
      })
    expect(request).toHaveBeenCalledOnce()
    expect(request.mock.calls[0]?.[0]).toBe('https://auth-api.example/user/login')
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      email: 'admin@example.com', password: 'private-password', deviceToken: 'trusted-device'
    })
  })

  it('returns a two-factor challenge without exposing it in an error', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: { refcode: 'challenge-reference' }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const login = createThaiDataLogin({ baseUrl: 'https://auth-api.example', fetch: request })

    await expect(login.begin('admin@example.com', 'private-password')).resolves.toEqual({
      status: 'verification_required', referenceCode: 'challenge-reference'
    })
  })

  it('confirms the official provider challenge and requests trusted-device memory', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: {
        accessToken: 'fresh.header.signature',
        deviceToken: 'new-trusted-device',
        deviceTokenExpiresAt: '2030-01-02T03:04:05.000Z'
      }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const login = createThaiDataLogin({ baseUrl: 'https://auth-api.example', fetch: request })

    await expect(login.confirm('challenge-reference', '123456')).resolves.toEqual({
      status: 'authenticated',
      accessToken: 'fresh.header.signature',
      deviceToken: 'new-trusted-device',
      deviceTokenExpiresAt: '2030-01-02T03:04:05.000Z'
    })
    expect(request.mock.calls[0]?.[0]).toBe('https://auth-api.example/user/login/2fa-confirm')
    expect(request.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual(expect.objectContaining({
      key: '123456',
      refcode: 'challenge-reference',
      rememberDevice: true
    }))
  })

  it('does not expose a rejected provider response or submitted secrets', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ message: 'echoed private-password and 123456' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    ))
    const login = createThaiDataLogin({ baseUrl: 'https://auth-api.example', fetch: request })

    let failure: unknown
    try {
      await login.begin('admin@example.com', 'private-password')
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message).toContain('did not accept')
    expect(message).not.toContain('private-password')
    expect(message).not.toContain('123456')
  })
})
