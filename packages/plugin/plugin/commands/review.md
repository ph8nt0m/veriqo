---
description: 현재 변경을 Veriqo 로 리뷰한다
argument-hint: "[--base <ref>] [--pr <번호>]"
allowed-tools: Bash(veriqo:*), Bash(npx veriqo:*)
---

Veriqo 로 이 리포의 변경을 리뷰한다.

인자: `$ARGUMENTS`

## 실행

1. `veriqo` 가 PATH 에 있는지 본다. 없으면 **설치를 시도하지 말고** 사용자에게
   알린다 — 리뷰 도구를 사용자 동의 없이 설치하지 않는다.
2. 인자에 `--pr <번호>` 가 있으면 `veriqo pr <번호>` 를, 없으면
   `veriqo review` 를 돌린다. 나머지 인자는 그대로 넘긴다.
3. 출력을 그대로 보여준다. **요약해서 지적을 빼지 마라** — 무엇이 걸렸는지는
   사용자가 판단할 일이다.

## 결과를 읽을 때

- 리뷰가 `skipped` · `error` · `rate_limited` · `cancelled` 로 끝났으면
  **결함이 없는 것이 아니다.** 그 사실을 먼저 말하라.
- `보류` 로 표시된 지적은 버려진 것이 아니라 게시 임계 아래인 것이다.
  사용자가 물으면 `--all` 로 볼 수 있다고 안내하라.
