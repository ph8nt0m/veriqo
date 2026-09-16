import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { CommandServices, TextReport } from '@veriqo/commands'
import { loadConfig } from '@veriqo/config'
import { collectResult, REVIEW_TOOL_POLICY, rowToFinding, runClaude } from '@veriqo/core'
import {
  buildVocabPrompt,
  type FeedbackSample,
  MIN_REPEATS,
  parseVocabulary,
  proposePathInstructions,
  renderProposals,
  renderProposalYaml,
  renderVocabulary,
  VOCAB_OUTPUT_SCHEMA,
} from '@veriqo/learnings'
import { activeFindings, type Db, recentReviews } from '@veriqo/store'

/**
 * `generate project vocabulary` · `emit path instructions` (ADR-0008).
 *
 * **둘 다 제안이다.** 용어집은 파일로 쓰고, path instruction 은 YAML 조각을
 * 보여 준다 — 어느 쪽도 설정을 자동으로 바꾸지 않는다.
 */

export type VocabDeps = {
  repoId: string
  repoRoot: string
  db: Db
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

/** 용어집 파일 경로 */
export const VOCAB_FILE = '.veriqo/vocabulary.md'

export function buildVocabularyService(
  deps: VocabDeps,
): NonNullable<CommandServices['vocabulary']> {
  return async (): Promise<TextReport> => {
    const loaded = await loadConfig({ repoRoot: deps.repoRoot })
    const prompt = buildVocabPrompt({
      repoName: deps.repoId,
      ...(loaded.config.language !== undefined ? { language: loaded.config.language } : {}),
    })

    let result: Awaited<ReturnType<typeof collectResult>>
    try {
      result = await collectResult(
        runClaude(prompt, {
          cwd: deps.repoRoot,
          // 리포를 읽어 용어를 찾는다. **읽기 전용이다** (ADR-0010).
          ...REVIEW_TOOL_POLICY,
          jsonSchema: VOCAB_OUTPUT_SCHEMA,
          ...(deps.model !== undefined ? { model: deps.model } : {}),
          ...(deps.executable !== undefined ? { executable: deps.executable } : {}),
        }),
      )
    } catch (e) {
      return {
        error: `용어집 세션을 시작하지 못했다: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
    if (result === undefined) return { error: '용어집 세션이 result 없이 끝났다' }
    if (result.isError) return { error: `용어집 세션이 오류로 끝났다 (${result.subtype})` }

    const parsed = parseVocabulary(result.structuredOutput)
    if (parsed.terms.length === 0) {
      // **"못 찾았다"와 "실패했다"를 구분한다.** 일반 용어만 있는 리포도 있다.
      return {
        reason: '이 리포 고유의 용어를 찾지 못했다 — 일반 프로그래밍 용어만 쓰는 리포일 수 있다.',
      }
    }

    const markdown = renderVocabulary(parsed.terms)
    const path = join(deps.repoRoot, VOCAB_FILE)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, markdown, 'utf8')
    if (parsed.rejected > 0) deps.onLog?.(`용어 ${parsed.rejected}개가 형식을 어겨 버렸다`)
    deps.onLog?.(`${VOCAB_FILE} 에 용어 ${parsed.terms.length}개를 썼다`)

    return {
      markdown: [
        `용어 ${parsed.terms.length}개를 \`${VOCAB_FILE}\` 에 썼다.`,
        '',
        markdown.split('\n').slice(2).join('\n'),
      ].join('\n'),
    }
  }
}

/** 최근 며칠 안의 리뷰만 본다 */
const DAY = 86_400

export function buildProposalService(
  deps: VocabDeps,
): NonNullable<CommandServices['pathProposals']> {
  return async ({ days }): Promise<TextReport> => {
    const since = Math.floor(Date.now() / 1000) - days * DAY
    const reviews = recentReviews(deps.db, deps.repoId, 100).filter(
      (r) => r.status === 'success' && r.startedAt >= since,
    )
    if (reviews.length === 0) {
      return { reason: `최근 ${days}일간 성공한 리뷰가 없다 — 제안을 뽑을 근거가 없다.` }
    }

    const samples: FeedbackSample[] = []
    for (const r of reviews) {
      for (const f of activeFindings(deps.db, r.id).map(rowToFinding)) {
        samples.push({ file: f.file, summary: f.shortSummary, category: f.category })
      }
    }

    const proposals = proposePathInstructions(samples)
    if (proposals.length === 0) {
      return {
        reason: `최근 ${days}일간 같은 영역에서 ${MIN_REPEATS}회 이상 반복된 지적이 없다 — 제안할 path instruction 이 없다.`,
      }
    }

    deps.onLog?.(`제안 ${proposals.length}건 (리뷰 ${reviews.length}건, 지적 ${samples.length}건)`)
    return {
      markdown: [
        renderProposals(proposals, days),
        '',
        '```yaml',
        renderProposalYaml(proposals),
        '```',
      ].join('\n'),
    }
  }
}
