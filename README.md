# Veriqo

> **A self-hosted AI code review engine with a web dashboard.** Runs on your own machine with your own Claude Code credentials — your code never leaves it.
> Reviews pull requests across a whole GitHub organization from a daemon: multi-stage review (fan-out → verify), inline comments, CI-style checks, security deep scan, and follow-up fix actions.
> Drop-in compatible with CodeRabbit's configuration schema. TypeScript monorepo, ~2,900 tests, 21 architecture decision records.

로컬에서 실행되는 개인용 AI 코드리뷰 엔진 + 웹 대시보드.
추론은 내 Claude Code 자격증명으로, 코드는 내 머신을 떠나지 않는다.

**기능 목표**: CodeRabbit 동일 동작. 설정은 CodeRabbit 공식 JSON Schema를 정본으로 소비한다.

## 문서

| 문서 | 내용 |
|---|---|
| [docs/plan.md](docs/plan.md) | **실행 계획 — 18 Phase, 의존성 순서, 완료 판정** |
| [docs/roadmap.md](docs/roadmap.md) | 범위 — M0~M7, 리스크 |
| [docs/adr/README.md](docs/adr/README.md) | 아키텍처 결정 21건 |
| [docs/research/](docs/research/) | 경쟁사 조사 · 패리티 대조표 · 전수 정독 발견 |
| [docs/reference/coderabbit-schema.v2.json](docs/reference/coderabbit-schema.v2.json) | 설정 정본 (329 경로) |

## 개발

```sh
pnpm install
pnpm check      # lint + build + test
pnpm test:watch
```

빌드는 TypeScript project references(`tsc -b`)로 증분 빌드한다.

## 현재 상태

팀 PR에 매일 붙여 쓰는 단계예요. 실행 계획(`docs/plan.md`) 기준:

- **P0–P10 완료** — 설정, 리뷰 엔진(6차원 팬아웃 + 검증), 정적분석, GitHub 게시, Walkthrough
- **P11–P17 진행·부분 완료** — 데몬·대시보드, 명령어, 게이팅, 자동 수정, 학습, Change Stack, Issues·Security
- 15 패키지, 테스트 약 2,900개, ADR 21건
