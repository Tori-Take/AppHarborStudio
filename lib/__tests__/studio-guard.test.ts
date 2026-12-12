import { describe, it, expect } from 'vitest'
import { decide, isDangerousApi, hostOnly, type GuardInput } from '../studio-guard'

const base: GuardInput = {
  pathname: '/api/cartridges',
  method: 'GET',
  host: 'localhost:3200',
  origin: null,
  secFetchSite: null,
  presentedKey: null,
  queryKey: null,
  env: { vercel: false, lanKey: null },
}
const run = (over: Omit<Partial<GuardInput>, 'env'> & { env?: Partial<GuardInput['env']> }) =>
  decide({ ...base, ...over, env: { ...base.env, ...(over.env ?? {}) } })

describe('studio-guard: ふだん（手元の PC だけ）', () => {
  it('localhost / 127.0.0.1 / [::1] からは通る', () => {
    for (const host of ['localhost:3200', '127.0.0.1:3200', '[::1]:3200']) {
      expect(run({ host }).action).toBe('allow')
    }
  })
  it('Host が手元の名前でなければ断る（DNS rebinding）', () => {
    const d = run({ host: 'evil.example.com:3200' })
    expect(d.action).toBe('deny')
  })
  it('LAN の IP で来ても断る（LAN モードでないため）', () => {
    expect(run({ host: '192.168.1.10:3200' }).action).toBe('deny')
  })
  it('別のサイトからの API 呼び出しは断る', () => {
    expect(run({ origin: 'https://evil.example.com' }).action).toBe('deny')
    expect(run({ secFetchSite: 'cross-site' }).action).toBe('deny')
    expect(run({ secFetchSite: 'same-site' }).action).toBe('deny') // localhost:3000 など
    expect(run({ origin: 'null' }).action).toBe('deny')
  })
  it('同じ画面からの API 呼び出しと、サーバー同士（見出し無し）は通る', () => {
    expect(run({ origin: 'http://localhost:3200', secFetchSite: 'same-origin', method: 'POST' }).action).toBe('allow')
    expect(run({ method: 'POST', pathname: '/api/db/query' }).action).toBe('allow')
  })
  it('ページの表示は Sec-Fetch-Site: cross-site でも API でなければ通る（リンクから開く）', () => {
    expect(run({ pathname: '/', secFetchSite: 'cross-site' }).action).toBe('allow')
  })
})

describe('studio-guard: LAN モード（npm run dev:lan）', () => {
  const lan = { lanKey: 'secret-key-123' }
  it('合い言葉が無ければ、PC の localhost でも断る（Host は偽れるため）', () => {
    expect(run({ env: lan }).action).toBe('deny')
    expect(run({ env: lan, host: '192.168.1.10:3200' }).action).toBe('deny')
  })
  it('cookie / 見出しの合い言葉が合えば通る', () => {
    expect(run({ env: lan, host: '192.168.1.10:3200', presentedKey: 'secret-key-123' }).action).toBe('allow')
  })
  it('合い言葉が違えば断る', () => {
    expect(run({ env: lan, presentedKey: 'wrong' }).action).toBe('deny')
  })
  it('?k= の合い言葉が合えば cookie にして移る（GET のときだけ）', () => {
    expect(run({ env: lan, pathname: '/org/x', queryKey: 'secret-key-123' }).action).toBe('set-key-and-redirect')
    expect(run({ env: lan, method: 'POST', queryKey: 'secret-key-123' }).action).toBe('deny')
  })
  it('合い言葉があっても、別のサイトからの API は断る', () => {
    expect(run({ env: lan, presentedKey: 'secret-key-123', origin: 'https://evil.example.com' }).action).toBe('deny')
  })
})

describe('studio-guard: Vercel 上', () => {
  const vercel = { vercel: true }
  it('危ない API は断る', () => {
    expect(run({ env: vercel, host: 'app-harbor-studio.vercel.app', method: 'POST', pathname: '/api/cartridges/x/delete' }).action).toBe('deny')
    expect(run({ env: vercel, host: 'app-harbor-studio.vercel.app', method: 'POST', pathname: '/api/db/query' }).action).toBe('deny')
    expect(run({ env: vercel, host: 'app-harbor-studio.vercel.app', method: 'POST', pathname: '/api/cartridges/x/migrate' }).action).toBe('deny')
  })
  it('読むだけの API とページは通る（Host は見ない）', () => {
    expect(run({ env: vercel, host: 'app-harbor-studio.vercel.app', pathname: '/api/cartridges' }).action).toBe('allow')
    expect(run({ env: vercel, host: 'app-harbor-studio.vercel.app', pathname: '/api/cartridges/x/migrate' }).action).toBe('allow')
  })
})

describe('isDangerousApi / hostOnly', () => {
  it('一覧のとおりに判定する', () => {
    expect(isDangerousApi('/api/cartridges/new', 'POST')).toBe(true)
    expect(isDangerousApi('/api/cartridges/abc/push', 'POST')).toBe(true)
    expect(isDangerousApi('/api/cartridges/abc/migrate', 'GET')).toBe(false)
    expect(isDangerousApi('/api/cartridges/abc/migrate', 'POST')).toBe(true)
    expect(isDangerousApi('/api/studio/prod-server', 'GET')).toBe(false)
    expect(isDangerousApi('/api/studio/prod-server', 'POST')).toBe(true)
    expect(isDangerousApi('/api/pg-query', 'POST')).toBe(false)
  })
  it('Host から名前だけを取り出す', () => {
    expect(hostOnly('LOCALHOST:3200')).toBe('localhost')
    expect(hostOnly('[::1]:3200')).toBe('[::1]')
    expect(hostOnly(null)).toBe('')
  })
})
