import type { Finding, Severity } from '@veriqo/core'

/**
 * 내보내기 — SARIF · CSV · JSON · `For agents` 마크다운 (ADR-0021).
 *
 * **SARIF 가 있는 것이 핵심이다.** GitHub code scanning·IDE·다른 도구가
 * 읽는 표준 형식이라, 우리 결과가 그 생태계에 들어갈 수 있다.
 */

export const EXPORT_FORMATS = ['sarif', 'csv', 'json', 'agents'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** severity → SARIF level. SARIF 는 4단계뿐이다 */
function sarifLevel(s: Severity): 'error' | 'warning' | 'note' | 'none' {
  switch (s) {
    case 'critical':
    case 'major':
      return 'error'
    case 'minor':
      return 'warning'
    case 'trivial':
    case 'info':
      return 'note'
    case 'none':
      return 'none'
  }
}

export type SarifOptions = {
  /** 도구 버전. 결과를 언제 만든 것인지 추적할 수 있어야 한다 */
  version: string
  /** 리포 루트 기준 URI 로 쓴다 */
  repoUri?: string
}

/**
 * SARIF 2.1.0.
 *
 * **규칙을 결과에서 유도한다.** finding 마다 `ruleId` 를 category 로 두고
 * `rules` 배열을 만든다 — SARIF 뷰어가 규칙별로 묶어 보여주기 때문이다.
 */
export function toSarif(findings: readonly Finding[], opts: SarifOptions): string {
  const categories = [...new Set(findings.map((f) => f.category))].sort()

  const doc = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Veriqo',
            informationUri: 'https://github.com/acme/veriqo',
            version: opts.version,
            rules: categories.map((c) => ({
              id: c,
              name: c,
              shortDescription: { text: c },
              // **기본 심각도를 규칙에 넣지 않는다.** severity 는 finding 마다
              // reachability·exploitability 로 조정되므로 규칙 수준의 기본값은
              // 거짓이 된다.
              properties: { tags: ['security', c] },
            })),
          },
        },
        results: findings.map((f) => ({
          ruleId: f.category,
          level: sarifLevel(f.severity),
          message: { text: f.summary },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: f.file,
                  ...(opts.repoUri !== undefined ? { uriBaseId: 'SRCROOT' } : {}),
                },
                region: { startLine: f.lineStart, endLine: f.lineEnd },
              },
            },
          ],
          properties: {
            severity: f.severity,
            verdict: f.verdict,
            confidence: f.confidence,
            ...(f.reachability !== undefined ? { reachability: f.reachability } : {}),
            ...(f.exploitability !== undefined ? { exploitability: f.exploitability } : {}),
            // **실패 시나리오를 담는다.** SARIF 를 읽는 쪽이 "왜 문제인가"를
            // 알 수 있어야 한다 — message 만으로는 부족하다.
            failureScenario: f.failureScenario,
          },
          // **빈 지문을 내보내지 않는다.** SARIF 소비자는 이것으로 중복을
          // 지우는데, 전부 `''` 이면 서로 다른 결과가 같은 것으로 묶인다.
          // 마이그레이션 8 이전 데이터에는 지문이 없다.
          ...(f.fingerprint !== '' ? { partialFingerprints: { veriqo: f.fingerprint } } : {}),
        })),
        ...(opts.repoUri !== undefined
          ? { originalUriBaseIds: { SRCROOT: { uri: opts.repoUri } } }
          : {}),
      },
    ],
  }
  return JSON.stringify(doc, null, 2)
}

/** CSV 한 칸. 쉼표·따옴표·줄바꿈이 있으면 감싼다 */
export function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export const CSV_COLUMNS = [
  'id',
  'file',
  'lineStart',
  'lineEnd',
  'severity',
  'category',
  'type',
  'verdict',
  'confidence',
  'reachability',
  'exploitability',
  'shortSummary',
  'failureScenario',
] as const

/**
 * CSV.
 *
 * **BOM 을 붙인다.** Excel 이 UTF-8 CSV 를 열 때 BOM 이 없으면 한글이
 * 깨진다 — 내보낸 파일이 안 읽히면 내보낸 의미가 없다.
 */
/**
 * BOM.
 *
 * **리터럴로 두지 않는다.** 소스에 보이지 않는 문자가 들어가면 읽는 사람이
 * 있는지조차 모르고, 포매터나 편집기가 조용히 지워도 알아채지 못한다.
 */
const BOM = String.fromCharCode(0xfeff)

export function toCsv(findings: readonly Finding[]): string {
  const rows = [CSV_COLUMNS.join(',')]
  for (const f of findings) {
    rows.push(
      [
        f.id,
        f.file,
        String(f.lineStart),
        String(f.lineEnd),
        f.severity,
        f.category,
        f.type,
        f.verdict,
        String(f.confidence),
        f.reachability ?? '',
        f.exploitability ?? '',
        f.shortSummary,
        f.failureScenario,
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `${BOM}${rows.join('\n')}\n`
}

export function toJson(findings: readonly Finding[]): string {
  return JSON.stringify({ findings }, null, 2)
}

export type AgentShareOptions = {
  repoId: string
  /** 어느 스냅샷의 결과인가 */
  snapshotId?: string
  prNumber?: number
}

/**
 * `For agents` — 자기완결적 마크다운 (ADR-0021).
 *
 * **다른 에이전트가 이것만 보고 고칠 수 있어야 한다.** 링크를 걸어 두고
 * "자세한 건 여기"로 미루면 자기완결이 아니다 — 받는 쪽이 우리 대시보드에
 * 접근할 수 있다는 보장이 없다.
 */
export function toAgentMarkdown(findings: readonly Finding[], opts: AgentShareOptions): string {
  const out: string[] = [
    '# Veriqo 보안 결과',
    '',
    `리포: \`${opts.repoId}\``,
    ...(opts.prNumber !== undefined ? [`PR: #${opts.prNumber}`] : []),
    ...(opts.snapshotId !== undefined ? [`스냅샷: \`${opts.snapshotId}\``] : []),
    '',
  ]

  if (findings.length === 0) {
    // **"결함 없음"과 "안 돌렸음"을 구분한다.** 빈 문서를 받은 쪽이
    // 안전하다고 읽으면 안 된다.
    out.push(
      '지적이 없다. **이것은 "안전하다"가 아니라 "이번 스캔에서 올라온 것이 없다"는 뜻이다.**',
      '',
    )
    return out.join('\n')
  }

  out.push(
    `총 ${findings.length}건.`,
    '',
    '각 항목은 **이 문서만 보고 고칠 수 있도록** 파일·라인·실패 시나리오·수정 지시문을 담는다.',
    '',
  )

  for (const f of findings) {
    out.push(
      `## ${f.shortSummary}`,
      '',
      `- 위치: \`${f.file}:${f.lineStart}${f.lineEnd !== f.lineStart ? `-${f.lineEnd}` : ''}\``,
      `- severity: ${f.severity} · category: ${f.category} · verdict: ${f.verdict}`,
      ...(f.reachability !== undefined || f.exploitability !== undefined
        ? [
            `- reachability: ${f.reachability ?? '미판정'} · exploitability: ${f.exploitability ?? '미판정'}`,
          ]
        : []),
      '',
      '### 무엇이 문제인가',
      '',
      f.summary,
      '',
      '### 어떻게 실패하는가',
      '',
      f.failureScenario,
      '',
      '### 수정 지시문',
      '',
      f.agentPrompt,
      '',
    )
    if (f.suggestedPatch !== undefined) {
      out.push('### 제안 패치', '', '```diff', f.suggestedPatch.trim(), '```', '')
    }
  }

  out.push(
    '---',
    '',
    '**주의**: `PLAUSIBLE` 은 검증이 실행 경로를 확정하지 못한 것이다 — 작업이 아니라 확인 대상이다.',
    'reachability 가 `unknown` 인 것은 안전하다는 뜻이 아니라 판정하지 못했다는 뜻이다.',
  )
  return out.join('\n')
}
