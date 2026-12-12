/**
 * Studio の HTTP API を叩く薄いクライアント。
 *
 * 安全弁: localhost / 127.0.0.1 以外には絶対に接続しない。
 * MCP サーバーは Vercel 版 Studio には存在しない（stdio なのでそもそも届かない）が、
 * 念のため接続先自体もローカル限定にしておく。
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// npm run dev（dev-supervisor.js）は 3200 で next dev を起動する。
// 3100 は npm run start（ビルド後の本番相当起動）専用のポートで、
// 開発中に実際に叩くべきなのは 3200 の方（実測で確認済み）。
// Studio はふだん 127.0.0.1 だけで待ち受ける（localhost が ::1 に解決されて繋がらないのを避ける）
const BASE_URL = process.env.STUDIO_BASE_URL || 'http://127.0.0.1:3200'

// LAN モード（npm run dev:lan）中は Studio が全部の要求に合い言葉を求める。
// dev-supervisor.js が Studio の直下に置く .studio-lan-key を読んで見出しで送る。
const LAN_KEY_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '.studio-lan-key')
function lanKeyHeader() {
  try {
    const key = readFileSync(LAN_KEY_FILE, 'utf-8').trim()
    return key ? { 'x-studio-key': key } : {}
  } catch {
    return {}
  }
}

function assertLocalhost(urlString) {
  const u = new URL(urlString)
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
    throw new Error(
      `MCP は localhost 以外への接続を許可していません: ${u.hostname}` +
      '（STUDIO_BASE_URL の設定を確認してください）',
    )
  }
}

/**
 * @param {string} path - "/api/..." または "/org/..." のようなパス
 * @param {RequestInit} [opts]
 * @returns {Promise<{status: number, ok: boolean, body: any}>}
 */
export async function studioFetch(path, opts = {}) {
  const url = `${BASE_URL}${path}`
  assertLocalhost(url)

  let res
  try {
    res = await fetch(url, {
      ...opts,
      headers: { 'content-type': 'application/json', ...lanKeyHeader(), ...(opts.headers || {}) },
    })
  } catch (e) {
    throw new Error(
      `Studio (${BASE_URL}) に接続できません: ${e instanceof Error ? e.message : String(e)}\n` +
      'Studio の dev サーバーが起動しているか確認してください（npm run dev）。',
    )
  }

  const text = await res.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    // HTML / Markdown 等 JSON でない応答もそのまま返す
    body = { raw: text }
  }
  return { status: res.status, ok: res.ok, body }
}
