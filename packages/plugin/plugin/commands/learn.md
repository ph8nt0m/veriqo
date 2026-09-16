---
description: 리포 규약을 Veriqo learnings 에 넣는다
argument-hint: "<규약 문장 또는 파일 경로>"
allowed-tools: Bash(veriqo:*), Bash(npx veriqo:*)
---

리포 규약을 Veriqo 에 기록한다. 다음 리뷰부터 적용된다.

입력: `$ARGUMENTS`

## 실행

- 입력이 **파일 경로**면 `veriqo pr <번호> "add a learning using <경로>"` 를 쓴다.
- 입력이 **문장**이면 PR 코멘트로 그대로 쓰라고 안내한다 — Veriqo 는 대화에서
  규약을 뽑아낸다. CLI 로 한 줄짜리 learning 을 직접 넣는 경로는 없다.

## 알아야 할 것

**모든 문장이 규약은 아니다.** "이 함수 왜 이래?" 는 질문이고 "우리는 에러를
삼키지 않는다" 는 규약이다. 질문을 learning 으로 만들면 지식 베이스가 쓰레기로
찬다 — 애매하면 사용자에게 물어라.

`veriqo learnings` 로 현재 목록을, `veriqo learnings --export` 로
`.veriqo/learned.md` 를 만들 수 있다.
