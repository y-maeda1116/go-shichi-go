import { test, expect, type Page } from '@playwright/test'
import { ME_EMAIL, createPost, createThemeAroundToday, createUser, resetDb } from './db.ts'

/** ページで例外が出たら失敗にする */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test.beforeEach(async ({ page }) => {
  await resetDb()
  // 画面の時計を固定する（相対時刻などの表示を安定させる）
  await page.clock.setFixedTime(new Date())
})

test('初回はプロフィール登録に送られ、登録するとタイムラインに行ける', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/profile')
  await expect(page).toHaveURL(/\/register$/)
  await expect(page.getByRole('heading', { name: 'プロフィール登録' })).toBeVisible()

  await page.locator('.profile-form input').first().fill('テスト太郎')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.header-nav')).toContainText('テスト太郎')

  // 登録後は /register に来てもタイムラインに戻される
  await page.goto('/register')
  await expect(page).toHaveURL(/\/$/)
  expect(errors).toEqual([])
})

test.describe('登録ずみのユーザー', () => {
  let otherId: string
  let otherPostId: string

  test.beforeEach(async () => {
    await createUser(ME_EMAIL, 'テスト太郎')
    otherId = await createUser('e2e-other@example.com', 'ほかの人')
    otherPostId = await createPost(otherId, ['ふるいけや', 'かわずとびこむ', 'みずのおと'])
    await createThemeAroundToday('初雪')
  })

  test('今日のお題とタイムラインが出る', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    await expect(page.locator('.theme-card .theme-text')).toHaveText('初雪')
    const card = page.locator('.post-card').first()
    await expect(card.locator('.post-line')).toHaveText(['ふるいけや', 'かわずとびこむ', 'みずのおと'])
    await expect(card.locator('.post-author')).toHaveText('ほかの人')
    expect(errors).toEqual([])
  })

  test('投稿: 上・中・下がそろうまで投稿できず、そろえると投稿してタイムラインに出る', async ({
    page,
  }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    // タイムラインの読み込みが終わってから操作する
    await expect(page.locator('.post-card')).toHaveCount(1)
    await page.getByRole('button', { name: '投稿する' }).click()
    const form = page.locator('.post-form-body')
    const submit = form.getByRole('button', { name: '投稿' })
    const line = (label: string) => form.getByPlaceholder(label, { exact: true })

    await line('上').fill('はつゆきや')
    await line('中').fill('まどのむこうの')
    await expect(submit).toBeDisabled()
    // 文字数を数えて見せる
    await expect(form.locator('.post-line-input').nth(1).locator('.char-count')).toHaveText('7')
    await line('下').fill('しずけさよ')
    await expect(form.locator('.post-type-badge')).toHaveText('俳句')
    await expect(submit).toBeEnabled()

    // 下句を片方だけ入れると短歌あつかいになり、投稿できない
    await line('下句上').fill('ゆびさきあたたむ')
    await expect(form.locator('.post-type-badge')).toHaveText('短歌')
    await expect(submit).toBeDisabled()
    await line('下句上').fill('')
    await expect(submit).toBeEnabled()

    await submit.click()
    const mine = page.locator('.post-card').filter({ hasText: 'テスト太郎' })
    await expect(mine.locator('.post-line')).toHaveText(['はつゆきや', 'まどのむこうの', 'しずけさよ'])
    // 再読み込みしても残っている（DB に保存された）
    await page.reload()
    await expect(page.locator('.post-card').filter({ hasText: 'テスト太郎' })).toHaveCount(1)
    expect(errors).toEqual([])
  })

  test('API でも、空の句は投稿できない', async ({ page }) => {
    await page.goto('/')
    const res = await page.request.post('/api/posts', {
      data: { line1: 'はつゆきや', line2: '', line3: 'しずけさよ' },
      headers: { Origin: new URL(page.url()).origin },
    })
    expect(res.status()).toBe(400)
  })

  test('いいね: ほかの人の投稿にいいねでき、もう一度押すと取り消せる', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    const card = page.locator('.post-card').filter({ hasText: 'ほかの人' })
    const heart = card.locator('.reaction-btn').first()
    await expect(heart).toHaveText('♡')

    await heart.click()
    await expect(heart).toHaveText('♡ 1')
    await expect(heart).toHaveClass(/active/)
    await page.reload()
    await expect(card.locator('.reaction-btn').first()).toHaveText('♡ 1')

    await card.locator('.reaction-btn').first().click()
    await expect(card.locator('.reaction-btn').first()).toHaveText('♡')
    await page.reload()
    await expect(card.locator('.reaction-btn').first()).toHaveText('♡')
    expect(otherPostId).toBeTruthy()
    expect(errors).toEqual([])
  })

  test('フォロー: ほかの人をフォロー・解除でき、再読み込みしても状態が残る', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto(`/users/${otherId}`)
    await expect(page.locator('.profile-display-name')).toHaveText('ほかの人')
    const button = page.locator('.btn-follow')
    const followers = page.locator('.profile-stats .stat').first()
    await expect(button).toHaveText('フォロー')
    await expect(followers).toHaveText('0 フォロワー')

    await button.click()
    await expect(button).toHaveText('フォロー中')
    await expect(followers).toHaveText('1 フォロワー')
    await page.reload()
    await expect(button).toHaveText('フォロー中')
    await expect(followers).toHaveText('1 フォロワー')

    await button.click()
    await expect(button).toHaveText('フォロー')
    await page.reload()
    await expect(button).toHaveText('フォロー')
    await expect(followers).toHaveText('0 フォロワー')
    expect(errors).toEqual([])
  })
})
