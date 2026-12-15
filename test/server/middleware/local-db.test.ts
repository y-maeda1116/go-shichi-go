// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { localNeonFetchEndpoint } from '@/server/middleware/local-db'

const LOCAL = 'http://localhost:4444/sql'

describe('localNeonFetchEndpoint', () => {
  it('ENVIRONMENT=development で Access 設定がなければ、ローカルの送り先を返す', () => {
    expect(
      localNeonFetchEndpoint({ ENVIRONMENT: 'development', LOCAL_NEON_FETCH_ENDPOINT: LOCAL }),
    ).toBe(LOCAL)
  })

  it('ENVIRONMENT が development でなければ差し替えない', () => {
    expect(localNeonFetchEndpoint({ LOCAL_NEON_FETCH_ENDPOINT: LOCAL })).toBeUndefined()
    expect(
      localNeonFetchEndpoint({ ENVIRONMENT: 'production', LOCAL_NEON_FETCH_ENDPOINT: LOCAL }),
    ).toBeUndefined()
  })

  it('TEAM_DOMAIN か POLICY_AUD があれば（本物の Access を使うなら）差し替えない', () => {
    expect(
      localNeonFetchEndpoint({
        ENVIRONMENT: 'development',
        LOCAL_NEON_FETCH_ENDPOINT: LOCAL,
        TEAM_DOMAIN: 'team.example.com',
      }),
    ).toBeUndefined()
    expect(
      localNeonFetchEndpoint({
        ENVIRONMENT: 'development',
        LOCAL_NEON_FETCH_ENDPOINT: LOCAL,
        POLICY_AUD: 'aud',
      }),
    ).toBeUndefined()
  })

  it('送り先が未設定・URL でない・http(s) でなければ差し替えない', () => {
    expect(localNeonFetchEndpoint({ ENVIRONMENT: 'development' })).toBeUndefined()
    expect(
      localNeonFetchEndpoint({ ENVIRONMENT: 'development', LOCAL_NEON_FETCH_ENDPOINT: 'not a url' }),
    ).toBeUndefined()
    expect(
      localNeonFetchEndpoint({
        ENVIRONMENT: 'development',
        LOCAL_NEON_FETCH_ENDPOINT: 'javascript:alert(1)',
      }),
    ).toBeUndefined()
  })

  it('env がなくても落ちない', () => {
    expect(localNeonFetchEndpoint(undefined)).toBeUndefined()
  })
})
