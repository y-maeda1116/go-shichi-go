import { createMiddleware } from 'hono/factory'

export const cacheMiddleware = (maxAge: number, sMaxAge?: number) =>
  createMiddleware(async (c, next) => {
    await next()
    if (c.res.status >= 400) {
      c.header('Cache-Control', 'no-store')
      return
    }
    // ログイン中の人への応答には、その人のリアクションなど個人ごとの内容が入る。
    // 共有キャッシュに載せず、ブラウザでも毎回確かめる（いいね・投稿の直後に古い一覧が出ないように）
    if (c.get('user')) {
      c.header('Cache-Control', 'private, no-cache')
      return
    }
    const parts = [`public, max-age=${maxAge}`]
    if (sMaxAge !== undefined) {
      parts.push(`s-maxage=${sMaxAge}`)
    }
    c.header('Cache-Control', parts.join(', '))
  })
