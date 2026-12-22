// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fc from 'fast-check'
import { getUserStreak } from '@/server/db/queries/streak'
import type { Db } from '@/server/db/queries/shared'

// 別途の検証で確かめた性質を、実装そのものに当てるプロパティベーステスト。
// 日付は「日の番号」で扱い、実装の入力（'YYYY-MM-DD' の降順・重複なし）に変換する。

const DAY = 86400000
const BASE = Date.UTC(2020, 0, 1) // 日の番号 0 = 2020-01-01
const iso = (n: number) => new Date(BASE + n * DAY).toISOString().split('T')[0]

// モデル（素朴な実装）
function prefixRun(l: number[]): number {
  if (l.length === 0) return 0
  let n = 1
  for (let i = 1; i < l.length && l[i - 1] === l[i] + 1; i++) n++
  return n
}
function maxRun(l: number[]): number {
  let best = 0
  for (let i = 0; i < l.length; i++) best = Math.max(best, prefixRun(l.slice(i)))
  return best
}
function model(today: number, l: number[]) {
  if (l.length === 0) return { currentStreak: 0, maxStreak: 0 }
  const current = l[0] === today || l[0] + 1 === today ? prefixRun(l) : 0
  return { currentStreak: current, maxStreak: Math.max(maxRun(l), current) }
}

// getUserStreak が使う select().from().where().groupBy().orderBy() の連鎖を差し替える
function fakeDb(dates: string[]): Db {
  const chain: Record<string, unknown> = {}
  for (const k of ['from', 'where', 'groupBy']) chain[k] = () => chain
  chain.orderBy = () => Promise.resolve(dates.map((date) => ({ date })))
  return { select: () => chain } as unknown as Db
}

// 時刻（今日の中の時刻）。日の境界 23:59:59.999 と 0:00:00.000 を混ぜる
const timeOfDay = fc.oneof(
  fc.constant(0),
  fc.constant(DAY - 1),
  fc.constant(12 * 3600000),
  fc.integer({ min: 0, max: DAY - 1 }),
)

// 日の番号の集合（重複なし・新しい順）。連続区間が多く出るよう、短い区間をつなげて作る
const daySets = fc.oneof(
  fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { maxLength: 12 }),
  fc.uniqueArray(fc.integer({ min: 395, max: 400 }), { maxLength: 6 }),
  fc.uniqueArray(fc.integer({ min: 0, max: 12 }), { maxLength: 13 }),
  fc.array(fc.tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 3 })), { maxLength: 5 }).map((runs) => {
    const out: number[] = []
    let cur = 0
    for (const [len, gap] of runs) {
      for (let i = 0; i < len; i++) out.push(cur++)
      cur += gap
    }
    return out
  }),
).map((a) => [...new Set(a)].sort((x, y) => y - x))

// 今日は最新の投稿の前後（当日・翌日・翌々日・前日）に寄せて境界を厚くする
const scenario = daySets.chain((l) =>
  fc.record({
    l: fc.constant(l),
    today: l.length
      ? fc.oneof(
          fc.constantFrom(l[0], l[0] + 1, l[0] + 2, l[0] - 1),
          fc.integer({ min: 0, max: 405 }),
        ).map((t) => Math.max(t, 0))
      : fc.integer({ min: 0, max: 405 }),
    tod: timeOfDay,
  }),
)

describe('getUserStreak (property)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const run = async (today: number, tod: number, l: number[]) => {
    vi.setSystemTime(BASE + today * DAY + tod)
    return getUserStreak(fakeDb(l.map(iso)), 'u')
  }

  it('モデルと一致する（性質 1・2 を含む）', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ l, today, tod }) => {
        expect(await run(today, tod, l)).toEqual(model(today, l))
      }),
      { numRuns: 500 },
    )
  })

  it('性質 1: いまの連続日数は、最新が今日か昨日なら先頭からの連続日数、そうでなければ 0', async () => {
    await fc.assert(
      fc.asyncProperty(scenario.filter((s) => s.l.length > 0), async ({ l, today, tod }) => {
        const r = await run(today, tod, l)
        const recent = l[0] === today || l[0] + 1 === today
        expect(r.currentStreak).toBe(recent ? prefixRun(l) : 0)
      }),
      { numRuns: 300 },
    )
  })

  it('性質 2: 最長はどの連続区間の長さ以上で、いまの連続日数以上', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ l, today, tod }) => {
        const r = await run(today, tod, l)
        expect(r.maxStreak).toBeGreaterThanOrEqual(maxRun(l))
        expect(r.maxStreak).toBeGreaterThanOrEqual(r.currentStreak)
      }),
      { numRuns: 300 },
    )
  })

  it('例: 10,9,8 日と 5,4,3,2 日に投稿、今日が 11 日なら、いま 3 日・最長 4 日', async () => {
    expect(await run(11, 0, [10, 9, 8, 5, 4, 3, 2])).toEqual({ currentStreak: 3, maxStreak: 4 })
  })

  it('日の境界は UTC: 23:59:59.999 は同じ日、0:00 で翌日になる', async () => {
    expect(await run(5, DAY - 1, [5])).toEqual({ currentStreak: 1, maxStreak: 1 })
    expect(await run(6, 0, [5])).toEqual({ currentStreak: 1, maxStreak: 1 })
    expect(await run(7, 0, [5])).toEqual({ currentStreak: 0, maxStreak: 1 })
  })
})
