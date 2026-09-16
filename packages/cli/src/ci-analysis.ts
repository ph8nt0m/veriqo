import {
  type FailingCheck,
  type FileDiff,
  type Finding,
  findingFingerprint,
  findingId,
} from '@veriqo/core'
import { type CiError, parseCiLog } from '@veriqo/tools'

/**
 * CI 실패를 관련 라인 옆에 놓는다 (CI/CD Pipeline Analysis).
 *
 * 로그 전체를 코멘트로 붙이면 사용자가 스크롤해서 직접 찾아야 하고, 그럴
 * 거면 CI 탭을 보면 된다. **파일·라인을 짚어야 의미가 있다.**
 *
 * 리뷰 finding 과 같은 모양으로 만들되 **출처를 분명히 한다** — 우리가
 * 판단한 것이 아니라 CI 가 말한 것이다. 확신을 1.0 으로 두는 이유도 그것이다:
 * 추측이 아니라 **인용**이다.
 */

export type CiFindingInput = {
  checks: readonly FailingCheck[]
  files: readonly FileDiff[]
  /** 스냅샷 id. finding id 계산에 쓴다 */
  patchId: string
}

export function ciFindings(input: CiFindingInput): Finding[] {
  const changedFiles = input.files.map((f) => f.path)
  const out: Finding[] = []

  for (const check of input.checks) {
    // **우리 체크는 건너뛴다.** `veriqo/review` 실패를 인라인으로 다시 달면
    // 리뷰가 자기 자신을 지적하는 고리가 된다.
    if (check.own) continue
    for (const e of parseCiLog(check.log, { check: check.name, changedFiles })) {
      out.push(toFinding(e, input.patchId, check))
    }
  }
  return out
}

function toFinding(e: CiError, patchId: string, check: FailingCheck): Finding {
  // 스니펫 자리에 원본 줄을 쓴다. id 가 로그 내용에 묶이므로 같은 오류가
  // 계속 나면 같은 id 가 되어 중복 코멘트가 억제된다.
  const snippet = `ci:${check.name}:${e.raw}`
  const where = `${e.file}:${e.line}${e.column === undefined ? '' : `:${e.column}`}`
  const link = check.url === undefined ? '' : `\n\n[체크 보기](${check.url})`

  return {
    id: findingId({ patchId, file: e.file, snippet, category: 'stability and availability' }),
    fingerprint: findingFingerprint({
      file: e.file,
      snippet,
      category: 'stability and availability',
    }),
    file: e.file,
    lineStart: e.line,
    lineEnd: e.line,
    type: 'Potential issue',
    // CI 가 빨간 것은 **머지를 막는 사실**이다. 추측이 아니므로 major 다.
    severity: e.severity === 'warning' ? 'minor' : 'major',
    category: 'stability and availability',
    effort: { effort: 'low', reward: 'high' },
    // **1.0 이다.** 우리가 판단한 것이 아니라 CI 가 말한 것을 옮긴 것이다.
    confidence: 1,
    verdict: 'CONFIRMED',
    shortSummary: `CI 실패: ${e.message}`.slice(0, 60),
    summary: `\`${check.name}\` 이 여기서 실패했다 — ${e.message}`,
    failureScenario: `CI 체크 \`${check.name}\` 이 \`${where}\` 에서 ${e.severity === 'warning' ? '경고를' : '오류를'} 냈다. 이 상태로는 머지가 막힌다.`,
    agentPrompt: `In \`${e.file}\` at line ${e.line}, CI check "${check.name}" reported: ${e.message}. Fix the cause of this failure. Do not suppress or skip the check.`,
    comment:
      [
        `**CI 실패** — \`${check.name}\``,
        '',
        '```',
        e.raw,
        '```',
        '',
        '이 지적은 우리 판단이 아니라 **CI 로그를 옮긴 것**이다.',
      ].join('\n') + link,
    provenance: { dimension: 'ci' },
  }
}

/**
 * CI finding 을 리뷰 finding 과 합친다.
 *
 * **같은 라인에 둘 다 있으면 리뷰 쪽을 남긴다.** CI 는 무엇이 깨졌는지만
 * 말하고, 리뷰는 왜 깨졌는지와 어떻게 고치는지를 말한다 — 후자가 더 유용하다.
 * 다만 **버리는 것이 아니라** 리뷰 finding 의 설명에 CI 가 확인했다고 적는다.
 */
export function mergeCiFindings(
  review: readonly Finding[],
  ci: readonly Finding[],
): { merged: Finding[]; suppressed: number } {
  const merged = [...review]
  let suppressed = 0

  for (const c of ci) {
    const at = merged.findIndex(
      (r) => r.file === c.file && r.lineStart <= c.lineEnd && r.lineEnd >= c.lineStart,
    )
    if (at === -1) {
      merged.push(c)
      continue
    }
    const existing = merged[at]
    if (existing === undefined) continue
    suppressed += 1
    merged[at] = {
      ...existing,
      // CI 가 같은 곳을 짚었다는 것은 **독립적인 확인**이다. 그 사실을 남긴다.
      summary: `${existing.summary} (CI \`${c.provenance.dimension === 'ci' ? ciName(c) : '?'}\` 도 이 줄에서 실패했다)`,
      confidence: Math.max(existing.confidence, 0.95),
    }
  }
  return { merged, suppressed }
}

function ciName(f: Finding): string {
  const m = /^`([^`]+)` 이 여기서 실패했다/.exec(f.summary)
  return m?.[1] ?? 'check'
}
