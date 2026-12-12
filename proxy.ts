import { NextResponse, type NextRequest } from 'next/server'
import { decide, LAN_KEY_COOKIE, LAN_KEY_HEADER, LAN_KEY_QUERY } from '@/lib/studio-guard'

/**
 * Studio の Next.js proxy (旧 middleware)
 *
 * 役割:
 *   1. カートリッジ実行ルートと API ルートから appId を抽出
 *      → `x-cartridge-id` リクエストヘッダーに設定
 *      (supabase-mock.ts がこれを読んで DB ソース pglite/docker/studio-cloud を切替)
 *
 *   2. 親ディレクトリ (AppHarbor 本体) の proxy.ts を Studio が拾わないようにする
 *      ためのスタブも兼ねる。
 *
 *   3. 誰の要求を通すかの関所（セキュリティ点検 S-6）。判定は lib/studio-guard.ts
 */
export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname

  const verdict = decide({
    pathname,
    method:       request.method,
    host:         request.headers.get('host'),
    origin:       request.headers.get('origin'),
    secFetchSite: request.headers.get('sec-fetch-site'),
    presentedKey: request.headers.get(LAN_KEY_HEADER) ?? request.cookies.get(LAN_KEY_COOKIE)?.value ?? null,
    queryKey:     request.nextUrl.searchParams.get(LAN_KEY_QUERY),
    env: {
      vercel: !!process.env.VERCEL,
      lanKey: process.env.STUDIO_LAN_KEY || null,
    },
  })
  if (verdict.action === 'deny') {
    return NextResponse.json({ ok: false, error: verdict.reason }, { status: verdict.status })
  }
  if (verdict.action === 'set-key-and-redirect') {
    const clean = request.nextUrl.clone()
    clean.searchParams.delete(LAN_KEY_QUERY)
    const res = NextResponse.redirect(clean)
    res.cookies.set(LAN_KEY_COOKIE, process.env.STUDIO_LAN_KEY!, {
      httpOnly: true, sameSite: 'lax', path: '/',
    })
    return res
  }
  let appId: string | null = null

  // /org/[slug]/apps/[appId]/...
  let m = pathname.match(/^\/org\/[^/]+\/apps\/([^/]+)/)
  if (m) appId = decodeURIComponent(m[1])

  // /api/cartridges/[appId]/...
  if (!appId) {
    m = pathname.match(/^\/api\/cartridges\/([^/]+)/)
    if (m) appId = decodeURIComponent(m[1])
  }

  // /api/pg-query (ブラウザ → PGlite プロキシ)
  // → Referer から呼び出し元カートリッジを推定
  if (!appId && pathname === '/api/pg-query') {
    const referer = request.headers.get('referer')
    if (referer) {
      try {
        const refUrl = new URL(referer)
        const rm = refUrl.pathname.match(/^\/org\/[^/]+\/apps\/([^/]+)/)
        if (rm) appId = decodeURIComponent(rm[1])
      } catch { /* ignore invalid referer */ }
    }
  }

  if (!appId) return NextResponse.next({ request })

  console.log(`[proxy] ${pathname} → x-cartridge-id: ${appId}`)

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-cartridge-id', appId)

  return NextResponse.next({ request: { headers: requestHeaders } })
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
