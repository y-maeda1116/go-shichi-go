/**
 * e2e テスト用のローカル DB の操作（e2e/compose.yml の postgres と neon-proxy を使う）。
 * 本番・ステージングの DB にはつながない。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { neon, neonConfig } from '@neondatabase/serverless'

/** アプリ（wrangler pages dev）とテストで同じ値を使う。どちらもローカル専用のダミー */
export const LOCAL_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/main'
export const LOCAL_NEON_FETCH_ENDPOINT = 'http://localhost:4444/sql'
/** ログインしている扱いになるユーザー（DEV_AUTH_EMAIL）。example.com はテスト用のドメイン */
export const ME_EMAIL = 'e2e-me@example.com'

neonConfig.fetchEndpoint = LOCAL_NEON_FETCH_ENDPOINT
const sql = neon(LOCAL_DATABASE_URL)

const MIGRATIONS = join(import.meta.dirname, '..', 'drizzle', 'migrations')

/** プロキシと DB が起動するまで待つ（docker compose の起動直後に備える） */
async function waitForDb(): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await sql.query('SELECT 1')
      return
    } catch (e) {
      if (i >= 30) throw e
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
}

/** テーブルを消して、drizzle/migrations を最初から流し直す */
export async function resetDb(): Promise<void> {
  await waitForDb()
  await sql.query('DROP SCHEMA IF EXISTS public CASCADE')
  await sql.query('CREATE SCHEMA public')
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const f of files) {
    const statements = readFileSync(join(MIGRATIONS, f), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const s of statements) await sql.query(s)
  }
}

export async function createUser(email: string, displayName: string): Promise<string> {
  const rows = await sql.query(
    'INSERT INTO users (access_email, display_name) VALUES ($1, $2) RETURNING id',
    [email, displayName],
  )
  return rows[0]!.id as string
}

export async function createPost(
  userId: string,
  lines: [string, string, string],
): Promise<string> {
  const rows = await sql.query(
    "INSERT INTO posts (user_id, type, line1, line2, line3) VALUES ($1, 'haiku', $2, $3, $4) RETURNING id",
    [userId, ...lines],
  )
  return rows[0]!.id as string
}

/** 今日のお題。サーバーは UTC の日付で探すので、前後 1 日にも同じお題を入れておく */
export async function createThemeAroundToday(themeText: string): Promise<void> {
  for (const offset of [-1, 0, 1]) {
    const date = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    await sql.query('INSERT INTO daily_themes (date, theme_text) VALUES ($1, $2)', [date, themeText])
  }
}
