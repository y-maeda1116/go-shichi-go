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
const JWKS_FETCH_TIMEOUT_MS = 5000
const JWKS_MAX_BYTES = 64 * 1024
// 未知の kid を理由にした再取得の最短間隔（任意の kid による fetch 増幅を防ぐ）
const JWKS_REFETCH_COOLDOWN_MS = 30 * 1000

type JwksCache = { url: string; keys: HonoJsonWebKey[]; fetchedAt: number }
let jwksCache: JwksCache | undefined
let jwksInflight: { url: string; promise: Promise<JwksCache> } | undefined

/** テスト用: JWKS キャッシュを破棄する */
export function resetJwksCache(): void {
  jwksCache = undefined
  jwksInflight = undefined
}

async function fetchJwks(url: string): Promise<JwksCache> {
  const res = await fetch(url, { signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`failed to fetch JWKS: ${res.status}`)
  const length = Number(res.headers.get('content-length') ?? 0)
  if (length > JWKS_MAX_BYTES) throw new Error('JWKS response too large')
  const text = await res.text()
  if (text.length > JWKS_MAX_BYTES) throw new Error('JWKS response too large')
  const data = JSON.parse(text) as { keys?: HonoJsonWebKey[] }
  if (!Array.isArray(data.keys)) throw new Error('invalid JWKS response')
  return { url, keys: data.keys, fetchedAt: Date.now() }
}

/** 同時に走る取得は 1 つの Promise を共有する（in-flight 重複排除） */
function refreshJwks(url: string): Promise<JwksCache> {
  if (jwksInflight && jwksInflight.url === url) return jwksInflight.promise
  const promise = fetchJwks(url)
    .then((entry) => {
      jwksCache = entry
      return entry
    })
    .finally(() => {
      if (jwksInflight?.promise === promise) jwksInflight = undefined
    })
  jwksInflight = { url, promise }
  return promise
}

/**
 * JWKS を返す。kid が指定され、キャッシュ内に無い場合は（クールダウン経過後）1 回だけ再取得する。
 * Access の鍵ローテーションに TTL を待たず追従するため。
 */
async function getJwks(url: string, kid?: string): Promise<HonoJsonWebKey[]> {
  const now = Date.now()
  const cached = jwksCache && jwksCache.url === url ? jwksCache : undefined
  if (cached && now - cached.fetchedAt < JWKS_TTL_MS) {
    const unknownKid = kid !== undefined && !cached.keys.some((k) => k.kid === kid)
    if (!unknownKid || now - cached.fetchedAt < JWKS_REFETCH_COOLDOWN_MS) return cached.keys
  }
  return (await refreshJwks(url)).keys
}

function getKid(token: string): string | undefined {
  try {
    const head = JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))) as { kid?: unknown }
    return typeof head.kid === 'string' ? head.kid : undefined
  } catch {
    return undefined
  }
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

  const { TEAM_DOMAIN: teamDomain, POLICY_AUD: policyAud } = env

  // ローカル開発専用の迂回。ENVIRONMENT=development かつ DEV_AUTH_EMAIL があり、
  // さらに TEAM_DOMAIN / POLICY_AUD が未設定（= 本物の Access 認証を使わない）ときだけ有効。
  // 誤設定で本番に ENVIRONMENT=development が入っても、Access 設定があれば迂回は無効
  if (env.ENVIRONMENT === 'development' && env.DEV_AUTH_EMAIL && !teamDomain && !policyAud) {
    return env.DEV_AUTH_EMAIL
  }

  if (!teamDomain || !policyAud) return undefined

  const token = getAccessToken(c)
  if (!token) return undefined

  try {
    const keys = await getJwks(`https://${teamDomain}/cdn-cgi/access/certs`, getKid(token))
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
