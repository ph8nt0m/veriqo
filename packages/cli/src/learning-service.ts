import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import type { CommandServices, ImportOutcome } from '@veriqo/commands'
import { loadConfig } from '@veriqo/config'
import {
  collectResult,
  type GithubAdapter,
  type PrRef,
  REVIEW_TOOL_POLICY,
  runClaude,
} from '@veriqo/core'
import {
  type AddedLearning,
  approvalDelayOf,
  autoApproveAt,
  buildChatPrompt,
  CHAT_OUTPUT_SCHEMA,
  type ImportedLearning,
  isOptedOut,
  parseChatOutput,
  parseLearningCsv,
  parseLearningFile,
  renderLearningsAdded,
  sanitizeLearningText,
} from '@veriqo/learnings'
import { addLearning, candidateLearnings, type Db } from '@veriqo/store'

/**
 * learnings 생성 경로를 실제 서비스에 연결한다 (ADR-0008).
 *
 * 세 경로가 같은 저장 흐름을 쓴다 — 채팅·파일·CSV. 다른 것은 **텍스트를
 * 어디서 가져오나**뿐이다.
 */

export type LearningDeps = {
  gh: GithubAdapter
  pr: PrRef
  repoId: string
  repoRoot: string
  db: Db
  /** PR 이 아직 열려 있나. 열려 있으면 새 learning 은 그 PR 에만 적용된다 */
  prOpen?: boolean
  model?: string
  executable?: string
  onLog?: (line: string) => void
}

/** 임포트 파일 한 개의 상한. 실수로 큰 파일을 넣는 것을 막는다 */
const MAX_IMPORT_BYTES = 512 * 1024

/**
 * 리포 안의 경로로만 읽는다.
 *
 * **PR 코멘트는 누구나 쓸 수 있다.** `add a learning using ../../../.ssh/id_rsa`
 * 를 그대로 읽으면 리포 밖 파일 내용이 learning 으로 저장되고 다음 리뷰
 * 프롬프트에 실려 나간다. 절대 경로·상위 탈출을 **거부**한다.
 */
export function resolveInRepo(repoRoot: string, raw: string): { path: string } | { error: string } {
  const cleaned = raw.trim().replace(/^\.\/+/, '')
  if (cleaned === '') return { error: '읽을 경로가 비어 있다' }
  if (isAbsolute(cleaned) || cleaned.startsWith('~')) {
    return { error: `리포 안의 상대 경로만 읽는다: \`${raw}\`` }
  }
  const abs = resolve(repoRoot, cleaned)
  const rel = relative(repoRoot, abs)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    return { error: `리포 밖을 읽지 않는다: \`${raw}\`` }
  }
  return { path: abs }
}

export function buildImportService(
  deps: LearningDeps,
): NonNullable<CommandServices['importLearnings']> {
  return async ({ path, format, by, prNumber }): Promise<ImportOutcome> => {
    const at = resolveInRepo(deps.repoRoot, path)
    if ('error' in at) return { added: 0, skipped: [], error: at.error }

    let content: string
    try {
      const buf = await readFile(at.path)
      if (buf.byteLength > MAX_IMPORT_BYTES) {
        return {
          added: 0,
          skipped: [],
          error: `\`${path}\` 가 ${Math.round(MAX_IMPORT_BYTES / 1024)}KB 를 넘는다 — 규약 파일이 맞는지 확인하라.`,
        }
      }
      content = buf.toString('utf8')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { added: 0, skipped: [], error: `\`${path}\` 를 읽지 못했다: ${msg}` }
    }

    const parsed = format === 'csv' ? parseLearningCsv(content) : parseLearningFile(content)
    const stored = await storeLearnings(deps, parsed.learnings, {
      source: format === 'csv' ? 'csv' : 'file',
      by,
      prNumber,
    })

    return {
      added: stored.added.length,
      skipped: parsed.skipped,
      ...(stored.section !== '' ? { section: stored.section } : {}),
    }
  }
}

/**
 * 채팅 자연어 처리 (ADR-0008 생성 경로 ① · ADR-0016).
 *
 * **읽기 전용 세션이다.** 리뷰와 같은 하드 락을 쓴다 — 사용자가 "고쳐 줘"라고
 * 해도 여기서 고치지 않는다. 수정은 Finishing Touches 의 명시적 트리거를
 * 거쳐야 한다 (ADR-0018 Part 5).
 */
export function buildChatService(deps: LearningDeps): (
  text: string,
  ctx: { prNumber: number; author: string },
) => Promise<{
  reply: string
  acted: boolean
}> {
  return async (text, ctx) => {
    const loaded = await loadConfig({ repoRoot: deps.repoRoot })
    const meta = await deps.gh.fetchPrMeta(deps.pr)
    const existing = candidateLearnings(deps.db, deps.repoId)
      .filter((l) => l.status !== 'rejected')
      .slice(0, 50)
      .map((l) => l.text)

    const prompt = buildChatPrompt({
      comment: text,
      prTitle: meta.title,
      prNumber: ctx.prNumber,
      ...(existing.length > 0 ? { existing } : {}),
      ...(loaded.config.language !== undefined ? { language: loaded.config.language } : {}),
    })

    let result: Awaited<ReturnType<typeof collectResult>>
    try {
      result = await collectResult(
        runClaude(prompt, {
          cwd: deps.repoRoot,
          // 리뷰와 같은 읽기 전용 하드 락 (ADR-0010).
          ...REVIEW_TOOL_POLICY,
          jsonSchema: CHAT_OUTPUT_SCHEMA,
          ...(deps.model !== undefined ? { model: deps.model } : {}),
          ...(deps.executable !== undefined ? { executable: deps.executable } : {}),
        }),
      )
    } catch (e) {
      // **침묵하지 않는다.** 말을 걸었는데 아무 반응이 없으면 도구가 죽은 것으로 읽힌다.
      return {
        reply: `답변을 만들지 못했다: ${e instanceof Error ? e.message : String(e)}`,
        acted: false,
      }
    }
    if (result === undefined || result.isError) {
      return { reply: '답변 세션이 오류로 끝났다.', acted: false }
    }

    const parsed = parseChatOutput(result.structuredOutput)
    if (parsed.answer.reply.trim() === '') {
      return { reply: '답변을 만들지 못했다 — 출력이 비어 있다.', acted: false }
    }

    const stored = await storeLearnings(
      deps,
      parsed.answer.learnings.map((l) => {
        const s = sanitizeLearningText(l.text)
        return {
          text: s.text,
          masked: s.masked,
          ...(l.filePattern !== undefined ? { filePattern: l.filePattern } : {}),
        }
      }),
      { source: 'chat', by: ctx.author, prNumber: ctx.prNumber },
    )

    const reply =
      stored.section === '' ? parsed.answer.reply : `${parsed.answer.reply}\n\n${stored.section}`
    return { reply, acted: stored.added.length > 0 }
  }
}

/**
 * 세 경로의 공통 저장 흐름.
 *
 * **열린 PR 에서 만든 learning 은 그 PR 에만 적용된다** (ADR-0008 소스 PR
 * 스코핑). 리뷰 중에 합의한 임시 규약이 머지도 되기 전에 전역 규칙이 되면,
 * 채택되지 않은 결정이 다른 PR 의 리뷰를 바꾼다.
 */
async function storeLearnings(
  deps: LearningDeps,
  items: readonly ImportedLearning[],
  ctx: { source: 'chat' | 'file' | 'csv'; by: string; prNumber: number },
): Promise<{ added: AddedLearning[]; section: string }> {
  if (items.length === 0) return { added: [], section: '' }

  const loaded = await loadConfig({ repoRoot: deps.repoRoot })
  // **꺼져 있으면 저장하지 않는다.** opt_out 은 비활성화가 아니라 "이 데이터를
  // 갖지 않겠다"는 뜻이다 (ADR-0008).
  if (isOptedOut(loaded.config)) return { added: [], section: '' }
  const delay = approvalDelayOf(loaded.config)
  const now = Math.floor(Date.now() / 1000)
  const pendingDays = Math.ceil((autoApproveAt(now, delay) - now) / 86_400)
  // PR 이 열려 있는지 모르면 **좁은 쪽**이다 — 전역으로 새는 것보다 그 PR 에만
  // 적용되는 편이 되돌리기 쉽다.
  const prScoped = deps.prOpen !== false

  const added: AddedLearning[] = []
  for (const item of items) {
    addLearning(deps.db, {
      repoId: deps.repoId,
      text: item.text,
      source: ctx.source,
      createdBy: ctx.by,
      // `approval_delay: 0` 이면 즉시 적용이므로 승인 상태로 넣는다.
      status: delay === 0 ? 'approved' : 'pending',
      sourcePrNumber: ctx.prNumber,
      prScoped,
      ...(item.filePattern !== undefined ? { filePattern: item.filePattern } : {}),
    })
    added.push({
      text: item.text,
      ...(item.filePattern !== undefined ? { filePattern: item.filePattern } : {}),
      ...(prScoped ? { prScopedTo: ctx.prNumber } : {}),
      ...(pendingDays > 0 ? { pendingDays } : {}),
      ...(item.masked.length > 0 ? { masked: item.masked } : {}),
    })
  }

  deps.onLog?.(`learning ${added.length}개 저장 (${ctx.source})`)
  return { added, section: renderLearningsAdded(added) }
}
