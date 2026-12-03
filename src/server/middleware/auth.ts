import { createMiddleware } from 'hono/factory'
import { verifyWithJwks } from 'hono/jwt'
import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import type { Context } from 'hono'
import type { AuthUser } from '@/types'

type AccessBindings = {
  DATABASE_URL: string
  TEAM_DOMAIN?: string
  POLICY_AUD?: string
  ENVIRONMENT?: string
  DEV_AUTH_EMAIL?: string
}

type Env = {
  Variables: { user: AuthUser }
  Bindings: AccessBindings
}

const JWKS_TTL_MS = 5 * 60 * 1000
let jwksCache: { url: string; keys: HonoJsonWebKey[]; fetchedAt: number } | undefined

/** テスト用: JWKS キャッシュを破棄する */
export function resetJwksCache(): void {
  jwksCache = undefined
}

async function getJwks(url: string): Promise<HonoJsonWebKey[]> {
  const now = Date.now()
  if (jwksCache && jwksCache.url === url && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`failed to fetch JWKS: ${res.status}`)
  const data = (await res.json()) as { keys?: HonoJsonWebKey[] }
  if (!Array.isArray(data.keys)) throw new Error('invalid JWKS response')
  jwksCache = { url, keys: data.keys, fetchedAt: now }
  return data.keys
}

function getAccessToken(c: Context): string | undefined {
  const assertion = c.req.header('Cf-Access-Jwt-Assertion')
  if (assertion) return assertion

  const cookie = c.req.header('cookie') || ''
  const match = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)
  return match?.[1]
}

/**
 * Cloudflare Access の JWT を JWKS で署名検証し、iss / aud / exp を確認したうえで
 * 検証済みの email のみを返す。Cf-Access-Authenticated-User-Email ヘッダーは信用しない。
 * TEAM_DOMAIN / POLICY_AUD が未設定の場合は常に未認証（fail closed）。
 */
async function getEmailFromAccess(c: Context): Promise<string | undefined> {
  const env = (c.env ?? {}) as Partial<AccessBindings>

  // ローカル開発専用の迂回。ENVIRONMENT=development（.dev.vars）のときだけ有効
  if (env.ENVIRONMENT === 'development' && env.DEV_AUTH_EMAIL) {
    return env.DEV_AUTH_EMAIL
  }

  const { TEAM_DOMAIN: teamDomain, POLICY_AUD: policyAud } = env
  if (!teamDomain || !policyAud) return undefined

  const token = getAccessToken(c)
  if (!token) return undefined

  try {
    const keys = await getJwks(`https://${teamDomain}/cdn-cgi/access/certs`)
    const payload = await verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ['RS256'],
      verification: { iss: `https://${teamDomain}`, aud: policyAud },
    })
    return typeof payload.email === 'string' && payload.email ? payload.email : undefined
  } catch {
    return undefined
  }
}

export const authMiddleware = createMiddleware<Env>(async (c, next) => {
  const email = await getEmailFromAccess(c)

  if (!email) {
    return c.json({ success: false, error: '認証が必要です' }, 401)
  }

  const { getDb } = await import('@/server/db/client')
  const { findUserByEmail } = await import('@/server/db/queries')
  const db = getDb(c.env.DATABASE_URL)
  const user = await findUserByEmail(db, email)

  if (!user) {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ success: false, error: 'プロフィール登録が必要です' }, 403)
    }
    return c.redirect('/register')
  }

  c.set('user', {
    id: user.id,
    accessEmail: user.accessEmail,
    displayName: user.displayName,
    bio: user.bio,
    iconUrl: user.iconUrl,
  })

  await next()
})

export const optionalAuthMiddleware = createMiddleware<Env>(async (c, next) => {
  const email = await getEmailFromAccess(c)

  if (email) {
    const { getDb } = await import('@/server/db/client')
    const { findUserByEmail } = await import('@/server/db/queries')
    const db = getDb(c.env.DATABASE_URL)
    const user = await findUserByEmail(db, email)

    if (user) {
      c.set('user', {
        id: user.id,
        accessEmail: user.accessEmail,
        displayName: user.displayName,
        bio: user.bio,
        iconUrl: user.iconUrl,
      })
    }
  }

  await next()
})

export async function getEmailFromHeader(c: Context): Promise<string | undefined> {
  return getEmailFromAccess(c)
}
