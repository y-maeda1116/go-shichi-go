import { createMiddleware } from 'hono/factory'
import { neonConfig } from '@neondatabase/serverless'

type LocalDbEnv = {
  ENVIRONMENT?: string
  TEAM_DOMAIN?: string
  POLICY_AUD?: string
  LOCAL_NEON_FETCH_ENDPOINT?: string
}

/**
 * ローカル開発・e2e テスト専用。Neon の HTTP API の送り先を、ローカルのプロキシ
 * （Postgres の前に置く local-neon-http-proxy）に差し替える URL を返す。
 *
 * 次のすべてを満たすときだけ差し替える（auth.ts の DEV_AUTH_EMAIL の迂回と同じ条件）。
 * - ENVIRONMENT=development
 * - LOCAL_NEON_FETCH_ENDPOINT が http(s) の URL
 * - TEAM_DOMAIN / POLICY_AUD が未設定（= 本物の Access 認証を使わない）
 * 誤って本番に ENVIRONMENT=development が入っても、Access 設定があれば差し替えない。
 */
export function localNeonFetchEndpoint(env: LocalDbEnv | undefined): string | undefined {
  if (!env) return undefined
  const { ENVIRONMENT, TEAM_DOMAIN, POLICY_AUD, LOCAL_NEON_FETCH_ENDPOINT: endpoint } = env
  if (ENVIRONMENT !== 'development' || TEAM_DOMAIN || POLICY_AUD || !endpoint) return undefined
  try {
    const url = new URL(endpoint)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

/** 条件を満たすときだけ neonConfig.fetchEndpoint を差し替える */
export const localDbMiddleware = createMiddleware(async (c, next) => {
  const endpoint = localNeonFetchEndpoint(c.env as LocalDbEnv | undefined)
  if (endpoint) neonConfig.fetchEndpoint = endpoint
  await next()
})
