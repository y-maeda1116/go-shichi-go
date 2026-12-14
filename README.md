# go-shichi-go (五七五)

縦書きの俳句・短歌に特化したパブリックSNS。「制約から生まれる美」をコンセプトに、5-7-5 / 5-7-5-7-7の文字数制約を核としたプラットフォーム。

## Features

- **5-7-5 / 5-7-5-7-7 文字数バリデーション** — 俳句・短歌をリアルタイム検証
- **縦書きタイムライン** — `writing-mode: vertical-rl` + 明朝体（Sawarabi Mincho）
- **無限スクロール** — TanStack Query `useInfiniteQuery` + カーソルベースページネーション
- **季語フィルタ** — 春/夏/秋/冬/新年で絞り込み
- **ダークモード** — `localStorage` で永続化、和風ダークテーマ
- **OGP画像自動生成** — SVG形式で投稿内容をSNSシェア画像化
- **フォロー機能** — フォロー/フォロワー数表示
- **通知ベル** — いいね・フォローの通知をローカルストレージで管理
- **ハッシュタグ** — 作者コメント内の `#タグ` を自動抽出・表示
- **Cloudflare Access認証** — Zero TrustヘッダーによるSSR認証

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Hono v4 on Cloudflare Pages/Workers |
| Frontend | React 19 + TanStack Query v5 |
| Styling | Vanilla CSS (縦書き・明朝体) |
| Database | Neon (PostgreSQL) + Drizzle ORM (neon-http driver) |
| Storage | Cloudflare R2 |
| Auth | Cloudflare Access (Zero Trust) |
| Build | Vite + Vitest + TypeScript |
| CI/CD | GitHub Actions (SHA-pinned) + Dependabot |

## Project Structure

```
src/
├── app.ts                        # Hono app entry
├── types.ts                      # Shared TypeScript types
├── client/
│   ├── entry.tsx                 # Hydration entry
│   ├── components/
│   │   ├── Layout.tsx            # Page shell + dark mode toggle
│   │   ├── Timeline.tsx          # Infinite scroll timeline
│   │   ├── PostCard.tsx          # Vertical post card
│   │   ├── PostForm.tsx          # 5-7-5[-7-7] unified form
│   │   ├── PostDetail.tsx        # Post detail page
│   │   ├── ProfileForm.tsx       # Register/edit profile
│   │   ├── UserProfile.tsx       # User profile + follow
│   │   ├── Skeleton.tsx          # Loading skeletons
│   │   └── NotificationBell.tsx  # Notification dropdown
│   ├── hooks/
│   │   ├── usePosts.ts           # TanStack Query infinite posts
│   │   └── useAuth.ts            # Auth state from SSR context
│   └── styles/
│       └── vertical.css          # 縦書き + 明朝体 + dark mode
├── server/
│   ├── middleware/
│   │   ├── auth.ts               # Cloudflare Access JWT verification (JWKS)
│   │   ├── cache.ts              # Cache-Control headers
│   │   └── error.ts              # Error handling
│   ├── routes/
│   │   ├── posts.ts              # /api/posts CRUD + likes
│   │   ├── users.ts              # /api/users
│   │   ├── upload.ts             # /api/upload R2
│   │   ├── follow.ts             # /api/follow
│   │   ├── ogp.ts                # /ogp/posts/:id SVG generation
│   │   └── pages.tsx             # SSR page routes
│   ├── db/
│   │   ├── schema.ts             # Drizzle table definitions
│   │   ├── follow-schema.ts      # Follows table
│   │   ├── client.ts             # Neon HTTP client
│   │   ├── queries.ts            # Query helpers
│   │   └── follow-queries.ts     # Follow query helpers
│   ├── services/
│   │   ├── post.service.ts       # Post business logic
│   │   └── user.service.ts       # User business logic
│   └── utils/
│       ├── validator.ts          # 575/57577 character count
│       ├── r2.ts                 # R2 upload/delete
│       └── ogp.ts                # SVG OG image generator
test/
├── server/utils/validator.test.ts
├── client/components/PostCard.test.tsx
└── client/hooks/usePosts.test.tsx
```

## API

### Pages (SSR)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` | Timeline |
| GET | `/register` | Profile registration |
| POST | `/register` | Create profile |
| GET | `/profile` | Own profile |
| GET | `/profile/edit` | Edit profile |
| GET | `/users/:id` | User profile |
| GET | `/posts/:id` | Post detail |

### API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/posts` | Timeline (cursor + season filter) |
| POST | `/api/posts` | Create post |
| GET | `/api/posts/:id` | Get post |
| DELETE | `/api/posts/:id` | Delete post (own only) |
| POST | `/api/posts/:id/like` | Toggle like |
| GET | `/api/users/:id` | User info |
| GET | `/api/users/:id/posts` | User's posts |
| PUT | `/api/users/me` | Update profile |
| POST | `/api/upload` | R2 image upload |
| POST | `/api/follow/:userId` | Follow |
| DELETE | `/api/follow/:userId` | Unfollow |
| GET | `/api/follow/status/:userId` | Follow status |
| GET | `/ogp/posts/:id` | OG image (SVG) |

## Getting Started

### Prerequisites

- Node.js 24+
- Neon PostgreSQL database
- Cloudflare account (Pages + Workers + R2 + Access)

### Setup

```bash
# Install dependencies
npm install

# Configure environment
cp .dev.vars.example .dev.vars
# Edit .dev.vars with your DATABASE_URL
# ローカルでは Access を経由しないため、.dev.vars に次も設定する:
#   ENVIRONMENT=development
#   DEV_AUTH_EMAIL=you@example.com

# Generate and run migrations
npm run db:generate
npm run db:migrate

# Start dev server
npm run dev
```

### 認証設定（Cloudflare Access）

`wrangler.toml` の `[vars]` に次を設定する。`TEAM_DOMAIN` / `POLICY_AUD` が未設定の間は全リクエストが未認証（401）になる。

- `TEAM_DOMAIN`: Zero Trust のチームドメイン（例: `your-team.cloudflareaccess.com`）
- `POLICY_AUD`: Access アプリケーションの Application Audience (AUD) Tag
- `ALLOWED_ORIGINS`: CORS で許可するオリジン（カンマ区切り）。空なら同一オリジンのみ

Access の JWT（`Cf-Access-Jwt-Assertion` ヘッダーまたは `CF_Authorization` Cookie）を JWKS で署名検証し、`iss` / `aud` / `exp` を確認します。`Cf-Access-Authenticated-User-Email` ヘッダーは信用しません。

### Scripts

```bash
npm run dev          # Wrangler Pages dev server
npm run build        # Production build
npm run test         # Run tests
npm run test:watch   # Watch mode tests
npm run typecheck    # TypeScript check
npm run lint         # oxlint
npm run db:generate  # Generate Drizzle migrations
npm run db:migrate   # Run migrations
npm run e2e:db       # e2e 用のローカル DB を起動（Docker）
npm run e2e          # e2e テスト（Playwright。先に npm run build と npm run e2e:db）
```

### e2e テスト

本番・ステージングの DB や Cloudflare Access の値は使いません。

- DB: `e2e/compose.yml` で、ローカルの Postgres と、Neon の HTTP API をまねるプロキシ（local-neon-http-proxy）を起動します。アプリは `ENVIRONMENT=development` で、`TEAM_DOMAIN`・`POLICY_AUD` が空のときだけ、`LOCAL_NEON_FETCH_ENDPOINT` の送り先を使います（`src/server/middleware/local-db.ts`）
- 認証: ローカル開発用の `DEV_AUTH_EMAIL` を使います（ダミーのメールアドレス）
- テーブルはテストごとに `drizzle/migrations` から作り直します（`e2e/db.ts`）

```bash
npm run build
npm run e2e:db
npm run e2e
docker compose -f e2e/compose.yml -p goshichigo-e2e down   # 終わったら止める
```

## License

Private
