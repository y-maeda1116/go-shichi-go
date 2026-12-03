// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/server/routes/pages', async () => {
  const { Hono } = await import('hono')
  return { default: new Hono() }
})

import app from '@/app'

async function preflight(origin: string, env: Record<string, unknown>) {
  return app.request(
    '/api/posts',
    { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } },
    env,
  )
}

describe('CORS', () => {
  it('does not send Access-Control-Allow-Origin when ALLOWED_ORIGINS is unset', async () => {
    const res = await preflight('https://evil.example.com', {})
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('does not allow origins outside ALLOWED_ORIGINS', async () => {
    const res = await preflight('https://evil.example.com', { ALLOWED_ORIGINS: 'https://app.example.com' })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('allows origins listed in ALLOWED_ORIGINS', async () => {
    const res = await preflight('https://app.example.com', {
      ALLOWED_ORIGINS: 'https://other.example.com, https://app.example.com',
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com')
  })
})
