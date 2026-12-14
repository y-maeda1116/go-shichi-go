import { Hono } from 'hono'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Layout } from '@/client/components/Layout'
import { Timeline } from '@/client/components/Timeline'
import { ProfileForm } from '@/client/components/ProfileForm'
import { UserProfile } from '@/client/components/UserProfile'
import { PostDetail } from '@/client/components/PostDetail'
import { Rankings } from '@/client/components/Rankings'
import { RoomList } from '@/client/components/RoomList'
import { RoomDetail } from '@/client/components/RoomDetail'
import { authMiddleware, optionalAuthMiddleware, getEmailFromHeader } from '@/server/middleware/auth'
import { getDb } from '@/server/db/client'
import * as queries from '@/server/db/queries'
import { findUserByEmail } from '@/server/db/queries'
import { getFollowerCount, getFollowingCount, isFollowing } from '@/server/db/follow-queries'
import { escapeHtml, toJsonForScript } from '@/server/utils/html'
import type { AuthUser } from '@/types'

const pages = new Hono<{
  Variables: { user: AuthUser }
  Bindings: { DATABASE_URL: string }
}>()

function renderPage(
  component: React.ReactElement,
  user?: AuthUser,
  title?: string,
  ogImage?: string,
  page?: string,
  // クライアントで同じ画面を描き直すときに使う値（window.__INITIAL_PROPS__）
  props?: unknown,
) {
  const queryClient = new QueryClient()
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <Layout user={user}>
        {component}
      </Layout>
    </QueryClientProvider>,
  )

  const ogTags = ogImage
    ? `
  <meta property="og:image" content="${escapeHtml(ogImage)}">
  <meta property="og:type" content="article">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${escapeHtml(ogImage)}">`
    : ''

  const pageTitle = escapeHtml(title ?? '五七五 — 俳句・短歌SNS')

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${pageTitle}</title>
  <meta property="og:title" content="${pageTitle}">
  <meta property="og:site_name" content="五七五">
  ${ogTags}
  <link rel="stylesheet" href="/styles/vertical.css">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sawarabi+Mincho&display=swap">
  <script>if(localStorage.getItem('theme')==='dark')document.documentElement.classList.add('dark')</script>
</head>
<body>
  <div id="root">${html}</div>
  <script>window.__INITIAL_USER__ = ${user ? toJsonForScript(user) : 'null'};</script>
  <script>window.__INITIAL_PAGE__ = ${page ? toJsonForScript(page) : 'null'};</script>
  <script>window.__INITIAL_PROPS__ = ${props !== undefined ? toJsonForScript(props) : 'null'};</script>
  <script src="/client/entry.js"></script>
</body>
</html>`
}

pages.get('/', optionalAuthMiddleware, async (c) => {
  const user = c.get('user')
  const html = renderPage(<Timeline />, user, undefined, undefined, 'timeline')
  return c.html(html)
})

pages.get('/register', async (c) => {
  const email = await getEmailFromHeader(c)
  if (!email) {
    return c.redirect('/')
  }

  const db = getDb(c.env.DATABASE_URL)
  const existing = await findUserByEmail(db, email)
  if (existing) {
    return c.redirect('/')
  }

  const html = renderPage(<ProfileForm mode="register" email={email} />, undefined, 'プロフィール登録 — 五七五', undefined, 'register')
  return c.html(html)
})

pages.post('/register', async (c) => {
  const email = await getEmailFromHeader(c)
  if (!email) {
    return c.redirect('/')
  }

  const body = await c.req.formData()
  const db = getDb(c.env.DATABASE_URL)

  const existing = await findUserByEmail(db, email)
  if (existing) {
    return c.redirect('/')
  }

  await queries.createUser(db, {
    accessEmail: email,
    displayName: body.get('displayName') as string,
    bio: body.get('bio') as string || undefined,
    iconUrl: body.get('iconUrl') as string || undefined,
  })

  return c.redirect('/')
})

pages.get('/profile', authMiddleware, async (c) => {
  const user = c.get('user')
  const html = renderPage(
    <UserProfile user={{ ...user, bio: null }} isOwn={true} />,
    user,
    `${user.displayName} — 五七五`,
  )
  return c.html(html)
})

pages.get('/profile/edit', authMiddleware, async (c) => {
  const user = c.get('user')
  const html = renderPage(
    <ProfileForm
      mode="edit"
      initialData={{
        displayName: user.displayName,
        bio: user.bio ?? '',
        iconUrl: user.iconUrl ?? '',
      }}
    />,
    user,
    'プロフィール編集 — 五七五',
    undefined,
    'profile-edit',
  )
  return c.html(html)
})

pages.get('/users/:id', optionalAuthMiddleware, async (c) => {
  const currentUser = c.get('user')
  const targetId = c.req.param('id')
  const db = getDb(c.env.DATABASE_URL)
  const targetUser = await queries.findUserById(db, targetId)

  if (!targetUser) {
    return c.html('<h1>404 Not Found</h1>', 404)
  }

  const isOwn = currentUser?.id === targetId
  // フォローの状態と人数はサーバーで読んで渡す（再読み込みしても正しく出るように）
  const [initialFollowing, followerCount, followingCount] = await Promise.all([
    currentUser && !isOwn ? isFollowing(db, currentUser.id, targetId) : Promise.resolve(false),
    getFollowerCount(db, targetId),
    getFollowingCount(db, targetId),
  ])
  const props = {
    user: {
      id: targetUser.id,
      displayName: targetUser.displayName,
      bio: targetUser.bio,
      iconUrl: targetUser.iconUrl,
    },
    isOwn,
    initialFollowing,
    followerCount,
    followingCount,
  }
  const html = renderPage(
    <UserProfile {...props} />,
    currentUser,
    `${targetUser.displayName} — 五七五`,
    undefined,
    'user-profile',
    props,
  )
  return c.html(html)
})

pages.get('/posts/:id', optionalAuthMiddleware, async (c) => {
  const currentUser = c.get('user')
  const postId = c.req.param('id')
  const db = getDb(c.env.DATABASE_URL)
  const row = await queries.getPostById(db, postId)

  if (!row) {
    return c.html('<h1>404 Not Found</h1>', 404)
  }

  const likeCount = await queries.getLikeCount(db, postId)
  const likedByMe = currentUser
    ? await queries.hasUserLiked(db, currentUser.id, postId)
    : false
  const reactions = await queries.getReactions(db, postId)
  const myReaction = currentUser
    ? await queries.getUserReaction(db, currentUser.id, postId)
    : null

  const post = {
    ...row.post,
    author: row.author,
    likeCount,
    likedByMe,
    reactions,
    myReaction,
  }

  const html = renderPage(
    <PostDetail post={post} />,
    currentUser,
    `${post.line1}${post.line2}${post.line3} — 五七五`,
    `/ogp/posts/${postId}`,
  )
  return c.html(html)
})

pages.get('/rankings', optionalAuthMiddleware, async (c) => {
  const user = c.get('user')
  const html = renderPage(<Rankings />, user, '秀句ランキング — 五七五', undefined, 'rankings')
  return c.html(html)
})

pages.get('/rooms', optionalAuthMiddleware, async (c) => {
  const user = c.get('user')
  const html = renderPage(<RoomList />, user, '連句の座 — 五七五', undefined, 'rooms')
  return c.html(html)
})

pages.get('/rooms/:id', optionalAuthMiddleware, async (c) => {
  const user = c.get('user')
  const roomId = c.req.param('id')
  const html = renderPage(<RoomDetail roomId={roomId} />, user, '連句の座 — 五七五', undefined, 'room-detail')
  return c.html(html)
})

export default pages
