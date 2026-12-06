import { createMiddleware } from 'hono/factory'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    return new URL(value).origin
  } catch {
    return undefined
  }
}

/**
 * 状態を変えるリクエスト（POST/PUT/PATCH/DELETE）に対し、Origin（無ければ Referer）が
 * 同一オリジン、または ALLOWED_ORIGINS に含まれることを確認する。
 * どちらのヘッダーも無い／解釈できない場合は拒否（CSRF 対策。CF_Authorization Cookie は SameSite=None のため）。
 */
export const sameOriginMiddleware = createMiddleware(async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next()

  const raw = c.req.header('Origin')
  // Origin: null（サンドボックス iframe 等）は Referer にフォールバックせず拒否する
  const source = raw !== undefined ? originOf(raw) : originOf(c.req.header('Referer'))

  const allowed = ((c.env as { ALLOWED_ORIGINS?: string } | undefined)?.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)

  if (source && (source === new URL(c.req.url).origin || allowed.includes(source))) {
    return next()
  }
  return c.json({ success: false, error: '不正なリクエスト元です' }, 403)
})
