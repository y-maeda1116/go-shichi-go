// @vitest-environment node
import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { Hono } from 'hono'
import { sameOriginMiddleware } from '@/server/middleware/csrf'

// 別途の検証で確かめた性質を、実装そのものに当てるプロパティベーステスト。

const SELF = 'https://app.example.com'
const URL_ = `${SELF}/x`

function createApp() {
  const app = new Hono()
  app.use('*', sameOriginMiddleware)
  app.all('/x', (c) => c.text('ok'))
  return app
}
const app = createApp()

const ORIGINS = [SELF, 'https://evil.example.com', 'https://ok.example.org', 'http://app.example.com', 'https://app.example.com:8443', 'https://sub.app.example.com', 'https://ok.example.orgx', 'https://ok.example.or', 'https://ok.example.org.evil.com']
const ALLOWED = ['https://ok.example.org', 'https://partner.example.net']

type H = { kind: 'absent' } | { kind: 'unparsable'; raw: string } | { kind: 'origin'; raw: string; origin: string }

// ヘッダー値: 無い / 読めない / 読める（URL の形で、パスや大文字小文字を混ぜる）
const header: fc.Arbitrary<H> = fc.oneof(
  fc.constant<H>({ kind: 'absent' }),
  fc.constantFrom('null', '', 'not a url', '://x', 'app.example.com').map<H>((raw) => ({ kind: 'unparsable', raw })),
  fc.tuple(fc.constantFrom(...ORIGINS, ...ALLOWED), fc.constantFrom('', '/', '/register', '/a/b?q=1')).map<H>(([o, p]) => ({
    kind: 'origin',
    raw: o + p,
    origin: o,
  })),
)

// モデル
function model(origin: H, referer: H, allowed: string[]): boolean {
  const src = (h: H) => (h.kind === 'origin' ? h.origin : undefined)
  const s = origin.kind === 'absent' ? src(referer) : src(origin)
  return s !== undefined && (s === SELF || allowed.includes(s))
}

const send = (method: string, origin: H, referer: H, allowed: string[]) => {
  const headers: Record<string, string> = {}
  if (origin.kind !== 'absent') headers.Origin = origin.raw
  if (referer.kind !== 'absent') headers.Referer = referer.raw
  return app.request(URL_, { method, headers }, { ALLOWED_ORIGINS: allowed.join(',') })
}

// 空の Origin ヘッダーはフェッチ実装によって扱いが変わるので生成から外す
const noEmptyOrigin = (o: H) => !(o.kind === 'unparsable' && o.raw === '')
const unsafeMethod = fc.constantFrom('POST', 'PUT', 'PATCH', 'DELETE')
const allowedList = fc.oneof(fc.constant([]), fc.subarray(ALLOWED), fc.constant([' ' + ALLOWED[0] + ' ', '', ALLOWED[1]]))
const normAllowed = (a: string[]) => a.map((s) => s.trim()).filter(Boolean)

describe('sameOriginMiddleware (property)', () => {
  it('性質 1: 状態を変えるリクエストは、送信元が自分か許可リストのときだけ通る（モデルと一致）', async () => {
    await fc.assert(
      fc.asyncProperty(unsafeMethod, header.filter(noEmptyOrigin), header, allowedList, async (m, o, r, a) => {
        const res = await send(m, o, r, a)
        expect(res.status).toBe(model(o, r, normAllowed(a)) ? 200 : 403)
      }),
      { numRuns: 500 },
    )
  })

  it('性質 2: Origin が読めなければ、Referer が自分でも拒否する', async () => {
    await fc.assert(
      fc.asyncProperty(
        unsafeMethod,
        fc.constantFrom('null', 'not a url', '://x'),
        fc.constantFrom(SELF + '/register', ...ALLOWED),
        async (m, raw, referer) => {
          const res = await send(m, { kind: 'unparsable', raw }, { kind: 'origin', raw: referer, origin: referer }, ALLOWED)
          expect(res.status).toBe(403)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('性質 3: Origin も Referer も無ければ拒否', async () => {
    await fc.assert(
      fc.asyncProperty(unsafeMethod, allowedList, async (m, a) => {
        expect((await send(m, { kind: 'absent' }, { kind: 'absent' }, a)).status).toBe(403)
      }),
      { numRuns: 50 },
    )
  })

  it('Origin がよそなら、Referer が自分でも拒否する', async () => {
    await fc.assert(
      fc.asyncProperty(
        unsafeMethod,
        fc.constantFrom('https://evil.example.com', 'http://app.example.com', 'https://app.example.com:8443', 'https://sub.app.example.com'),
        fc.constantFrom('', '/register'),
        async (m, o, p) => {
          const res = await send(m, { kind: 'origin', raw: o + p, origin: o }, { kind: 'origin', raw: SELF + '/x', origin: SELF }, [])
          expect(res.status).toBe(403)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('Origin が無く Referer が自分なら通す', async () => {
    await fc.assert(
      fc.asyncProperty(unsafeMethod, fc.constantFrom('', '/', '/register', '/a/b?q=1'), async (m, p) => {
        const res = await send(m, { kind: 'absent' }, { kind: 'origin', raw: SELF + p, origin: SELF }, [])
        expect(res.status).toBe(200)
      }),
      { numRuns: 50 },
    )
  })

  it('性質 4: GET・HEAD・OPTIONS はヘッダーに関わらず通る', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('GET', 'HEAD', 'OPTIONS'), header.filter(noEmptyOrigin), header, allowedList, async (m, o, r, a) => {
        expect((await send(m, o, r, a)).status).toBe(200)
      }),
      { numRuns: 100 },
    )
  })
})
