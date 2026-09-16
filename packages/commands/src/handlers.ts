import type { Delivery, TouchAction, TriggerSite } from '@veriqo/touches'
import type { CommandContext, CommandResult, HandlerMap } from './dispatch.js'
import { extractYamlFence, overrideRejectionMessage, validateOverride } from './override.js'

/**
 * 이미 있는 기능에 붙는 핸들러들.
 *
 * **서비스를 주입받는다.** 핸들러는 진입 경로에 독립적이어야 하고(ADR-0003),
 * SCM·저장소·리뷰 파이프라인을 직접 부르면 그럴 수 없다. 주입하지 않은 명령은
 * 맵에 들어가지 않으므로 디스패처가 "아직 없다"고 답한다.
 */

export type QuotaInfo = {
  /** 남은 것을 알 수 있으면 쓴다. 모르면 비운다 */
  remaining?: number
  limit?: number
  /** ISO */
  resetsAt?: string
  /** 알 수 없을 때 사용자에게 설명할 한 줄 */
  note?: string
}

export type CommandServices = {
  /** 리뷰를 돌린다. `full` 이면 이미 단 코멘트를 무시하고 전부 다시 본다 */
  review?: (input: {
    prNumber: number
    full: boolean
  }) => Promise<{ findings: number; skipped?: string }>
  /** 자동 리뷰 on/off 를 저장한다 */
  setPaused?: (input: { prNumber: number; paused: boolean }) => Promise<void>
  /** 모든 스레드를 resolve 한다. 처리한 수를 돌려준다 */
  resolveAll?: (prNumber: number) => Promise<number>
  /** PR 을 승인한다 */
  approve?: (prNumber: number) => Promise<void>
  /** 구독 한도를 조회한다. **리뷰를 소모하지 않는다** */
  quota?: () => Promise<QuotaInfo>
  /** 해석된 설정을 출처 주석과 함께 렌더한다 */
  configurationText?: () => Promise<string>
  /** 설정을 파일로 내보내는 PR 을 연다. PR 번호나 URL 을 돌려준다 */
  exportConfiguration?: (prNumber: number) => Promise<string>
  /** 이 PR 만의 설정 오버라이드를 저장한다 */
  applyOverride?: (input: { prNumber: number; yaml: string; keys: string[] }) => Promise<void>
  /** 설명의 `ignore` 를 반영한다 */
  setIgnored?: (input: { prNumber: number; ignored: boolean }) => Promise<void>
  /** pre-merge 체크를 다시 돌린다. 요약 한 줄을 돌려준다 */
  runChecks?: (prNumber: number) => Promise<{ summary: string; blocking: number }>
  /** 저장 전에 커스텀 체크를 시험한다 */
  evaluateCheck?: (input: {
    prNumber: number
    name: string
    instructions: string
    mode?: 'error' | 'warning'
  }) => Promise<{ status: string; explanation: string }>
  /** 실패한 체크를 무시해 언블록한다 */
  ignoreChecks?: (input: { prNumber: number; by: string }) => Promise<{ ignored: number }>
  /** post-merge 액션을 건너뛴다. 맞지 않은 이름을 돌려준다 */
  skipPostMerge?: (input: {
    prNumber: number
    names: string[]
  }) => Promise<{ skipped: number; unmatched: string[] }>
  /**
   * Finishing Touches 를 실행한다 (ADR-0018).
   *
   * **핸들러는 이 함수가 무엇을 하는지 모른다.** 스코프 판정·충돌 검사·쓰기
   * 세션·전달은 전부 주입된 쪽의 일이다 — 여기서 하는 것은 명령을 요청으로
   * 옮기는 것뿐이다.
   */
  touch?: (req: TouchRequest) => Promise<TouchReport>
  /**
   * 파일·CSV 를 learnings 로 넣는다 (ADR-0008 생성 경로 ②③).
   *
   * 경로 해석과 읽기는 주입된 쪽의 일이다 — 핸들러가 파일 시스템을 만지면
   * 진입 경로에 독립적이지 않게 된다.
   */
  /**
   * 변경의 다이어그램을 낸다 (ADR-0020).
   *
   * **종류를 사용자가 고르지 않는다.** 변경 성격이 정한다 — 스키마 변경에
   * sequence 를 그리면 의미 없는 화살표가 나온다.
   */
  diagrams?: (prNumber: number) => Promise<DiagramReport>
  /**
   * 구현 계획을 만든다 (ADR-0019).
   *
   * **5~10분 걸린다.** 호출자가 그 사실을 사용자에게 먼저 알려야 한다 —
   * 아무 응답 없이 10분이 지나면 명령이 삼켜진 것으로 보인다.
   */
  plan?: (input: { prNumber: number; refine?: string; by: string }) => Promise<PlanReport>
  /**
   * 프로젝트 고유 용어집을 만든다 (ADR-0008).
   *
   * **제안이지 적용이 아니다.** 파일로 쓸지는 주입된 쪽이 정한다.
   */
  vocabulary?: (prNumber: number) => Promise<TextReport>
  /**
   * 반복된 지적에서 path instruction 을 제안한다 (ADR-0008).
   *
   * **설정을 자동으로 바꾸지 않는다** — PR 로 올린다.
   */
  pathProposals?: (input: { prNumber: number; days: number }) => Promise<TextReport>
  importLearnings?: (input: {
    prNumber: number
    /** 사용자가 적은 경로 원문 */
    path: string
    /** `csv` 면 CSV 로 읽는다 */
    format: 'text' | 'csv'
    by: string
  }) => Promise<ImportOutcome>
}

export type TextReport = {
  /** 게시할 마크다운. 없으면 `reason` 이 있어야 한다 */
  markdown?: string
  /** 만들 것이 없었으면 왜 없는지. **조용한 빈 응답을 만들지 않는다** */
  reason?: string
  error?: string
}

export type PlanReport = {
  /** 게시할 마크다운 */
  markdown?: string
  /** 몇 번째 버전인가. **모든 버전을 보존한다** (ADR-0019) */
  version?: number
  /** 실패했으면 이유 */
  error?: string
}

export type DiagramReport = {
  /** 레이어별 다이어그램 */
  diagrams: Array<{ layer: number; title: string; kind: string; mermaid: string }>
  /** 다이어그램이 없으면 왜 없는지. **조용히 빈 응답을 주지 않는다** */
  reason?: string
}

export type ImportOutcome = {
  added: number
  /** 건너뛴 줄과 이유. **조용히 버리지 않는다** */
  skipped: Array<{ line: number; reason: string }>
  /** 실패했으면 이유. 성공이면 비운다 */
  error?: string
  /** 사용자에게 보여 줄 "Learnings Added" 섹션 */
  section?: string
}

export type TouchRequest = {
  prNumber: number
  /** 어떤 액션인가. `recipe` 는 커스텀 레시피다 */
  action: TouchAction | 'recipe'
  /**
   * 사용자가 고른 전달 방식.
   *
   * **없는 것과 기본값은 다르다.** 명령이 전달 방식을 말하지 않았으면 액션
   * 기본값을 쓰는데, 그 기본값은 액션 정의가 갖고 있다 (`ACTION_SPECS`).
   * 여기서 채워 넣으면 두 곳이 기본값을 갖게 된다.
   */
  delivery?: Delivery
  /** `run <name>` 의 레시피 이름 */
  recipe?: string
  /** 어디서 불렸나. 스코프 판정에 쓴다 (ADR-0018 Part 3) */
  site: TriggerSite
  /** 명령이 달린 코멘트. 스레드 답글이면 그 스레드를 찾는 키다 */
  commentId: number
  /** 명령을 쓴 사람 */
  by: string
}

export type TouchReport = {
  /** 실제로 무언가 바꿨나 */
  changed: boolean
  /** 사용자에게 돌려줄 마크다운 */
  report: string
}

export function buildHandlers(services: CommandServices): HandlerMap {
  const map: HandlerMap = {}

  if (services.review !== undefined) {
    const run =
      (full: boolean) =>
      async (ctx: CommandContext): Promise<CommandResult> => {
        const r = await services.review?.({ prNumber: ctx.prNumber, full })
        if (r === undefined) return { acted: false }
        if (r.skipped !== undefined) {
          // **건너뛴 것과 결함이 없는 것은 다르다** (ADR-0020). 이유를 말한다.
          return { acted: false, reply: `리뷰를 건너뛰었다: ${r.skipped}` }
        }
        return {
          acted: true,
          reply:
            r.findings === 0
              ? `${full ? '전체' : '증분'} 리뷰를 마쳤다 — 게시 기준을 넘은 결함이 없다.`
              : `${full ? '전체' : '증분'} 리뷰를 마쳤다 — finding ${r.findings}개.`,
        }
      }
    map.review = run(false)
    map['full review'] = run(true)
  }

  if (services.setPaused !== undefined) {
    map.pause = async (ctx) => {
      await services.setPaused?.({ prNumber: ctx.prNumber, paused: true })
      return { acted: true, reply: '자동 리뷰를 멈췄다. `@veriqo resume` 으로 재개한다.' }
    }
    map.resume = async (ctx) => {
      await services.setPaused?.({ prNumber: ctx.prNumber, paused: false })
      return { acted: true, reply: '자동 리뷰를 재개했다.' }
    }
  }

  if (services.setIgnored !== undefined) {
    map.ignore = async (ctx) => {
      await services.setIgnored?.({ prNumber: ctx.prNumber, ignored: true })
      return {
        acted: true,
        // 되돌리는 법과 **언제** 되돌아오는지를 함께 말한다.
        reply:
          '이 PR 의 자동 리뷰를 끈다. 설명에서 이 줄을 지우면 **다음 커밋부터** 재개한다. chat 과 다른 명령은 계속 동작한다.',
      }
    }
  }

  if (services.resolveAll !== undefined) {
    map.resolve = async (ctx) => {
      const n = await services.resolveAll?.(ctx.prNumber)
      return {
        acted: true,
        // **수락으로 세지 않는다** — 메트릭이 이 구분에 기댄다 (ADR-0008).
        reply: `스레드 ${n ?? 0}개를 resolve 했다. 이것은 수락으로 세지 않는다 — 머지 블로커만 치운다.`,
      }
    }
  }

  if (services.approve !== undefined) {
    map.approve = async (ctx) => {
      await services.approve?.(ctx.prNumber)
      return { acted: true, reply: '스레드를 정리하고 승인했다.' }
    }
  }

  if (services.quota !== undefined) {
    map['rate limit'] = async () => {
      const q = await services.quota?.()
      return { acted: false, reply: formatQuota(q) }
    }
  }

  if (services.runChecks !== undefined) {
    map['run pre-merge checks'] = async (ctx) => {
      const r = await services.runChecks?.(ctx.prNumber)
      if (r === undefined) return { acted: false }
      return {
        acted: true,
        reply:
          r.blocking > 0
            ? `pre-merge 체크를 다시 돌렸다 — ${r.summary}. ${r.blocking}개가 머지를 막는다.`
            : `pre-merge 체크를 다시 돌렸다 — ${r.summary}.`,
      }
    }
  }

  if (services.evaluateCheck !== undefined) {
    map['evaluate custom pre-merge check'] = async (ctx) => {
      const name = ctx.flags.name[0]
      const instructions = ctx.flags.instructions
      // **저장 전 시험이므로 둘 다 필요하다.** 하나만 주고 돌리면 무엇을
      // 시험했는지 알 수 없다.
      if (name === undefined || instructions === undefined) {
        return {
          acted: false,
          reply: '`--name` 과 `--instructions` 가 모두 필요하다 — 저장 전 시험이다.',
        }
      }
      const r = await services.evaluateCheck?.({
        prNumber: ctx.prNumber,
        name,
        instructions,
        ...(ctx.flags.mode !== undefined ? { mode: ctx.flags.mode } : {}),
      })
      if (r === undefined) return { acted: false }
      return {
        acted: false,
        reply: [
          `\`${name}\` 시험 결과: **${r.status}**`,
          '',
          r.explanation,
          '',
          '설정에 저장하지 않았다 — `.coderabbit.yaml` 의 `custom_checks` 에 직접 넣으라.',
        ].join('\n'),
      }
    }
  }

  if (services.ignoreChecks !== undefined) {
    map['ignore pre-merge checks'] = async (ctx) => {
      const r = await services.ignoreChecks?.({ prNumber: ctx.prNumber, by: ctx.author })
      if (r === undefined) return { acted: false }
      if (r.ignored === 0) {
        return { acted: false, reply: '무시할 실패 체크가 없다.' }
      }
      return {
        acted: true,
        // **이 PR 에만 적용된다**를 말한다. 설정을 바꾼 것으로 오해하면 안 된다.
        reply: `실패한 체크 ${r.ignored}개를 무시한다. **이 PR 에만** 적용되며 결과는 \`[IGNORED]\` 로 남는다.`,
      }
    }
  }

  if (services.skipPostMerge !== undefined) {
    map['skip post-merge actions'] = async (ctx) => {
      const r = await services.skipPostMerge?.({ prNumber: ctx.prNumber, names: ctx.flags.name })
      if (r === undefined) return { acted: false }
      const lines = [
        r.skipped === 0
          ? '건너뛸 post-merge 액션이 없다.'
          : `post-merge 액션 ${r.skipped}개를 건너뛴다.`,
      ]
      // 맞지 않은 이름을 조용히 버리지 않는다 — 오타면 건너뛴 줄 안다.
      if (r.unmatched.length > 0) {
        lines.push(
          '',
          `이름이 맞지 않았다: ${r.unmatched.map((n) => `\`${n}\``).join(', ')}`,
          '이름은 정확히 일치해야 하며 대소문자를 구분한다.',
        )
      }
      return { acted: r.skipped > 0, reply: lines.join('\n') }
    }
  }

  if (services.touch !== undefined) {
    // 명령 → 액션·전달 방식. **여기서 기본값을 정하지 않는다** — 명령이
    // 전달 방식을 말하지 않으면 `delivery` 를 비워 보내고, 액션 정의가 정한다.
    const touch =
      (action: TouchAction | 'recipe', delivery?: Delivery) =>
      async (ctx: CommandContext): Promise<CommandResult> => {
        const site = triggerSiteOf(ctx.site)
        if (site === undefined) {
          // 파서의 위치 제약이 먼저 걸러 여기 오지 않는다. 그래도 조용히
          // 성공으로 두지 않는다 — 제약이 바뀌면 이 줄이 먼저 말한다.
          return { acted: false, reply: 'PR 설명에서는 수정 명령을 쓸 수 없다.' }
        }
        const recipe = action === 'recipe' ? ctx.args.trim() : undefined
        if (action === 'recipe' && (recipe === undefined || recipe === '')) {
          return { acted: false, reply: '`run <recipe>` — 돌릴 레시피 이름이 필요하다.' }
        }
        const r = await services.touch?.({
          prNumber: ctx.prNumber,
          action,
          ...(delivery !== undefined ? { delivery } : {}),
          ...(recipe !== undefined ? { recipe } : {}),
          site,
          commentId: ctx.commentId,
          by: ctx.author,
        })
        if (r === undefined) return { acted: false }
        // **`acted` 는 바꿨는지다.** 관문에 걸려 안내만 돌려준 것과 커밋한
        // 것을 같게 기록하면, 중복 방지가 안 한 일을 한 것으로 센다.
        return { acted: r.changed, reply: r.report }
      }

    map.autofix = touch('autofix')
    map['autofix stacked pr'] = touch('autofix', 'stacked_pr')
    // 우리 코멘트에 딸린 준비된 변경을 이 브랜치에 얹는다. 코멘트 id 로
    // 어느 변경인지 찾는 것은 주입된 쪽의 일이다.
    map['local commit'] = touch('autofix', 'commit')
    map['fix-ci'] = touch('fix_ci')
    map['fix-ci commit'] = touch('fix_ci', 'commit')
    map['generate docstrings'] = touch('docstrings')
    map['generate unit tests'] = touch('unit_tests')
    map.simplify = touch('simplify')
    map['resolve merge conflict'] = touch('resolve_merge_conflict')
    map.run = touch('recipe')
  }

  if (services.diagrams !== undefined) {
    map['generate sequence diagram'] = async (ctx) => {
      const r = await services.diagrams?.(ctx.prNumber)
      if (r === undefined) return { acted: false }
      if (r.diagrams.length === 0) {
        return {
          acted: false,
          // **그릴 것이 없는 것과 실패한 것을 구분해 말한다.**
          reply: r.reason ?? '그릴 만한 구조 변경이 없어 다이어그램을 만들지 않았다.',
        }
      }
      const blocks = r.diagrams.map((d) =>
        [
          `### L${d.layer} ${d.title} — \`${d.kind}\``,
          '',
          '```mermaid',
          d.mermaid.trim(),
          '```',
        ].join('\n'),
      )
      return {
        acted: true,
        reply: [
          `다이어그램 ${r.diagrams.length}개.`,
          '종류는 변경 성격이 정한다 — 스키마는 class, 요청/응답은 sequence, 영속화는 ER 이다.',
          '',
          ...blocks,
        ].join('\n'),
      }
    }
  }

  if (services.plan !== undefined) {
    map.plan = async (ctx) => {
      const refine = ctx.args.trim()
      const r = await services.plan?.({
        prNumber: ctx.prNumber,
        ...(refine !== '' ? { refine } : {}),
        by: ctx.author,
      })
      if (r === undefined) return { acted: false }
      if (r.error !== undefined) return { acted: false, reply: r.error }
      if (r.markdown === undefined || r.markdown.trim() === '') {
        // **조용한 성공을 만들지 않는다.**
        return { acted: false, reply: '계획을 만들지 못했다 — 출력이 비어 있다.' }
      }
      return {
        acted: true,
        reply:
          r.version === undefined || r.version <= 1
            ? r.markdown
            : `${r.markdown}\n\n_버전 ${r.version}. 이전 버전은 위 코멘트에 남아 있다._`,
      }
    }
  }

  if (services.vocabulary !== undefined) {
    map['generate project vocabulary'] = async (ctx) => {
      const r = await services.vocabulary?.(ctx.prNumber)
      return textResult(r)
    }
  }

  if (services.pathProposals !== undefined) {
    map['emit path instructions'] = async (ctx) => {
      // `--days N` 을 받는다. 없으면 7일 (ADR-0008 의 기본).
      const raw = ctx.flags.name[0]
      const days = raw === undefined ? 7 : Number.parseInt(raw, 10)
      const r = await services.pathProposals?.({
        prNumber: ctx.prNumber,
        days: Number.isInteger(days) && days > 0 ? days : 7,
      })
      return textResult(r)
    }
  }

  if (services.importLearnings !== undefined) {
    const doImport =
      (format: 'text' | 'csv') =>
      async (ctx: CommandContext): Promise<CommandResult> => {
        const path = importPath(ctx.args, format)
        if (path === undefined) {
          return {
            acted: false,
            reply:
              format === 'csv'
                ? '`import file <경로>.csv as Learnings data` — 읽을 CSV 경로가 필요하다.'
                : '`add a learning using <경로>` — 읽을 파일 경로가 필요하다.',
          }
        }
        const r = await services.importLearnings?.({
          prNumber: ctx.prNumber,
          path,
          format,
          by: ctx.author,
        })
        if (r === undefined) return { acted: false }
        if (r.error !== undefined) return { acted: false, reply: r.error }

        const lines = [
          r.added === 0
            ? `\`${path}\` 에서 넣을 규약을 찾지 못했다.`
            : `\`${path}\` 에서 규약 ${r.added}개를 넣었다.`,
        ]
        // **건너뛴 줄을 조용히 버리지 않는다.** 30줄짜리 파일을 넣었는데 3개만
        // 들어가면 사용자는 나머지가 어디 갔는지 알아야 한다.
        if (r.skipped.length > 0) {
          const shown = r.skipped.slice(0, 5).map((s) => `- ${s.line}행: ${s.reason}`)
          lines.push(
            '',
            `건너뛴 줄 ${r.skipped.length}개:`,
            ...shown,
            ...(r.skipped.length > 5 ? [`- 그 밖에 ${r.skipped.length - 5}개`] : []),
          )
        }
        if (r.section !== undefined && r.section !== '') lines.push('', r.section)
        return { acted: r.added > 0, reply: lines.join('\n') }
      }

    map['add a learning using'] = doImport('text')
    map['import file'] = doImport('csv')
  }

  if (services.configurationText !== undefined) {
    map.configuration = async () => {
      const text = await services.configurationText?.()
      return { acted: false, reply: text ?? '설정을 읽지 못했다' }
    }
  }

  if (services.exportConfiguration !== undefined) {
    map['generate configuration'] = async (ctx) => {
      const where = await services.exportConfiguration?.(ctx.prNumber)
      return { acted: true, reply: `설정을 내보내는 PR 을 열었다: ${where ?? ''}`.trim() }
    }
  }

  if (services.applyOverride !== undefined) {
    map['configuration override'] = async (ctx) => {
      const yaml = extractYamlFence(ctx.raw)
      if (yaml === undefined) {
        return {
          acted: false,
          reply: '`configuration override` 뒤에 YAML 코드 펜스가 있어야 한다.',
        }
      }
      const v = validateOverride(yaml)
      if (!v.ok) return { acted: false, reply: overrideRejectionMessage(v) }
      await services.applyOverride?.({ prNumber: ctx.prNumber, yaml: v.yaml, keys: v.keys })
      return { acted: true, reply: `이 PR 에만 설정을 덮었다: ${v.keys.join(', ')}` }
    }
  }

  return map
}

/**
 * 텍스트 보고를 명령 응답으로.
 *
 * **세 상태를 구분한다**: 실패 / 만들 것이 없었다 / 만들었다. 셋을 합치면
 * 사용자가 명령이 먹었는지조차 알 수 없다.
 */
function textResult(r: TextReport | undefined): CommandResult {
  if (r === undefined) return { acted: false }
  if (r.error !== undefined) return { acted: false, reply: r.error }
  if (r.markdown === undefined || r.markdown.trim() === '') {
    return { acted: false, reply: r.reason ?? '만들 것이 없었다.' }
  }
  return { acted: true, reply: r.markdown }
}

/**
 * 임포트 명령의 인자에서 경로를 뽑는다.
 *
 * CSV 는 `import file rules.csv as Learnings data` 형태라 **뒤에 꼬리말이
 * 붙는다.** 그것을 경로에 포함시키면 파일을 못 찾는다.
 */
export function importPath(args: string, format: 'text' | 'csv'): string | undefined {
  let s = args.trim()
  if (s === '') return undefined
  if (format === 'csv') {
    // `as Learnings data` · `as learnings` 등 — `as` 이후를 버린다.
    s = s.replace(/\s+as\s+.*$/i, '').trim()
  }
  // 사용자가 백틱이나 따옴표로 감싸는 경우가 흔하다.
  s = s
    .replace(/^[`'"]+/, '')
    .replace(/[`'"]+$/, '')
    .trim()
  return s === '' ? undefined : s
}

/**
 * 명령 자리를 트리거 자리로 옮긴다.
 *
 * `pr_description` 은 트리거가 아니다 — 설명은 사람이 쓰는 문서이고 수정
 * 세션을 여는 자리가 아니다. **없는 값을 억지로 만들지 않고 `undefined` 로
 * 돌려준다.**
 */
export function triggerSiteOf(site: CommandContext['site']): TriggerSite | undefined {
  return site === 'pr_description' ? undefined : site
}

/**
 * 한도 표시.
 *
 * **모르는 것은 모른다고 쓴다.** 구독제에서는 남은 리뷰 수가 노출되지 않을 수
 * 있는데, 그때 `0` 이나 `무제한` 을 쓰면 둘 다 거짓이다.
 */
export function formatQuota(q: QuotaInfo | undefined): string {
  if (q === undefined) return '한도를 조회하지 못했다.'
  const parts: string[] = []
  if (q.remaining !== undefined) {
    parts.push(
      q.limit === undefined ? `남은 리뷰 ${q.remaining}` : `남은 리뷰 ${q.remaining}/${q.limit}`,
    )
  }
  if (q.resetsAt !== undefined) parts.push(`초기화 ${q.resetsAt}`)
  if (parts.length === 0) {
    return q.note ?? '남은 리뷰 수를 알 수 없다 — 구독 한도가 수치로 노출되지 않는다.'
  }
  const line = parts.join(' · ')
  return q.note === undefined ? line : `${line}\n${q.note}`
}
