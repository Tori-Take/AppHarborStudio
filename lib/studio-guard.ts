/**
 * Studio の「誰の要求を通すか」の判定（セキュリティ点検 S-6）。
 *
 * Studio の API はログイン無しで、カートリッジの削除・git push・任意 SQL・
 * 外の DB への移行・GitHub への PR 作成までできる。だから:
 *
 *   1. ふだんは 127.0.0.1 だけで起動する（package.json の dev:raw / start）。
 *      それでも DNS rebinding（悪いサイトが自分のドメインを 127.0.0.1 に向ける）
 *      に備えて、Host 見出しが localhost / 127.0.0.1 / [::1] 以外なら断る。
 *   2. スマホ実機テスト（npm run dev:lan）のときだけ LAN に開く。そのときは
 *      全部の要求に合い言葉（cookie か x-studio-key 見出し）を求める。
 *      Next.js の proxy では相手の IP が取れず、Host 見出しは偽れるため、
 *      PC からの要求にも求める。
 *   3. API は、別のサイトから呼ばれたもの（Origin が違う・Sec-Fetch-Site が
 *      cross-site / same-site）を断る。悪いサイトを開いただけで叩かれるのを防ぐ。
 *   4. 危ない API（ファイル・git・プロセス・外の DB・GitHub・任意 SQL）は
 *      Vercel 上では一律に断る（Vercel の Studio は読み取り専用デモの位置づけ）。
 *
 * proxy.ts から呼ぶ。副作用の無い関数にして vitest で試せるようにしている。
 */

export const LAN_KEY_COOKIE = 'studio_lan_key'
export const LAN_KEY_HEADER = 'x-studio-key'
export const LAN_KEY_QUERY  = 'k'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

type DangerRule = { re: RegExp; methods?: string[] }

/** 危ない API の一覧（Vercel 上では断る） */
export const DANGEROUS_APIS: DangerRule[] = [
  { re: /^\/api\/cartridges\/new$/ },
  { re: /^\/api\/cartridges\/[^/]+\/(delete|push|install-to-appharbor|reset|seed|type-check|check-updates)$/ },
  { re: /^\/api\/cartridges\/[^/]+\/(migrate|claude-md|db-source|stage4-check)$/, methods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
  { re: /^\/api\/db\/query$/ },
  { re: /^\/api\/fs\/(open|pick-folder)$/ },
  { re: /^\/api\/mount$/ },
  { re: /^\/api\/studio\/(clean-start|data-reset|restart-dev|sample-seed)$/ },
  { re: /^\/api\/studio\/prod-server$/, methods: ['POST'] },
]

export function isDangerousApi(pathname: string, method: string): boolean {
  const m = method.toUpperCase()
  return DANGEROUS_APIS.some((r) => r.re.test(pathname) && (!r.methods || r.methods.includes(m)))
}

/** "host:port" から host だけを取り出す（IPv6 の [::1]:3200 にも対応） */
export function hostOnly(hostHeader: string | null): string {
  if (!hostHeader) return ''
  const h = hostHeader.trim().toLowerCase()
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1)
  return h.split(':')[0]
}

export function isLoopbackHost(hostHeader: string | null): boolean {
  return LOOPBACK_HOSTS.has(hostOnly(hostHeader))
}

/** 長さに左右されない比較（合い言葉の総当たりで時間差を拾われないように） */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export type GuardInput = {
  pathname: string
  method:   string
  host:     string | null
  origin:   string | null
  secFetchSite: string | null
  /** cookie か見出しで届いた合い言葉 */
  presentedKey: string | null
  /** URL の ?k= で届いた合い言葉 */
  queryKey: string | null
  env: {
    vercel:  boolean
    /** LAN モードの合い言葉（LAN モードでなければ null） */
    lanKey:  string | null
  }
}

export type GuardDecision =
  | { action: 'allow' }
  /** ?k= の合い言葉が正しいので cookie にして、?k を外した URL へ移る */
  | { action: 'set-key-and-redirect' }
  | { action: 'deny'; status: 403 | 421; reason: string }

export function decide(input: GuardInput): GuardDecision {
  const { pathname, method, host, origin, secFetchSite, env } = input
  const isApi = pathname.startsWith('/api/')

  // ── Vercel 上：Host・合い言葉は見ない（Vercel の Deployment Protection に任せる）
  if (env.vercel) {
    if (isApi) {
      const cross = crossSiteReason(origin, secFetchSite, host)
      if (cross) return { action: 'deny', status: 403, reason: cross }
    }
    if (isDangerousApi(pathname, method)) {
      return { action: 'deny', status: 403, reason: 'Vercel 上の Studio ではこの操作はできません（手元の Studio で行ってください）' }
    }
    return { action: 'allow' }
  }

  // ── 手元：LAN モード
  if (env.lanKey) {
    const presented = input.presentedKey
    if (presented && safeEqual(presented, env.lanKey)) {
      // 合い言葉は持っている → 別サイトからの要求だけ断る
    } else if (input.queryKey && safeEqual(input.queryKey, env.lanKey) && method.toUpperCase() === 'GET') {
      return { action: 'set-key-and-redirect' }
    } else {
      return {
        action: 'deny', status: 403,
        reason: 'スマホ実機テスト（LAN モード）中は合い言葉が要ります。Studio を起動した画面に出ている URL か、Studio の「📱 スマホ」の QR から開いてください',
      }
    }
  } else if (!isLoopbackHost(host)) {
    // ── 手元：ふだん（127.0.0.1 だけで起動）。Host が手元の名前でなければ DNS rebinding とみなす
    return {
      action: 'deny', status: 421,
      reason: 'Studio は手元の PC（localhost）からだけ使えます。スマホで試すときは npm run dev:lan で起動してください',
    }
  }

  if (isApi) {
    const cross = crossSiteReason(origin, secFetchSite, host)
    if (cross) return { action: 'deny', status: 403, reason: cross }
  }
  return { action: 'allow' }
}

/** 別のサイトから呼ばれた要求なら理由を返す */
function crossSiteReason(origin: string | null, secFetchSite: string | null, host: string | null): string | null {
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return `別のサイトからの呼び出しは受け付けません（Sec-Fetch-Site: ${secFetchSite}）`
  }
  if (origin && origin !== 'null') {
    let originHost = ''
    try { originHost = new URL(origin).host.toLowerCase() } catch { /* 壊れた Origin */ }
    if (!host || originHost !== host.trim().toLowerCase()) {
      return `別のサイトからの呼び出しは受け付けません（Origin: ${origin}）`
    }
  } else if (origin === 'null') {
    return '出どころの分からない呼び出しは受け付けません（Origin: null）'
  }
  return null
}
