# 외부 레퍼런스

## CodeRabbit 설정 스키마

정본은 **[`packages/config/schema/coderabbit-schema.v2.json`](../../packages/config/schema/coderabbit-schema.v2.json)** 에 있다. 코드가 런타임에 읽는 파일이므로 사본을 두지 않는다.

- 출처: `https://www.coderabbit.ai/integrations/schema.v2.json` (`cr config validate`가 쓰는 URL)
- draft 2020-12 · 329 경로 / 300 property · `additionalProperties: false`
- 갱신: `pnpm --filter @veriqo/config gen:schema` → 원본 재다운로드 + 타입 재생성
- ADR-0006이 이 파일을 **정본으로 직접 소비**하기로 결정했다. 값을 손으로 전사하지 않는다.
