/**
 * ISO 언어 코드 → 리뷰어에게 줄 지시문.
 *
 * `language` 는 설정에 있고 `configHash` 에도 들어가는데 **프롬프트에는 넣지
 * 않고 있었다** — 그래서 출력 언어가 호출마다 흔들렸다(P6 실측: 한국어 케이스에
 * 영어 답이 왔다). 설정을 읽어만 두고 쓰지 않으면 설정이 거짓말이 된다.
 */
export function languageInstruction(language: string | undefined): string | undefined {
  if (language === undefined || language === '') return undefined
  const name = LANGUAGE_NAMES[language] ?? LANGUAGE_NAMES[language.split('-')[0] ?? ''] ?? language
  return `- 모든 출력(summary·failureScenario·agentPrompt·shortSummary)을 **${name}** 로 써라. 코드 식별자는 원문 그대로 둔다.`
}

/** 자주 쓰는 것만 이름을 준다. 나머지는 코드를 그대로 넘긴다 */
const LANGUAGE_NAMES: Record<string, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  pt: 'Português',
  it: 'Italiano',
  ru: 'Русский',
}
