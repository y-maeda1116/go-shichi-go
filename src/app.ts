import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { sameOriginMiddleware } from '@/server/middleware/csrf'
import { errorHandler } from '@/server/middleware/error'
import { localDbMiddleware } from '@/server/middleware/local-db'
import postsRoutes from '@/server/routes/posts'
import usersRoutes from '@/server/routes/users'
import uploadRoutes from '@/server/routes/upload'
import followRoutes from '@/server/routes/follow'
import themesRoutes from '@/server/routes/themes'
import repliesRoutes from '@/server/routes/replies'
import rankingsRoutes from '@/server/routes/rankings'
import roomsRoutes from '@/server/routes/rooms'
import ogpRoutes from '@/server/routes/ogp'
import pagesRoutes from '@/server/routes/pages'

const app = new Hono()

app.use('*', logger())
// ローカル開発・e2e テストでだけ、DB の送り先をローカルのプロキシに向ける（本番では何もしない）
app.use('*', localDbMiddleware)
// CORS は ALLOWED_ORIGINS（カンマ区切り）に含まれるオリジンのみ許可。未設定なら同一オリジンのみ
app.use(
  '/api/*',
  cors({
    origin: (origin, c) => {
      const allowed = ((c.env as { ALLOWED_ORIGINS?: string } | undefined)?.ALLOWED_ORIGINS ?? '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean)
      return allowed.includes(origin) ? origin : null
    },
  }),
)

// 状態を変えるリクエストは同一オリジン（または ALLOWED_ORIGINS）からのみ受け付ける
app.use('*', sameOriginMiddleware)

app.route('/', pagesRoutes)
app.route('/api/posts', postsRoutes)
app.route('/api/users', usersRoutes)
app.route('/api/upload', uploadRoutes)
app.route('/api/follow', followRoutes)
app.route('/api/themes', themesRoutes)
app.route('/api/replies', repliesRoutes)
app.route('/api/rankings', rankingsRoutes)
app.route('/api/rooms', roomsRoutes)
app.route('/ogp', ogpRoutes)

app.onError(errorHandler)

export default app
