---
description: Veriqo 가 찾은 지적을 고친다 (쓰기 세션)
argument-hint: "<PR 번호>"
allowed-tools: Bash(veriqo:*), Bash(npx veriqo:*)
---

Veriqo 의 Autofix 를 돌린다.

PR: `$ARGUMENTS`

## 실행

`veriqo pr $ARGUMENTS autofix` 를 돌린다.

## 알아야 할 것

이것은 **코드를 고치는 쓰기 세션**이다. Veriqo 가 네 관문을 걸어 둔다 —
명시적 트리거 · 신뢰 목록 · 액션 활성 · 커밋 상한. 거부되면 그 이유를 그대로
사용자에게 전하고 **우회하려 하지 마라.**

워킹 트리가 더러우면 거부된다. 그때는 사용자에게 정리를 요청하라 —
`git stash` 를 네가 실행하지 마라. 사용자의 작업이다.
