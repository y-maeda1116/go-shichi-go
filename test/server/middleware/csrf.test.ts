// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { sameOriginMiddleware } from '@/server/middleware/csrf'

function createApp() {
  const app = new Hono()
  app.use('*', sameOriginMiddleware)
  app.get('/x', (c) => c.text('ok'))
  app.post('/x', (c) => c.text('ok'))
  app.delete('/x', (c) => c.text('ok'))
  return app
}

const URL_ = 'https://app.example.com/x'
const post = (headers: Record<string, string> = {}, env: Record<string, unknown> = {}, method = 'POST') =>
  createApp().request(URL_, { method, headers }, env)

describe('sameOriginMiddleware', () => {
  it('allows GET without Origin', async () => {
    expect((await createApp().request(URL_)).status).toBe(200)
  })

  it('allows POST from the same origin', async () => {
    expect((await post({ Origin: 'https://app.example.com' })).status).toBe(200)
  })

  it('rejects POST from a different origin', async () => {
    expect((await post({ Origin: 'https://evil.example.com' })).status).toBe(403)
  })

  it('rejects DELETE from a different origin', async () => {
    expect((await post({ Origin: 'https://evil.example.com' }, {}, 'DELETE')).status).toBe(403)
  })

  it('rejects Origin: null even with a same-origin Referer', async () => {
    expect((await post({ Origin: 'null', Referer: 'https://app.example.com/register' })).status).toBe(403)
  })

  it('falls back to Referer when Origin is absent', async () => {
    expect((await post({ Referer: 'https://app.example.com/register' })).status).toBe(200)
    expect((await post({ Referer: 'https://evil.example.com/page' })).status).toBe(403)
  })

  it('rejects POST with neither Origin nor Referer', async () => {
    expect((await post()).status).toBe(403)
  })

  it('allows origins listed in ALLOWED_ORIGINS', async () => {
    const env = { ALLOWED_ORIGINS: 'https://other.example.com, https://trusted.example.com' }
    expect((await post({ Origin: 'https://trusted.example.com' }, env)).status).toBe(200)
    expect((await post({ Origin: 'https://evil.example.com' }, env)).status).toBe(403)
  })
})
