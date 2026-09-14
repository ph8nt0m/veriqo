import { COMMANDS, type CommandSite, SITE_LABEL } from './registry.js'

/**
 * `@veriqo help` — 명령 레퍼런스.
 *
 * **테이블에서 생성한다.** 손으로 쓰면 명령을 추가할 때 안내가 뒤처지고,
 * 안내와 구현이 벌어지면 사용자가 도구를 고장으로 본다.
 *
 * 자리별로 묶는다 — 사용자가 알아야 하는 것은 "무엇이 있나"보다
 * **"이걸 어디에 써야 하나"**다. 위치 제약이 실제로 거부를 만들기 때문이다.
 */
export function helpText(handle = '@veriqo'): string {
  const bySite = new Map<CommandSite, string[]>()
  for (const c of COMMANDS) {
    for (const site of c.sites) {
      const lines = bySite.get(site) ?? []
      const aliases = c.aliases.filter((a) => a !== c.name)
      const alias = aliases.length > 0 ? ` (별칭: ${aliases.join(', ')})` : ''
      // **아직 없는 것은 없다고 쓴다.** 목록에 있는데 아무 일도 안 하면
      // 사용자는 도구가 고장 났다고 생각한다.
      const pending = c.needs === undefined ? '' : ` — **아직 없다** (${c.needs})`
      lines.push(`- \`${handle} ${c.name}\` — ${c.summary}${alias}${pending}`)
      bySite.set(site, lines)
    }
  }

  const order: CommandSite[] = [
    'pr_comment',
    'pr_description',
    'review_thread_reply',
    'veriqo_comment_reply',
  ]
  const out: string[] = [`## ${handle} 명령`, '']
  for (const site of order) {
    const lines = bySite.get(site)
    if (lines === undefined || lines.length === 0) continue
    out.push(`### ${SITE_LABEL[site]}`, ...lines, '')
  }
  out.push(
    '위치가 틀리면 실행하지 않고 안내를 돌려준다 — 같은 명령이라도 자리에 따라',
    '의미가 달라지기 때문이다.',
  )
  return out.join('\n')
}
