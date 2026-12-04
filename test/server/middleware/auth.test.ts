// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import { authMiddleware, getEmailFromHeader, resetJwksCache } from '@/server/middleware/auth'

const TEAM_DOMAIN = 'example.cloudflareaccess.com'
const POLICY_AUD = 'test-aud-tag'
const KID = 'test-kid'

type KeyPair = { privateKey: CryptoKey; jwk: HonoJsonWebKey }

async function generateKeyPair(kid: string): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as HonoJsonWebKey
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } }
}

async function signToken(
  privateKey: CryptoKey,
  overrides: Record<string, unknown> = {},
  kid = KID,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    email: 'verified@example.com',
    aud: [POLICY_AUD],
    iss: `https://${TEAM_DOMAIN}`,
    iat: now,
    nbf: now,
    exp: now + 3600,
    ...overrides,
  }
  // kid をヘッダーに載せるため、hono の sign ではなく手組みで署名する
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = enc({ alg: 'RS256', typ: 'JWT', kid })
  const body = enc(payload)
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${head}.${body}`))
  return `${head}.${body}.${Buffer.from(sig).toString('base64url')}`
}

const ENV = { TEAM_DOMAIN, POLICY_AUD, DATABASE_URL: 'postgres://dummy' }

function createApp() {
  const app = new Hono()
  app.get('/test', async (c) => c.json({ email: (await getEmailFromHeader(c)) ?? null }))
  return app
}

let good: KeyPair
let other: KeyPair

beforeAll(async () => {
  good = await generateKeyPair(KID)
  other = await generateKeyPair(KID)
})

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  resetJwksCache()
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ keys: [good.jwk] }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function emailFor(headers: Record<string, string>, env: Record<string, unknown> = ENV) {
  const res = await createApp().request('/test', { headers }, env)
  return (await res.json()).email as string | null
}

describe('getEmailFromHeader (Cloudflare Access JWT verification)', () => {
  it('returns email from a validly signed Cf-Access-Jwt-Assertion header', async () => {
    const token = await signToken(good.privateKey)
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBe('verified@example.com')
    expect(fetchMock).toHaveBeenCalledWith(
      `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('accepts a validly signed CF_Authorization cookie', async () => {
    const token = await signToken(good.privateKey)
    expect(await emailFor({ cookie: `foo=bar; CF_Authorization=${token}` })).toBe('verified@example.com')
  })

  it('ignores the spoofable Cf-Access-Authenticated-User-Email header', async () => {
    expect(await emailFor({ 'Cf-Access-Authenticated-User-Email': 'attacker@example.com' })).toBeNull()
  })

  it('ignores a spoofed email header even when a valid JWT for another user is present', async () => {
    const token = await signToken(good.privateKey)
    const email = await emailFor({
      'Cf-Access-Jwt-Assertion': token,
      'Cf-Access-Authenticated-User-Email': 'attacker@example.com',
    })
    expect(email).toBe('verified@example.com')
  })

  it('rejects an unsigned/forged JWT in the cookie (payload only decoded)', async () => {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const forged = `${enc({ alg: 'RS256', kid: KID })}.${enc({ email: 'admin@example.com' })}.AAAA`
    expect(await emailFor({ cookie: `CF_Authorization=${forged}` })).toBeNull()
  })

  it('rejects a JWT signed with a different private key', async () => {
    const token = await signToken(other.privateKey)
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('rejects alg=none and HS256 tokens', async () => {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const none = `${enc({ alg: 'none', typ: 'JWT', kid: KID })}.${enc({ email: 'a@example.com' })}.`
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': none })).toBeNull()
    const hs = await sign({ email: 'a@example.com', aud: POLICY_AUD, iss: `https://${TEAM_DOMAIN}` }, 'secret', 'HS256')
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': hs })).toBeNull()
  })

  it('rejects an expired JWT', async () => {
    const past = Math.floor(Date.now() / 1000) - 7200
    const token = await signToken(good.privateKey, { iat: past - 100, nbf: past - 100, exp: past })
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('rejects a JWT whose aud does not match POLICY_AUD', async () => {
    const token = await signToken(good.privateKey, { aud: ['another-app'] })
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('rejects a JWT whose iss does not match the team domain', async () => {
    const token = await signToken(good.privateKey, { iss: 'https://evil.cloudflareaccess.com' })
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('rejects a JWT without an email claim', async () => {
    const token = await signToken(good.privateKey, { email: undefined })
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('returns undefined when TEAM_DOMAIN / POLICY_AUD are not configured (fail closed)', async () => {
    const token = await signToken(good.privateKey)
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token }, { DATABASE_URL: 'x' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns undefined when the JWKS cannot be fetched', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }))
    const token = await signToken(good.privateKey)
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('returns undefined when no auth info is present', async () => {
    expect(await emailFor({})).toBeNull()
  })

  it('caches the JWKS between requests', async () => {
    const token = await signToken(good.privateKey)
    await emailFor({ 'Cf-Access-Jwt-Assertion': token })
    await emailFor({ 'Cf-Access-Jwt-Assertion': token })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('honours DEV_AUTH_EMAIL only when ENVIRONMENT=development', async () => {
    expect(await emailFor({}, { ENVIRONMENT: 'development', DEV_AUTH_EMAIL: 'dev@example.com' })).toBe('dev@example.com')
    expect(await emailFor({}, { ENVIRONMENT: 'production', DEV_AUTH_EMAIL: 'dev@example.com' })).toBeNull()
    expect(await emailFor({}, { DEV_AUTH_EMAIL: 'dev@example.com' })).toBeNull()
  })

  it('disables the DEV_AUTH_EMAIL bypass when TEAM_DOMAIN or POLICY_AUD is configured', async () => {
    const dev = { ENVIRONMENT: 'development', DEV_AUTH_EMAIL: 'dev@example.com' }
    expect(await emailFor({}, { ...dev, ...ENV })).toBeNull()
    expect(await emailFor({}, { ...dev, TEAM_DOMAIN })).toBeNull()
    expect(await emailFor({}, { ...dev, POLICY_AUD })).toBeNull()
  })

  it('shares a single in-flight JWKS fetch between concurrent requests', async () => {
    const token = await signToken(good.privateKey)
    const results = await Promise.all([
      emailFor({ 'Cf-Access-Jwt-Assertion': token }),
      emailFor({ 'Cf-Access-Jwt-Assertion': token }),
      emailFor({ 'Cf-Access-Jwt-Assertion': token }),
    ])
    expect(results).toEqual(['verified@example.com', 'verified@example.com', 'verified@example.com'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns undefined when the JWKS response is too large', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ keys: [good.jwk], pad: 'x'.repeat(70000) }), { status: 200 }),
    )
    const token = await signToken(good.privateKey)
    expect(await emailFor({ 'Cf-Access-Jwt-Assertion': token })).toBeNull()
  })

  it('refetches the JWKS once when the kid is unknown (after the cooldown) and picks up rotated keys', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const oldToken = await signToken(good.privateKey)
      expect(await emailFor({ 'Cf-Access-Jwt-Assertion': oldToken })).toBe('verified@example.com')
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const rotated = await generateKeyPair('rotated-kid')
      fetchMock.mockImplementation(
        async () => new Response(JSON.stringify({ keys: [good.jwk, rotated.jwk] }), { status: 200 }),
      )
      const newToken = await signToken(rotated.privateKey, {}, 'rotated-kid')

      // クールダウン内は再取得しない
      expect(await emailFor({ 'Cf-Access-Jwt-Assertion': newToken })).toBeNull()
      expect(fetchMock).toHaveBeenCalledTimes(1)

      vi.setSystemTime(Date.now() + 31_000)
      expect(await emailFor({ 'Cf-Access-Jwt-Assertion': newToken })).toBe('verified@example.com')
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('authMiddleware', () => {
  function createProtectedApp() {
    const app = new Hono()
    app.use('*', authMiddleware)
    app.get('/api/secret', (c) => c.json({ ok: true }))
    return app
  }

  it('returns 401 for a spoofed email header without a valid JWT', async () => {
    const res = await createProtectedApp().request(
      '/api/secret',
      { headers: { 'Cf-Access-Authenticated-User-Email': 'attacker@example.com' } },
      ENV,
    )
    expect(res.status).toBe(401)
  })

  it('returns 401 for a JWT signed with the wrong key', async () => {
    const token = await signToken(other.privateKey)
    const res = await createProtectedApp().request(
      '/api/secret',
      { headers: { 'Cf-Access-Jwt-Assertion': token } },
      ENV,
    )
    expect(res.status).toBe(401)
  })
})
