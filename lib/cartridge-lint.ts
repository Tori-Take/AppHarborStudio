/**
 * カートリッジ規約チェッカー。
 *
 * 実体は @appharbor/sdk/kit の共通検査エンジン（カートリッジ作成工程の再設計 Step 3）。
 * 本体（lib/cartridge/validator.ts）と同じエンジンを使うため、同じ壊れた manifest /
 * schema.sql を渡せばどちらのホストからも同じエラー一覧が返る。
 *
 * v0.6.0（セキュリティ点検 S-3・S-5）から、import 先の「一覧方式」と schema.sql の
 * 文ごとの判定も kit が行う。ここで渡すのはホスト固有の部分だけ:
 *   - forbiddenImportPrefixes: Studio 自身の内部モジュール（@/lib/ 等）
 *   - allowedPackages:          Studio が同梱していて、カートリッジが import してよい追加パッケージ
 *   - trust: 'internal':        Studio のカートリッジは全部とりさんの作（2026-12 時点）。
 *                               Storage の置き場づくりが警告どまりになる
 */

import { existsSync, readdirSync, statSync } from 'fs'
import { join, extname } from 'path'
import { validateCartridge, type ValidationIssue } from '@appharbor/sdk/kit'

const SCAN_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

// Studio 固有: Studio 自身の内部モジュールをカートリッジに import させないファイアウォール
const FORBIDDEN_IMPORT_PREFIXES = [
  '@/lib/',
  '@/components/',
  '@/types/',
  '@/core/',
  '@/app/',
]

// kit の DEFAULT_ALLOWED_PACKAGES（react・next・lucide-react・clsx・tailwind-merge・
// class-variance-authority・xlsx・recharts・@base-ui/react）に足す、Studio 同梱のもの。
// 本体にも同梱されていないと本番で動かないので、ここに足すのは慎重に。
const STUDIO_EXTRA_PACKAGES: string[] = []

export type LintIssue = {
  file:     string
  line:     number
  spec:     string
  severity: 'error' | 'warn'
  message:  string
}

/** kit の ValidationIssue → Studio の従来の LintIssue 形へ変換する */
function toLintIssue(i: ValidationIssue): LintIssue {
  return {
    file:     i.file ?? 'manifest.json',
    line:     i.line ?? 0,
    spec:     i.spec ?? i.rule ?? '-',
    severity: i.severity === 'warning' ? 'warn' : 'error',
    message:  i.message,
  }
}

export function lintCartridge(cartridgeDir: string): { issues: LintIssue[]; filesScanned: number } {
  const kitResult = validateCartridge(cartridgeDir, {
    forbiddenImportPrefixes: FORBIDDEN_IMPORT_PREFIXES,
    allowedPackages:         STUDIO_EXTRA_PACKAGES,
    trust:                   'internal',
  })
  const issues: LintIssue[] = kitResult.issues.map(toLintIssue)

  // 画面に出す「見たファイルの数」だけ数える（検査そのものは kit が行う）
  let filesScanned = 0
  const count = (dir: string) => {
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.') || name === 'node_modules') continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) count(full)
      else if (SCAN_EXTS.has(extname(name))) filesScanned++
    }
  }
  count(cartridgeDir)
  if (existsSync(join(cartridgeDir, 'db', 'schema.sql'))) filesScanned++

  return { issues, filesScanned }
}
