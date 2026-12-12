import { NextResponse } from 'next/server'
import { spawnSync } from 'child_process'
import { networkInterfaces } from 'os'
import { resolve } from 'path'
import { resolveCartridgesPath } from '@/lib/config'

const VIRTUAL_IF = /vethernet|virtual|wsl|hyper.v|vmware|virtualbox|docker|loopback|tunnel|teredo|isatap/i

function getLocalIp(): string | null {
  const nets = networkInterfaces()
  // WiFi / Ethernet を優先し、仮想アダプター (WSL2, Hyper-V 等) はスキップ
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs || VIRTUAL_IF.test(name)) continue
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) return a.address
    }
  }
  // フォールバック: 仮想を含めた最初の非ループバック IP
  for (const addrs of Object.values(nets)) {
    if (!addrs) continue
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) return a.address
    }
  }
  return null
}

/**
 * Studio のサイドバー用に、環境情報をまとめて返すエンドポイント。
 *
 * - cartridgesPath: 解決済みカートリッジ置き場
 * - productionUrl:  STUDIO_PRODUCTION_URL（既定: https://appharbor.vercel.app）
 * - branch:         git の現在ブランチ
 * - inSync:         dirty/unpushed が無いか（簡易チェック）
 */
export async function GET() {
  const cartridgesPath = resolveCartridgesPath()
  const productionUrl  = process.env.STUDIO_PRODUCTION_URL ?? 'https://appharbor.vercel.app'

  let branch = 'unknown'
  let inSync = true
  try {
    const probeCwd = cartridgesPath
    const branchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: probeCwd, encoding: 'utf-8' })
    if (branchRes.status === 0) branch = branchRes.stdout.trim()

    const dirtyRes = spawnSync('git', ['status', '--porcelain'], { cwd: probeCwd, encoding: 'utf-8' })
    const unpushedRes = spawnSync('git', ['log', 'origin/HEAD..HEAD', '--oneline'], { cwd: probeCwd, encoding: 'utf-8' })
    if ((dirtyRes.stdout || '').trim() || (unpushedRes.stdout || '').trim()) {
      inSync = false
    }
  } catch { /* ignore */ }

  // スマホ実機テスト用の URL は LAN モード（npm run dev:lan）のときだけ返す。
  // ふだんの Studio は 127.0.0.1 だけで待ち受けるので、スマホからは届かない。
  // LAN モードでは合い言葉（lanKey）を付けた URL でないと開けない（lib/studio-guard.ts）。
  const lanKey = process.env.STUDIO_LAN_KEY || null
  const localIp = lanKey ? getLocalIp() : null
  const port = process.env.PORT ?? '3200'
  const localUrl = localIp ? `http://${localIp}:${port}` : null

  // 新規カートリッジ作成時のデフォルト親フォルダ (Studio の親)
  // 例: C:/.../Projects/AppHarbor-Studio → C:/.../Projects
  const defaultCartridgeParent = resolve(process.cwd(), '..')

  return NextResponse.json({
    cartridgesPath,
    defaultCartridgeParent,
    productionUrl,
    branch,
    inSync,
    nodeEnv: process.env.NODE_ENV ?? 'unknown',
    lanMode: !!lanKey,
    localUrl,
    lanKey,
  })
}
