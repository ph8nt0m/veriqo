# 문서 전수 정독 발견 사항 (누적)

## change-stack/index.md + findings.md

### 정정 A — "레이어 선정 로직은 비공개" 주장이 틀렸다
문서화되어 있다. 레이어 = 개발자가 알아볼 step. 규칙:
- 파일/폴더로 쪼개지 않는다. 모델이 변경을 읽고 그룹화한다
- 계약 + 구현 + 테스트는 **한 레이어**에 (셋으로 쪼개지 않는다)
- 번호는 "누군가 이 변경을 설명할 순서" ≈ 만들어진 순서. **커밋 순서도 diff 순서도 아니다**
- 레이어 간 의존은 번호로 추론하지 않고 **별도로 기록**한다
- 파일/디렉터리 경계는 **증거이지 규칙이 아니다** — 레이어가 디렉터리를 넘을 수 있고 한 디렉터리가 여러 레이어로 쪼개질 수 있다
- 모델 생성물이므로 스냅샷 단위로 고정되나 재생성 시 다르게 나올 수 있다. "여전히 유효한 제목·순서는 유지하도록 요청받지만 보장되지 않는다"

### 구조 3계층: 레이어 > 파일 > **range**
range = 소스 라인 스팬. 요약/finding/리뷰 앵커가 **파일이 아니라 range에 붙는다.** 문서 표현: "The range is the level that makes the rest work." 덕분에 (a) 요약을 해당 라인 옆에 배치 (b) 의존성 그래프의 finding에서 코드로 점프 (c) 3번 푸시 후에도 그 finding이 여전히 열려 있는지 판정 가능.

### 정정 B — findings 4축의 **정확한 closed vocabulary** (내 ADR-0007 enum이 전부 틀렸다)
4축은 **독립**이며 하나의 severity 사다리가 아니다. "nitpick이 security finding일 수 있고, critical finding이 이 PR에서 고치기엔 나쁜 트레이드오프일 수 있다."

- **Type (3개만)**: `Nitpick`(선택적 폴리시) / `Potential issue`(주의 필요한 결함 가능성) / `Refactor suggestion`(구조 개선 제안)
- **Severity**: 순위 있는 4개 `critical` > `major` > `minor` > `trivial`, + 순위 밖 2개 `info`(문제가 아닌 가이던스) / `none`(severity 미할당)
- **Category (6개)**: `functional correctness` / `security and privacy` / `data integrity and integration` / `performance and scalability` / `stability and availability` / `maintainability and code quality`
- **Effort**: effort × reward **2×2 매트릭스** — low effort+high reward(quick win) / high+high(heavy lift, 상당한 이득) / low+low(low-value fix) / high+low(poor tradeoff)

내 ADR-0007은 severity를 critical/high/medium/low, category를 리뷰 차원 이름(correctness/security/data-integrity/blast-radius/project-rules/intent-gap/performance/maintainability), effort를 trivial/small/medium/large로 썼다. **전부 교체 필요.** 리뷰 차원과 finding category를 혼동했다.

### Needs your attention — 4 섹션, **triage 순서**(severity 순서 아님)
`Blockers`(안전한 머지를 막는 조건 — 지금 치울 것) / `High priority` / `Pending`(체크·리뷰·provider 상태 대기 — 작업이 아니라 확인 대상) / `Advisory`(선택적. 남겨두고도 ship 가능)

### 우선순위 밴드
p1(최고) ~ p4 + severity 신호(critical/major/minor/trivial). 둘 다 ordinal. **"특정 항목이 어떤 밴드에 어떻게 들어가는지는 랭킹이 노출하지 않는다."** → Overview 내 읽는 순서용, 항목에 대한 약속이 아님

### 정정 C — 필터는 severity 하나뿐
- findings 필터: **severity 한 버킷씩만**. `category`/`type`/`effort`는 **필터 불가, 읽는 라벨일 뿐**
- 추가 토글: resolved 숨김 / outdated 숨김 / **다른 봇 코멘트 숨김** / CodeRabbit findings 전체 접기(diff만 읽기)
- range 요약은 별도로 **코드 복잡도**(low/medium/high) 필터
- 로그인 시 필터가 **PR이 아니라 계정에** 저장 → 다음 리뷰로 따라온다

내 ADR-0020은 "필터: 4축 + 해결 여부"라고 썼다. 틀렸다.

### Merge readiness = 점수 → 밴드 + confidence + drivers
- 밴드 4: `Ready` / `Caution` / `Risky` / `Blocked`
- confidence 3: high / medium / low. **confidence는 변경이 아니라 주장을 수식한다.** low-confidence "Ready"는 "판단할 근거를 충분히 보지 못했다"는 뜻 → 증거의 부재로 취급하고 직접 diff를 읽어야 함
- drivers: 개별 우려. severity critical/major/minor + status 4개 `open` / `addressed`(처리됨) / `superseded`(후속 평가가 대체) / `not relevant`(이 스냅샷에 해당 없음)
- **addressed와 superseded는 요약에서 비슷해 보이지만 의미가 다르다** — 전자는 푸시가 고쳤다는 뜻, 후자는 아무도 조치하지 않았는데 평가가 교체됐다는 뜻

### Mergeability는 **별개 개념**, 5 상태
`Ready` / `Mergeable with warnings` / `Not mergeable` / `Merged` / `Closed`
"PR이 mergeable하지만 not ready일 수 있고, ready하지만 not mergeable일 수 있다. mergeability는 머지가 성공하겠는가, merge readiness는 머지해야 하는가. 어느 쪽도 다른 쪽을 대체하지 않는다."

### 리뷰 런 결과 5가지 — **조용한 화면을 좋은 소식으로 읽지 말 것**
`success` / `skipped` / `error` / `rate limited` / `cancelled`. **success만 findings를 생산한다.** 나머지 4개는 "푸시가 무언가를 해결했다"가 아니라 **"아무것도 말해주지 않았다"**이며, 이전 스냅샷이 여전히 가장 최신의 완전한 그림이다.

### 스냅샷 간 리뷰 진행 추적
finding 단위로 remains / addressed / **skipped** 표시. "재리뷰가 다른 곳에서 지루한 이유"를 해결 — 코멘트 두 목록을 눈으로 diff하지 않고 비교를 읽는다. **skipped가 skipped로 보인다** — 새 런에서 조용히 사라져 고쳐진 것으로 오인되지 않는다. 진행 중인 런도 추적 가능하고, 완료된 런이 현재 스냅샷을 무효화하면 새 것으로 refresh 가능.

### 정정 D — Architecture Impact는 Blast Radius와 **별개 아티팩트**
내 ADR-0021은 Blast Radius만 있었다.
- **Blast Radius**: 변경 주변의 코드·의존성 영향
- **Architecture Impact**: 영향받는 **시스템**, 그 관계, 그리고 **시스템 간 델타**
둘 다 리뷰와 **별도로 생성**되며 스냅샷에 하나 또는 둘 다 없을 수 있다(조직에 미활성 또는 아직 미완료). 빈 그래프 뷰는 보통 영향이 없는 변경이 아니라 이 둘 중 하나다.

### 복구(repair) 액션 3종 — **가장 좁은 요청을 선택하라**
| 증상 | 요청 |
|---|---|
| Blast Radius/Architecture Impact 비었거나 stale | 그래프 refresh |
| 요약만 stale/누락, findings는 정상 | **summary-only update** — 전체 리뷰 없이 요약만 재생성 |
| 런 자체가 skipped/error/cancelled/rate limited | re-review recovery |

- 즉시 실행 아님. **queued** 후 완료 시 갱신
- 실행 중 재요청은 **두 번째를 큐에 넣지 않는다** — "이미 진행 중" 또는 "할 일 없음" 응답
- 실패한 요청은 이전 자료를 유지(공백으로 만들지 않음)
- summary-only는 스냅샷을 유지하므로 링크·채팅 스레드·pending 리뷰 코멘트 앵커가 유효하게 남는다. 전체 재리뷰는 새 스냅샷을 만들어 그 전부의 기반을 움직인다

### 기타
- 모든 리뷰 코멘트에 walkthrough 위로 **"Review Change Stack →"** 버튼. Triage나 공유 링크로도 진입
- Change Stack은 **CodeRabbit의 리뷰 스코프**를 보여준다 — path filter로 제외된 파일은 레이어에도 파일 카운트에도 **나타나지 않는다**
- 기본 활성, 플랜 불필요, 플래그 없음. 단 활성이 모든 아티팩트가 완전하다는 약속은 아님 — 생성 단계가 실패/진행 중일 수 있고 그때는 얇은 결과를 완성품으로 내놓지 않고 그렇다고 말한다
- 지원: GitHub/GitLab/Bitbucket/Azure DevOps. 셀프호스트 GitHub/GitLab/Azure는 클라우드 대응물로 계산. **일부 Azure DevOps 조직은 제외**
- 인터페이스가 스스로를 **preview**로 표기. 모두에게 켜져 있고 계속 변한다
- **Azure DevOps 아티팩트는 read-only** — 읽기만, 라이브 액션 없음
- 내부 2개 기능은 자체 게이트: **chat**은 플랜, **coding agent task**는 플랜 + 리포 쓰기 권한 + provider 연결
- Change Stack 사용은 **자발적** — provider 자체 리뷰 UI를 선호하는 동료는 버튼을 무시하면 됨

## change-stack/snapshots.md

- 식별자 2쌍: (provider 리포, PR locator) = **변경**, (review-run id, head commit) = **스냅샷**
- **스냅샷 셀렉터는 최대 25개만 나열.** 커밋으로 해석할 때도 최대 25개만 검사 → 더 이전 것은 존재하는데도 해석 범위 밖으로 떨어진다
- pinned/live 경계에 걸친 6개 capability (표로 정리됨). 읽기는 pinned, 쓰기는 live
- **draft ready 전환은 스냅샷을 완전히 무시**하고 항상 live에 작용
- 스냅샷과 무관한 것들: theme/syntax theme/code font/diff 표현, 커맨드 팔레트, 반응형 내비, **autofix 모드**, PR 이벤트 구독, 로그인 리뷰어의 레이아웃·필터·인터랙션 선호
- **Azure DevOps는 live freshness 비교를 받지 못한다** → head가 움직였다고 알려줄 수 없다
- 스냅샷 파라미터 없는 공유 링크는 **latest를 따라간다**
- **스택 생성 경로 3가지 (신뢰 신호)**: `Generated`(정상) / `Generated and repaired`(생성된 스택이 사용 전 복구 필요) / **`Synthetic`**(누락된 생성 결과를 대체 — 내용을 finding 없음이 아니라 **불완전**으로 취급하고 re-review recovery로 재생성)
- 오래된 스냅샷에서의 액션 2가지: 머지는 **거부**(추측하지 않음), provider 리뷰 쓰기는 거부되거나 다른 위치에 앵커될 수 있음 → 최신으로 전환 후 재작성

## change-stack/navigation.md

### Primary view 4개 (좌측 레일 최상단, Layer 1 위 구분선)
`Overview` / `Layer` / `Blast Radius` / `Architecture Impact`. 전환해도 스냅샷은 바뀌지 않음.

### 좌측 레일 2 모드
`Layers`(기본 — 순서가 요점. provider의 알파벳순이 아니라 변경이 받을 만한 읽기 순서) / `Files`(경로를 알 때)

### 레이어 내부 탭
`Files` / `Diagrams`. 리뷰 컨텍스트 탭은 `Summaries`(레이어 range 요약) / `Comments`.
우측 패널은 리뷰 컨텍스트 **또는** chat — 한 번에 하나.

### 정정 E — 다이어그램은 변경 성격에 맞춰 종류를 고른다 (레이어당 Mermaid)
| 변경 성격 | 다이어그램 |
|---|---|
| 스키마·타입 변경 | class diagram |
| API·요청/응답 흐름 | sequence diagram |
| 검증·데이터 이동 | flowchart |
| 라이프사이클 전이 | state diagram |
| 영속화 변경 | **entity-relationship diagram** |

그릴 만한 게 없는 레이어(테스트·설정·문서·미용 편집)는 **다이어그램을 만들지 않고 탭을 비운다** — 시시한 것을 보여주지 않는다. 내 설계는 `sequence`만 있었다.

### 키보드 단축키 전수
`J`/`K` 다음/이전 레이어 · `L`/`H` 다음/이전 파일 · `Shift+J`/`Shift+K` 리뷰 컨텍스트 패널 다음/이전 항목 · `C` 현재 항목에 코멘트 · `F` Files 탭 · `D` Diagrams 탭(있을 때) · `U` unified/split 전환 · `[` 좌측 레일 접기 · `]` 우측 패널 토글 · `Z` **focus mode**(양 레일 + 리뷰 컨텍스트 숨기고 코드만) · `O` provider에서 PR 열기 · `/` 검색 · `Cmd/Ctrl+K` 또는 `?` 커맨드 팔레트 · `Esc` 활성 코멘트 또는 선택된 diff range 해제
- `Shift+J`/`Shift+K`/`C`는 **리뷰 컨텍스트 패널이 보여주는 탭을 따른다** — Summaries면 range 요약을 순회하고 거기에 코멘트, Comments면 코멘트 스레드(CodeRabbit findings + 사람 코멘트 모두)를 순회하고 거기에 답글. 탭을 바꾸면 이 3키의 대상이 바뀐다
- **primary view 전환에는 단축키도 팔레트 항목도 없다** — 좌측 레일의 역할
- diff 내부: `↑`/`↓`, `PageUp`/`PageDown`, `Space`/`Shift+Space`, `Home`/`End` 스크롤. 코멘트 컴포저: `Cmd/Ctrl+Enter` 제출, `Esc` 취소
- 커맨드 팔레트가 **단축키 레퍼런스 역할도 겸한다** — 나열하는 모든 명령에 실행 키를 표시

### 검색 — 브라우저 측, 5 소스
`file` 경로 / `diff` 텍스트 / 인덱싱된 소스 `content` / 생성된 `summaries` / 리뷰 `comments`. 각각 개별 필터 가능.
- 인덱스가 아티팩트 로드와 함께 **점진적으로** 만들어짐 → 로딩 중에는 결과가 불완전할 수 있음. 큰 변경에서 결과가 얇으면 페이지가 안정된 후 재검색
- **상한: 빈 검색은 최대 60개 인덱스 레코드, 쿼리는 최대 200개 랭킹 결과**

### 읽은 것 추적
- 파일 viewed 표시 + 스냅샷별 진행률. **진행률은 표시 중 스냅샷에 기록**된다
- **GitHub에서는 GitHub 자체 Viewed 체크박스도 함께 체크** → 다른 리뷰어에게 보이고 GitHub UI로 돌아가도 유지. GitLab/Bitbucket은 CodeRabbit만 저장(provider에 대응 상태 없음)

### 링크
- 주소 지정 단위: 변경 / primary view / 레이어 / 파일 / **range**
- **bare URL은 첫 레이어를 열고, 명시적 overview URL만 Overview를 연다**
- **공개 링크**: 공개 리포 아티팩트는 인증 세션 없이 열람 가능. 익명 접근은 **공개 GitHub·GitLab만**. Bitbucket은 인증 필요, Azure는 read-only. **서명된 공개 locator는 24시간 후 만료**

### 활동 타임라인
- 기본 켜짐 5 카테고리: `CodeRabbit` 리뷰 활동 / `commits` / 제출된 `reviews` / `comments` / `pull request status` 변경
- 기본 꺼짐 3: `bots` / `housekeeping`(관리 변경) / `misc`
- **요청당 30 이벤트, 최대 100까지 페이징**
- **GitHub만 네이티브 provider 이벤트 히스토리를 제공.** GitLab/Azure/Bitbucket은 합성된 리뷰 체크포인트만 — "CodeRabbit이 무엇을 언제 했는지"이며 PR에서 일어난 모든 것이 아니다

## change-stack/reading-diffs.md

**두 결정은 독립**이며 각자 기본값이 따로 있다: 조직 방식(semantic/line)과 레이아웃(split/unified).
- **Semantic이 기본** — 라인 번호가 아니라 함수·클래스·엔티티 중심으로 그룹. 사용 가능한 semantic 결과가 없는 파일은 semantic 모드에서도 **line diff로 폴백**(모드 전환 불필요, 숨기지 않음)
- **Split이 기본**
- **컨텍스트 확장: 1회당 20라인.** 추가/삭제 파일은 사용 가능 콘텐츠가 **200,000자 초과 시 확장 불가**(diff hunk는 여전히 제공). 수정 파일은 이 문자 제한 없음 — old/current 양쪽이 로드되면 가능
- semantic 모드 확장 설정: `Compact`(변경 엔티티 + 축소된 주변) / `Context`(**기본**, 변경 엔티티 + 주변). semantic 확장은 old/current 양쪽이 로드되고 최소 한쪽이 비어있지 않을 때만 — 신규 추가 파일은 semantic 확장 없음
- **공백만 변경 필터**
- **Blame** — best effort. provider 타임아웃/콘텐츠 없음/불완전한 텍스트 매칭 시 결과 없음. **빈 답은 히스토리가 없다는 뜻이 아니라 조회가 해석되지 않았다는 뜻**
- **Code Peek** — 정의·참조 조회. bounded provider search + 휴리스틱 매칭이라 유효한 정의/참조를 누락할 수 있다. **"language server가 아니라 리포 왕복을 절약하는 빠른 조회로 취급."** 완전성이 중요한 경우(모든 호출자 감사) 에디터에서 검증
- **rich diff — 산문/렌더 문서**: Inspection(렌더 표현 / 소스) · Rendered output(렌더만 / rich-content diff만 / 둘 다) · Prose panes(이전 / 현재 / 둘 다)
- **rich diff — 이미지**: Comparison(나란히 / **onion-skin 오버레이** / **swipe 슬라이더**) · Fit(실제 크기 / 영역에 맞춤 / 너비에 맞춤). 나란히는 무관한 두 이미지용, onion skin과 swipe는 같은 에셋 두 버전의 미세 픽셀 이동을 찾는 용도
- **저복잡도 요약 접기**: range를 low/medium/high 복잡도로 점수화. 임계값 `None` / `Low`(**기본**) / `Low and medium`. 임계값은 전역이며 개별 range는 오버라이드 가능
- **외관**: 페이지 테마 dark/light/**system(기본)**. 다크 syntax 테마 **14개**, 라이트 **11개**를 독립 선택 — 적용되는 것은 페이지 테마를 따라감. 모노스페이스 폰트 **8개**. 설정 3그룹: theme(페이지 테마+코드 폰트) / view(diff+레이아웃) / filters(finding+diff 필터)
- **레일 드래그 범위: 우측 패널 300~560px, 좌측 레일 220~420px**
- 로그인 시 레이아웃·외관·필터·인터랙션 선호 유지
- **초대형 GitHub 변경**: compare API를 무력화할 정도로 크면 raw diff로 복구하되 파일 수·패치 크기·라인 길이·fetch 시간에 하드 바운드. 초과 시 **조용히 잘라내지 않고 diff를 거부**

## change-stack/reviewing.md

### 리뷰 코멘트는 **내 provider 신원으로** 작성된다
"CodeRabbit 코멘트가 아니고, 제출은 CodeRabbit 액션이 아니다." 내가 작성·귀속되며 provider 자체 리뷰 UI에서 쓴 것과 구별되지 않는다.
**코멘트는 하나씩 게시되지 않는다** — 각각 **pending review**에 누적되고, 리뷰 전체를 제출할 때까지 아무것도 provider에 도달하지 않는다.

### 컴포저 진입 4경로 (모두 같은 코멘트 박스)
거터의 라인 번호 클릭 → 드래그로 range 확장 / 다른 라인 번호 **Shift-클릭**으로 확장 / 선택된 라인에 나타나는 **`+`** / **`c` 키**(레이어 컨텍스트 패널이 포커스한 것 — range 요약 또는 마지막에 `Shift+J/K`로 이동한 코멘트 스레드)
파일 전체 코멘트는 파일 헤더의 **Add file comment**. **Bitbucket은 예외 — 라인 앵커 없는 코멘트를 받지 않아 모든 코멘트에 라인이 필요**

### 스레드 답글·resolve/reopen
GitHub·GitLab·Bitbucket에서 가능. CodeRabbit 자신의 findings와 동료 코멘트 모두. Azure는 read-only라 미제공.

### 이미지 첨부
컴포저의 이미지 버튼. **클립보드 붙여넣기 미지원** — 파일 피커만. PNG/JPEG/GIF/WebP, **각 5MB 이하**. **사용자당 시간당 30개 상한** — 초과 시 "Too many image uploads" + 대기 시간과 함께 거부되고 거부된 이미지는 저장되지 않음

### 제출 3종
`Approve` / `Comment`(승인·변경요청 없이 코멘트만) / `Request changes`

### 정정 F — draft 보관 위치가 provider별로 다르고 **GitLab/Bitbucket은 24시간 후 만료**
| provider | draft 위치 |
|---|---|
| GitHub | **네이티브** — 실제 GitHub pending review |
| GitLab | CodeRabbit 보관. 제출까지 provider에서 안 보임 |
| Bitbucket | CodeRabbit 보관. 제출까지 provider에서 안 보임 |

CodeRabbit 보관 draft는 **미제출 시 24시간 후 만료.** "밤새 둔 GitLab draft는 아침에 사라지고, provider에서 보이지도 않았으므로 존재했다는 기록이 아무데도 없다. 하루를 마치기 전에 제출하라."

### 새 스냅샷이 도착했을 때 pending review
작성한 것은 **버려지지 않는다.** 단 draft 위치에 따라 다음에 할 수 있는 것이 다르다.
- **GitHub**: draft가 GitHub 자신의 pending review이므로 새 스냅샷이 건드릴 수 없다 → 오래된 스냅샷에서 계속 코멘트 가능. 읽던 커밋에 앵커되고, 이후 커밋이 그 라인을 바꾸면 GitHub가 outdated로 표시. Change Stack이 이 사실을 미리 알려준다
- **GitLab/Bitbucket**: CodeRabbit이 커밋이 아니라 MR/PR에 대해 draft를 보관하므로 새 스냅샷에도 온전히 생존. 단 **stale 페이지에서는 추가도 제출도 불가** — 최신 스냅샷으로 이동 후. 제출 시 코멘트 위치가 현재 diff에 대해 **재구성**되어 움직인 라인은 잘못된 곳에 떨어지지 않고 **재앵커**된다

### 제안(suggestion) 적용 조건
- 코멘트 안의 펜스된 `suggestion` 블록 + diff의 **new 쪽** 실제 라인에 앵커 + 유효한 start-to-end range
- 삭제된 라인이나 라인 없는 곳에 붙은 제안은 적용 불가. **한 코멘트에 여러 suggestion 블록이 있으면 각각 개별 제공**
- **GitHub·GitLab만** + provider 쓰기 권한. **Bitbucket 제안은 거부.** 두 지원 provider는 서로 다른 메커니즘이므로 한쪽이 깨끗하게 적용된다고 다른 쪽도 보장되지 않음
- **최신 스냅샷이어야 커밋 가능.** 페이지 로드와 클릭 사이에 누군가 푸시하면 움직인 라인에 적용하지 않고 **conflict로 거부**

### 머지 — **GitHub 전용**
GitLab/Azure/Bitbucket에는 직접 머지도 머지 큐 컨트롤도 없음. 필요 조건: provider 쓰기 권한 + 최신 아티팩트 + mergeable한 live PR.
컨트롤은 4가지로 해석: `merge` / `enqueue`(필수 머지 큐로) / 이미 `queued`라 할 일 없음 / `unavailable`

**Unavailable 8가지 이유** (컨트롤이 있는데 작동하지 않을 때 볼 표):
`Artifact stale`(표시 아티팩트가 live head의 커밋을 누락) / `Blocked`(충돌·draft·필수 리뷰·실패 체크) / `No push access` / `No merge method allowed`(리포 설정이 직접 머지 전략을 허용 안 함) / `Merge methods unknown` / `Merge queue unknown` / `No pull request`(PR 상태를 읽을 수 없음 — 보통 축소·read-only 경로) / `Not open`

**핵심 구분**: Unavailable 이유는 **시도 전에** 막고, **Rejection 이유는 시도 후에** 돌아온다. "액션이 제공됐고, 취했고, provider나 안전 가드가 거절했다. 두 집합은 다르고 혼동하면 시간을 낭비한다. rejection은 보통 액션이 준비된 순간과 실행된 순간 사이에 세상이 움직였다는 뜻."

**Rejection 7가지**: `Head moved` / `Base moved` / `Not mergeable` / `Not queueable` / `Queue required` / `Already merged` / `Already queued`
시도 결과 3가지: `merged` / `queued` / `rejected`

**머지 방식 3**: merge commit / squash / rebase (리포가 허용하는 범위)
**머지 큐 상태 5**: `queued` / `awaiting checks` / `mergeable` / `unmergeable` / `locked`. **unmergeable만 사람이 필요** — 현 상태로 머지 불가하며 스스로 진행하지 않음

### draft ready 전환
live PR 직접 타깃. 쓰기 권한 필요. GitHub·GitLab·Bitbucket. **GitLab에서는 GitLab 자신의 방식대로 — MR 제목에서 `Draft:` 접두어 제거**

### Coding Agent 태스크 시작
플랜 + 리포 쓰기 권한 + **현재 스냅샷 상태** + provider 연결이 모두 허용할 때만 제공. **오래된 스냅샷의 finding은 제공하지 않음**

### 커맨드 코멘트 2개 + 멱등성 경고
`Fix CI` / `Resolve conflicts`.
**"커맨드 코멘트 게시는 멱등적이지 않다. 같은 요청을 반복하면 또 다른 provider 코멘트를 만들 수 있어, 무응답처럼 보여 두 번 클릭하면 첫 번째를 재시도하는 게 아니라 PR에 코멘트가 두 개 남는다."**

## change-stack/chat.md
- 필요 조건: **Team 플랜 이상 + PR 쓰기 권한.** 읽기 전용으론 불가(Azure에서 chat이 없는 이유)
- **스레드는 시작한 review run + commit에 고정.** 이후 스냅샷을 따라가지 않는다. "월요일 스냅샷에서 연 스레드는 3커밋 뒤에도 월요일에 대해 답한다 — 답이 틀린 게 아니라 변경의 과거 상태에 대한 것이다." 새 스냅샷 답을 원하면 **새 스레드**
- 우측 패널에서 `Chats` 목록 → 이어가기 또는 새로 시작. 대화 안에서 **Continue**로 목록 복귀
- **생성 중 trace 3종**: `Inspecting repository content` / `Searching connected resources` / `Searching the web`. 각 단계는 active·complete·error → 어느 단계가 실패했는지 보임. **"리포 검사에 기반한 답과 웹 검색으로 조립한 답은 서로 다른 신뢰를 받을 자격이 있고, trace가 그것을 구분하는 방법"**
- **음성 입력** — 컴포저 마이크 버튼. 녹음 → 전사 → 전송 전 편집 가능. 답글·새 스레드 모두
- 메시지 상태 4: generating / complete / **stopped** / error. 생성 중단 가능(complete가 아니라 stopped로 표시)
- **스레드당 활성 생성 1개.** 질문을 쌓아두고 나중에 읽을 수 없다
- **stale 생성**: 10분 초과 시 정리되나 **타이머가 아니다** — 스레드를 다시 열거나 다음 메시지 제출 시 정리가 실행된다. 기다리는 것만으로는 안 됨. 막힌 생성이 failed로 표시되고 스레드가 풀린다
- 스레드 아카이브·이름변경·정리 기능 **없음**
- **Bitbucket에서는 chat 답이 리포 콘텐츠 검사를 못 한다**(provider client로 디스패치하지 않음). 다른 trace 종류는 영향 없음

## change-stack/notifications.md
- Slack/Discord 목적지로 토론 시작·**갱신**(일회성 게시가 아니라 살아있는 스레드)
- **GitHub 외 네이티브 provider 토론 스레드는 Change Stack 토론 capability로 노출되지 않는다**
- 이벤트 구독은 **전부 아니면 없음** — 이벤트별 선택 불가
- **부분 적용 실패 가능**: 목적지는 갱신됐는데 CodeRabbit 기록은 아니거나 반대. 실패를 보고하되 스레드와 구독 컨트롤이 잠시 불일치할 수 있음 → 재적용
- **배달 이벤트 13개, 4그룹**: Lifecycle(opened/reopened/ready for review/merged/closed) · Change(새 커밋 또는 상태 갱신, PR 메타데이터·라벨 편집) · Conversation(PR 코멘트, 인라인 리뷰 코멘트, resolved 리뷰 스레드) · CodeRabbit·CI(CodeRabbit 코멘트 갱신, CI 실패)
- **Slack 스레드 액션 8개 (완전 집합)**: Ask CodeRabbit / Apply fixes as a commit / Apply fixes as a stacked PR / Fix CI / Fix unresolved comments / **Mark comment handled** / Subscribe to all events / Unsubscribe. **Discord는 토론만 받고 이 액션 집합은 없다**
- autofix 착지 모드 2: `Autofix commit`(PR 브랜치 커밋 — 즉시 작성자 브랜치와 모두가 이미 보는 diff에 나타남) / `Autofix stacked pull request`(독립 리뷰 가능, 머지 전까지 원본 브랜치 무손상)
- **close 체크리스트 5조건** — 각각 pass/fail/**unknown**. "fail은 닫기 전에 볼 이유, unknown은 조건을 판정할 수 없었다는 뜻이며 pass와 같지 않다": Failing checks / Merge state / Requested changes / Stale branch(PR 브랜치가 base보다 뒤처짐) / Unresolved CodeRabbit comments
- **Slack unsubscribe 링크는 30일 후 만료**

## change-stack/provider-support.md — 전체 capability 매트릭스
셀프호스트 별칭은 클라우드 대응물로 정규화. 예외는 per-provider 노트에.

**읽기·접근**: 아티팩트 열기(Azure ⚠️read-only) / 공개 공유 링크 익명 열람(GitHub·GitLab 공개 리포만, Bitbucket ❌인증필요, Azure ❌) / live head 대비 freshness(Azure ❌static) / viewed 마커 provider 동기화(GitHub ✅네이티브, GitLab·Bitbucket ⚠️CodeRabbit만, Azure ❌) / 타임라인(GitHub ✅네이티브 이벤트, 나머지 ⚠️합성)

**리뷰 액션**: 인라인 코멘트(Azure ❌) / **라인 앵커 없는 파일 레벨 코멘트(Bitbucket ❌, Azure ❌)** / draft(GitHub ✅네이티브, GitLab·Bitbucket ⚠️CodeRabbit 보관, Azure ❌) / 리뷰 제출(Azure ❌) / 스레드 답글·resolve·reopen(Azure ❌) / **committable suggestion 적용(GitHub ✅, GitLab ⚠️다른 메커니즘, Bitbucket ❌, Azure ❌)** / **직접 머지·머지 큐(GitHub만 ✅)** / ready for review(GitLab ⚠️`Draft:` 접두어 제거, Azure ❌)

**chat**: Azure ❌(read-only). **리포 검사(Bitbucket ❌, Azure ❌)**

**GitHub 초대형 PR 하드 바운드 (수치)**: compare API → **300 파일**에서 raw diff로 전환. raw diff 거부 기준 — **10,000 파일 / 20 MiB 보존 패치 / 단일 라인 1 MiB / fetch 10초 초과**. 초과 시 그 경로로는 diff 자료 복구 불가
**셀프호스트 GitHub 갭**: 구버전 인스턴스는 리뷰 스레드 resolved 여부를 보고하지 않을 수 있다. 코멘트 자체는 표시되므로 히스토리는 완전하되 **resolved 마커가 누락**될 수 있음
**비-GitHub 호스트의 생성 링크 버그**: 축소된 읽기 경로로 폴백하면 Change Stack이 만드는 provider 외부 링크가 비-GitHub 호스트에서도 **GitHub 형태 URL을 유지**할 수 있다

## security/index.md

### 정정 G — **SARIF는 CodeRabbit에 존재한다** (내가 "제공하지 않는다"고 단정한 것이 오류)
AI Deep Scan 내보내기 포맷: **CSV, JSON, SARIF, PDF.** CSV/JSON/SARIF는 선택된 리포 스코프의 전체 findings, **PDF는 현재 필터를 반영**. → ADR-0007에서 SARIF를 "소비처 없음 + CodeRabbit도 없음"으로 삭제한 근거 절반이 틀렸다.

### 정정 H — PR Findings와 Agent Findings는 **별개 결과 집합**
- **PR Findings** (`Security > Pull Requests > PR Findings`): PR 리뷰 코멘트에서 제기된 보안 이슈
- **Agent Findings** (`Security > Agent Findings`): AI Deep Scan의 취약점·시크릿 findings
문서가 두 번 반복해 강조한다. 내 ADR-0021은 둘을 뭉갰다.

### Reachability 3티어 + Exploitability 4티어 (정확한 값)
- Reachability: `external`(외부 진입점에서 도달) / `internal`(내부 진입점에서만) / `unreachable`(도달 경로 미확인). + `unknown`
- Exploitability: `trivial`(최소 노력) / `moderate`(일부 노력·전제조건) / `difficult`(상당한 노력·전제조건) / `theoretical`(가용 증거 기준 이론적)
- **대시(–)는 live provider 리뷰 코멘트에서 유효 티어를 얻지 못했다는 뜻** — 구 findings 또는 enriched 코멘트 본문이 없는 provider 응답

### 정정 I — **severity 조정 알고리즘이 문서화되어 있다**
내 ADR-0021에는 없었다. 표 그대로:
| 신호 | severity 효과 |
|---|---|
| External reachability | 변화 없음 |
| Internal reachability | **보통 1단계 하향**. 리포 토폴로지가 해당 서비스를 internal-only로 **높은 확신**으로 식별하면 **low로 상한** |
| Unreachable | **low로 상한** |
| Unknown reachability | 변화 없음 |
| Trivial 또는 Moderate exploitability | 변화 없음 |
| Difficult exploitability | **1단계 하향** |
| Theoretical exploitability | **low로 상한** |
| Unknown exploitability | 변화 없음 |

**External reachability 성립 조건 (엄격)**: 명명된 public API 또는 프레임워크 진입점에서 **시작**하고 sink에서 **끝나며** 소스에서 **확인된 완전한 호출자 체인**만. 불완전·모호·과거·휴리스틱·무결성 저하된 관계 증거는 **planning lead로 남고 reachability를 성립시키지 못한다.**
신규 findings는 보통 **External 또는 Internal reachability가 검증될 때만** 보고. Unknown은 "경로를 판정할 수 없었다"이며 악용 가능하다는 뜻이 아니다.

### AI Deep Scan 3단계 파이프라인 (문서화됨)
1. **Map** — 리포 인벤토리, 관련 코드를 **subsystem**으로 그룹화, 보안 관련 **진입점·신뢰 경계·통제·sink·설정** 매핑
2. **Investigate** — 고위험 지점에서 호출자·보조 파일로 리포 관계 추적, 신뢰할 수 없는 입력을 보안 민감 연산까지 추적, 의심되는 IaC 오설정 검증
3. **Verify** — 인용된 코드·설정을 **다시 열고** 증거 확인, **중복·완화됨·추측성·테스트 전용·데드코드·도달불가·기타 근거 없는 후보를 기각**

- **룰 기반 결과는 최종 finding이 아니라 후보 신호.** 리포 증거로 확인되기 전에는 보고되지 않는다
- 리포 관계는 **advisory lead**일 뿐 — 보고 전에 인용된 소스를 다시 열고 확인한다. 관계 증거가 없거나 쓸 수 없으면 소스 주도 분석으로 계속
- 이 리포 전역 추론이 authorization bypass, IDOR 등 **룰 매칭만으로는 놓치는 비즈니스 로직 결함**을 찾는다

### AI Deep Scan 탐지 범위 5군
- **인증·접근 통제** — authorization bypass, IDOR, broken authentication, CSRF
- **안전하지 않은 입력·데이터 처리** — injection, XSS, SSRF, open redirect, insecure deserialization, path traversal
- **민감 데이터·설정** — 민감 데이터 노출, 정보 유출, CORS, 약한 암호, DoS, 보안 오설정
- **AI·LLM 애플리케이션** — **prompt injection, improper output handling, excessive agency** 등 LLM 보안 리스크
- **IaC** — Terraform, OpenTofu, Kubernetes, Helm, Dockerfile, Containerfile, **Bicep**, CloudFormation, ARM 템플릿, Compose

IaC 체크는 추가 설정 없이 자동 실행. **AI Deep Scan은 의존성/SCA를 하지 않고 SBOM을 생성하지 않는다.**

### 스캔 상태 5 + Partial의 의미
`Pending` / `Running` / `Completed` / **`Partial`** / `Failed`
- **"Completed는 실행 상태를 기술한다"** — 완료된 스캔도 리포 순회나 커버리지 분석이 **파일 상한**에 도달하면 부분 커버리지를 보일 수 있다
- `Partial` = 스캔은 완료됐으나 결과가 분석된 스코프만 커버. findings 페이지가 커버리지가 제한된 이유를 설명
- Activity Log: 타입·상태·리포·소요시간·트리거한 사람·시각·**scan ID**(복사 가능). 구 스캔 조회 시 **View latest findings**로 복귀
- **같은 리포에 활성 스캔이 있으면 다른 스캔을 시작하지 않는다**

### 설정 제약 (수치)
| 항목 | 제약 |
|---|---|
| Path Exclude Filters | 리포당 **최대 100 항목**, 경로당 **최대 512자** |
| 거부되는 값 | 절대 경로, `..` 부모 순회, 제어 문자 |
| 정규화 | 백슬래시 → `/`, 선행 `./` 제거, 중복 무시 |
| Repository context | 최대 **4,000자**. 비우면 저장된 컨텍스트 제거. **컨텍스트는 스캔 지시를 오버라이드할 수 없다** — 보안 관련 주장은 여전히 리포 증거로 확인됨 |
| Custom Path Instructions | 리포당 최대 **100개**, 각 최대 **4,000자**, 경로는 exclude와 동일 검증 |
| 반복 스케줄 | 리포당 **주간 1개**. 요일 다중 선택 + 24시간제 시각 + **IANA 타임존**. GitHub만 |

Repository context는 연결된 데이터 소스(Notion 문서, Datadog 대시보드 등)에서 **MCP 서버로 정보를 가져오도록** 서술할 수도 있다.

### Dismiss finding 3옵션 (Resolve와 별개)
- `Ignore this finding` — 가이던스 저장 없이 현재 finding만 무시
- `Create a learning` — 향후 스캔용 억제 가이던스. 스코프 **`Auto` / `Current file` / `Entire repository`**. Auto는 스코프를 추론하고 불확실하면 current file로 기본
- `Create a path instruction` — 리포 상대 경로/글로브에 가이던스 저장

**learning이나 path instruction 생성은 현재 finding을 dismiss하지 않는다.** 이후 스캔에서 CodeRabbit은 **finding의 동작과 스코프가 일치할 때만** learning을 적용. 파일 스코프 learning은 정확히 그 리포 상대 파일에만, 리포 스코프는 리포 전역, path instruction은 경로/글로브 매칭 파일에.
**Learnings 탭은 최신 100개까지** 나열(가이던스·파일 스코프·최종 갱신 시각). 리포 전역은 `All files`로 표시. **PR 리뷰 learnings와 별개.**

### Resolve finding
Dismiss와 별개. 적격 AI Deep Scan 취약점에 적용. **공백 아닌 보충 컨텍스트 최대 10,000자** 입력(PR URL 또는 수정 설명 등). 성공 후 resolved 표시 + 언제·어떻게 해결됐는지 기록 + 활성 findings 뷰에서 제거. **이미 resolved인 것은 다시 resolve 불가**

### Fix with AI
PR/MR을 만들되 **자동 머지하지 않는다.** 같은 finding에 대해 fix가 pending/running이면 새 fix 시작 불가. 실패한 fix는 재시도 가능. **각 fix는 Coding Agent 태스크로 실행**

### finding 증거 필드
Category, severity, **CWE**, 리포, 파일 경로, 라인 범위, **subsystem**, 설명, 권고, reachability, exploitability, **reachability call stack**(가용 시), 인라인 코드 컨텍스트 또는 **스캔된 커밋의 permalink**, finding 상태, Fix with AI 상태

### 공유 2방식
`For humans`(직접 링크) / **`For agents`(finding 상세 + 권고를 담은 자기완결적 Markdown)** ← 좋은 패턴

### Security UI 내비 6
Overview(최신 보안 자세 대시보드) / Repositories(스캔 설정) / Learnings / Agent Findings / PR Findings / Activity Log

### PR Findings 필터
`PR status`(All/Open/Merged/Closed) + `Author`(검색 가능 다중 선택 — 필터 활성 중에도 전체 작성자를 계속 나열해 먼저 해제하지 않고 전환 가능).
**필터는 페이지네이션 전에 조직 전역 결과 집합에 적용**되고 보고되는 총계는 필터된 집합을 반영. 필터 변경 시 1페이지로 복귀 + 열린 PR 상세 닫힘.
`PR status`는 PR 라이프사이클이며 **개별 보안 finding의 상태와 별개**. 결과 없으면 "No pull requests match these filters"(조직에 PR Findings가 아예 없을 때의 빈 상태와 구분)

### 접근 권한 3단계
Security **read** / **write** / **delete** 가 구분된다. 조회는 read, AI Deep Scan 실행·편집은 write, 삭제는 delete.

### provider
지원: GitHub Cloud + GHES / GitLab Cloud + 셀프호스트 / **Azure DevOps Services** / Bitbucket Cloud
**미지원: Bitbucket Data Center, Azure DevOps Server**
리포 보안 설정·코드 컨텍스트 링크·Fix with AI는 전 지원 provider. **커스텀 스캔 브랜치와 반복 AI Deep Scan 스케줄은 현재 GitHub만**

### 면책
**"CodeRabbit Security는 리포에 취약점이 없음을 증명하지 않는다. 결과는 CodeRabbit이 분석한 리포 콘텐츠와 스코프만 반영한다."**
분석이 지원되는 결론에 도달할 수 없으면 **불완전한 분석을 "리포가 안전하다"는 증거로 취급하지 않고 남은 작업을 기록한다.**

### Attack surface 정의
"보안 관련 코드를 **subsystem**으로 조직하고 PR이 머지되면서 **verification coverage, findings, drift**를 지속 추적"

## security/attack-surface.md
**5 lane** (보안 관련 지점 분류): `Entry points`(HTTP 라우트·웹훅·CLI 입력·백그라운드 잡·메시지 컨슈머) / `Trust boundaries`(user↔service, service↔3rd party 전이) / `Access controls`(인증·인가·테넌트 스코핑·검증) / `Sinks`(DB 쿼리·셸 명령·파일 쓰기·템플릿·아웃바운드 네트워크) / `Security config`(시크릿 처리·TLS·CORS/CSP·권한·IAM·빌드/배포 설정)
지점 간 **관계도 기록**. 타일 선택 → 선택 지점 + 기록된 연결 + 코드 위치 + 검증 상태 + 인근 보안 컨텍스트의 focused flow

**맵 소스 3가지가 커버리지 %의 의미를 결정한다**:
| 소스 | 스코프 | 커버리지 의미 |
|---|---|---|
| Reviewed pull requests | 알려진 리뷰된 표면 | CodeRabbit이 리뷰한 PR에서 발견된 지점만. **이 표면 밖 코드는 %에 포함되지 않음** |
| Repository mapping | 리포 전역 인벤토리 | 완전히 조사되지 않은 영역은 불완전하게 남을 수 있음 |
| Complete AI Deep Scan | 리포 전역 검증된 베이스라인 | 스캔 커밋에서 매핑된 보안 지점을 심층 조사 |

**"알려진 리뷰된 표면의 100% 커버리지는 리포 전체가 매핑·검증됐다는 뜻이 아니다."** 부분 스캔은 기존 맵을 보존하고 완료된 증거만 추가 — 베이스라인을 교체하지 않는다.

**지속 자세 관리 4단계**: ① 머지된 PR이 매핑 영역을 바꾸면 해당 검증을 **stale로 취급**(landed 코드에 대한 현재 증거가 있을 때까지) ② CodeRabbit 리뷰 PR이 정확히 그 머지 변경에 대해 일치하는 보안 증거를 제공하면 refresh + 새 지점 추가 ③ **충분히 일치하는 리뷰 증거 없는 변경은 검증 커버리지를 낮출 수 있으나, 변경된 코드가 안전하다는 증거를 만들지는 않는다** ④ 이후 완전 AI Deep Scan이 새 리포 전역 베이스라인 수립

**"CodeRabbit이 존재를 아는 것" / "현재 검증 증거가 있는 것" / "열린 finding이 있는 것"의 구분을 보존한다.** 매핑된 지점은 finding 없이 current일 수 있고, 열린 finding이 그 자체로 모든 관련 지점이 검증됐음을 증명하지 않는다.

**커버리지 요약 3**: `Verified`(현재 검증 증거 있는 매핑 지점의 %·수. PR 유래 맵이면 라벨이 **Verified in known surface**) / `Stale`(이전 검증이 현재 코드와 불일치하는 %) / `Mapped points`(현재 알려진 표면 크기). **추세 지표 포함**
**타일 상태 5**: `Fully verified` / `Incomplete` / `Stale` / `Medium finding` / `High/critical finding`
타일 hover → 심볼·파일·라인·lane·subsystem·검증 상태·finding severity. focused 관계 뷰는 인근 관련 지점을 우선하고 **추가 연결 지점이 표시되지 않을 때 그것을 알린다**

## security/blast-radius.md
**그래프 요소 6**: `Changed component`(컴포넌트·서비스·API·워커·설정 표면 등) / `Upstream dependency` / `Downstream consumer` / `Test coverage` / `Supporting context`(직접 downstream 영향을 성립시키지 않으면서 변경을 설명하는 리포 증거) / `Relationship`(증거 기반 연결 — call, import, dependency, read, write, publish, subscription, test)
요약은 changed·upstream·downstream·**potentially impacted** 컴포넌트 수를 센다. 큰 그래프는 **밀접 컴포넌트를 collapsed stack으로 묶어** 가독성 유지(`Expand all` 있음)

**`Potentially impacted` 라벨은 PR diff 밖일 수 있다** — 리포 증거가 변경 동작과 연결한 것. **"라벨이 결함을 확인하거나 런타임 영향을 보장하지 않는다."**
관계 선택 → 관계 타입 + **confidence** + 요약 + 지원 range. 관계 증거는 연결을 유발한 changed snippet과 반대쪽의 impacted/supporting 코드를 **분리**한다.
**"관계는 이 리뷰에 대해 두 컴포넌트를 연결하는 증거를 찾았다는 뜻. 그 자체로 PR에 결함·취약점이 있다는 뜻이 아니다."**
`Open in layer`로 해당 코드를 담은 Change Stack 레이어로 복귀

Security Architecture findings가 그래프 컴포넌트와 일치하면 툴바에 **Security 컨트롤 + 일치 finding 수**. 전체 하이라이트 / legend에서 개별 finding 포커스 / 하이라이트된 컴포넌트 선택 → 일치를 지원하는 코드 range 검사
**"Security 하이라이팅은 기존 findings를 그래프에 매핑한다. 두 컴포넌트가 연결됐다는 이유만으로 취약점 finding을 만들지 않는다."**

**제한 결과 5상태**: `Changed code structure`(구조는 찾았으나 PR 밖 지원되는 영향 경로 없음) / `No material blast radius` / **`Showing N of M graph candidates`**(낮은 순위 code-graph 후보를 가독성 위해 상한) / `Generating` / `Not available`
**"컴포넌트나 관계의 부재는 이 리뷰에 가용한 증거로 성립되지 않았다는 뜻. 의존성이나 downstream 영향이 없음을 증명하지 않는다."**

**갱신**: 최신 CodeRabbit 리뷰가 분석한 커밋에 묶임. Change Stack이 Blast Radius와 Architecture Impact에 **각각 별도 refresh 액션** 제공. **가용성이 분석별로 독립** — Blast Radius는 Architecture Impact 없이도 refresh 가능하고, Architecture Impact는 Blast Radius 롤아웃이 꺼져 있어도 refresh 가능(Change Stack이 필요한 보안 그래프를 내부적으로 준비). 갱신 준비 중에도 현재 그래프 사용 가능(단 증거는 이전 스냅샷 반영)

**그래프 구축 방식**: Change Stack에 표현된 **정확한 range로 시작** → 리뷰 중 발견된 선택된 리포 컨텍스트·코드 관계 추가 → 그 증거로 컴포넌트·관계 구조 구축 → 그 다음 리뷰어용 이름·요약 생성.
**"생성된 설명은 관련 증거를 묶고 관계의 의미를 명확히 할 수 있으나, 지원되지 않는 컴포넌트·연결·관계 방향을 추가할 수 없다."** 설명을 생성·검증할 수 없으면 증거 기반 구조로 폴백.

## security/architecture-review.md
- **생성 조건**: CodeRabbit Security 커버리지 + 유용한 설계 수준 분석에 **충분한 보안 관련 아키텍처 증거**가 있을 때만. 증거 예: 신뢰·신원 경계, 보안 통제, 민감 데이터 흐름, 인프라, **tool authority**, downstream 의존성 변경
- 생성되면 **walkthrough 코멘트**와 Change Stack **Overview** 양쪽에 나타난다. 물질적 아키텍처 신호 없는 PR은 **빈 섹션을 보이지 않는다**
- 동작 3단계: 변경 컴포넌트·신뢰 경계·보안 통제·민감 연산·영향 의존성 **식별** → 데이터·신원·특권·authority가 변경된 설계를 어떻게 이동하는지 **추적**(blast radius와 containment 포함) → 리스크 평가와 남은 우려를 지원 Change Stack 레이어에 **연결**하고 증거가 불완전한 **갭을 식별**
- **리스크 라벨 5단계 (Minimal → Critical)**: `Minimal` / `Low` / `Moderate`(리뷰어 주의 필요한 유의미한 영향) / `High`(머지 전 면밀 리뷰) / `Critical`(심각한 노출 또는 미해결 우려)
- 포함 가능 섹션 7: `Review scope`(왜 아키텍처 수준 리뷰가 필요했나) / `Retained concerns`(severity + 지원 증거) / `Findings and attack paths`(진입점·신뢰할 수 없는 입력 → 보안 민감 연산 경로) / `Trust boundaries and controls` / `Security Blast Radius`(영향받을 수 있는 시스템·서비스·자산·사용자·환경) / **`Hardening proposals`**(방어 심화 제안 — **관찰된 취약점이 아니라 제안**) / `Resilience and maintainability implications`(보안 보장·containment·복구에 영향 줄 때만 포함)
- `See review details`로 지원 섹션 확장. 증거 링크 → 해당 레이어 + 인용 range. **2개 초과 참조 시 `+N more`**
- **제한 5**: 리뷰에 가용한 파일·컨텍스트·커밋만 커버(리포 전역 감사 아님) / **섹션 없음 또는 retained concern 없음이 PR이 안전함을 증명하지 않음** / 증거 누락·부분은 분석을 제한하며 **가용하지 않은 증거를 안전의 증거로 취급하지 않음** / hardening 제안은 지원 증거 없이 확인된 취약점으로 해석되어서는 안 됨 / **위협 모델링·보안 테스트·필수 승인·provider 머지 보호를 대체하지 않음**

## ⭐ 결정적 발견 1 — 공식 JSON Schema가 공개 URL에 있다
`https://www.coderabbit.ai/integrations/schema.v2.json` (draft 2020-12, 61.5KB, **329 경로 / 300 property**)
`cr config validate`가 이 URL에서 스키마를 받아 검증한다. **R16(기본값 불일치)이 손으로 250키를 옮겨 쓰는 문제에서 스키마 파일을 그대로 소비하는 문제로 바뀐다.**
→ `packages/config/schema/coderabbit-schema.v2.json`에 저장했다. Veriqo의 설정 파서는 이 스키마를 **정본으로 직접 참조**해야 한다(손 전사 금지).
문서 ParamField 추출 대비 누락 키: **`inheritance`**(최상위) — 설정 계층 머지 토글. 나머지는 섹션 객체뿐.

## ⭐ 결정적 발견 2 — `cr review --show-prompts`가 프롬프트를 노출한다
"Print saved AI prompts from the most recent local review without triggering a new review. Useful for tuning `--config` instructions or **understanding why the model flagged a particular finding**." (`--agent`와 조합 불가)
→ 내가 "문서로는 도달 불가"로 분류한 **리뷰 프롬프트 자체**가 이 플래그로 얻어진다. 차분 테스트의 비용이 크게 낮아진다.

## ⭐ 결정적 발견 3 — R12(지연) 완화
"CodeRabbit reviews can take **7-30+ minutes** depending on the scope of changes. Instruct your AI agent to run CodeRabbit **in the background** and set up a timer to check periodically."
→ Greptile ~3분 / Bugbot ~90초를 기준선으로 잡았으나, **CodeRabbit CLI 자신이 7~30분 이상**이다. Opus xhigh × 6차원 + 전체 검증이 수 분대인 것은 경쟁 열위가 아니다. R12를 하향 조정.

## cli/index.md + cli/reference.md

### 정정 J — `codegenInstructions`가 CLI판 "Prompt for AI Agents"
`cr review --agent`는 **stdout에 라인당 JSON 객체 하나**를 쓴다. finding 이벤트 필드:
| 필드 | 내용 |
|---|---|
| `type` | 리뷰 결과는 항상 `finding` |
| `severity` | `critical` / `major` / `minor` / `trivial` / `info` / `none` ← **Change Stack severity 6값과 일치** |
| `fileName` | |
| **`codegenInstructions`** | **에이전트용 수정 지시문** |
| `suggestions` | 제안 수정 명령 또는 스니펫 |
| `comment` | 사람용 리뷰 코멘트. **`codegenInstructions`가 비었을 때만 포함** |

규칙: **"에이전트 수정 로직에는 `codegenInstructions`를 쓰고 없을 때 `comment`로 폴백."**
→ ADR-0007의 `agentPrompt` 설계가 맞았고, CLI 표면에서의 이름이 `codegenInstructions`임을 확인.

기타 이벤트 타입: `review_context` / `status` / **`heartbeat`**(주기적 keep-alive — 수신 시 타임아웃 타이머 리셋, 그 외 무시) / `complete` / `error`

**파일 과다로 스코프 스킵 시** `error` 이벤트에 선택 필드:
- `candidates` — **상호배타적인 더 좁은 스코프 제안**. `--committed`/`--uncommitted`/최대 5개 `--dir` 사용. 추정 로컬 파일 수 + 서버 보고 한도 대비 fit 지표 포함. **추정은 의도적으로 보수적**이라 over-limit 표시된 후보도 서버측 필터링 후 맞을 수 있다
- `candidatesNote`
**CLI는 후보를 선택하지도 재시도하지도 않는다.** 사용자/에이전트가 하나를 골라 수동 재실행. plain 모드에서는 "Narrower scopes found in this diff" 블록으로 구체 명령·추정 파일 수·fit 지표 출력

**변경 없을 때**: `review_context` → `status{status:"review_skipped"}` → `complete{status:"review_skipped", findings:0, message:"No changes detected"}`. plain 모드는 no-changes 메시지 출력 후 리뷰 시작 없이 종료

### 명령 전수
`cr`(=`coderabbit`) / `--agent` / `review --light` / `auth login|logout|status|org` / **`config validate [file]`** / `stats [--rebuild]` / `doctor` / `review` / **`review findings [--dir]`**(재실행 없이 최근 결과 재생) / `skills` / **`usage`** / `update`

### 옵션 전수
`--agent` `--light` `--committed` `--uncommitted` `--include-untracked` **`-c, --config <files...>`**(추가 지시문 — 예: `CLAUDE.md` 또는 `coderabbit.yaml`) `--base <branch>` `--base-commit <commit>` `--api-key` `--region <us|eu>` `--dir <path>` **`--show-prompts`** `--usage` `-v`

스코프 규칙: `--include-untracked`는 `--uncommitted`와 조합 가능하나 **`--committed`와는 불가**. 모순되는 스코프 플래그는 **리뷰 시작 전에 거부**

### `cr doctor` 검사 7항목
CLI 런타임·버전 / 로컬 스토리지 디렉터리 / 인증 상태·환경 / 현재 git 리포·브랜치 메타데이터 / 자동 업데이트 정책 / 백엔드 도달성 / **WebSocket 도달성**
**검사 실패 시 exit 1. 경고는 리포트에 표시되나 non-zero exit를 유발하지 않는다**

### `cr config validate`
인자 없으면 git 루트를 찾아 `.coderabbit.yaml` → `.coderabbit.yml` 순으로 확인. YAML 문법 먼저, 그 다음 공식 스키마로 검증. **오류는 영향받은 라인 + 설정 경로 + 기대값을 식별**. exit 0 유효 / 1 (파일 없음·읽기 불가·YAML·설정 무효·스키마 로드 실패)

### 조직 해석 순서 (리뷰 시)
현재 리포를 **먼저** 해석: 선택 org와 일치 → 그 org / 접근 가능한 다른 org와 일치 → **귀속을 그 org로 전환** / 설치된 공개 리포지만 소유 org 접근 불가 → **OSS 동작** / 설치된 접근 가능 리포에 매칭 불가 → **limited/free 리뷰 동작으로 폴백**
"활성 org는 브라우저 auth의 login/default org이며, **무관한 로컬 리포에 대한 조용한 과금 폴백이 아니다**"

### 리뷰 모드 3
기본 plain-text(끝에 finding 수 + severity 요약 출력. 플래그 불필요. **알려진 에이전트 환경 감지 시 `--agent` 재실행을 제안**) / `--agent` / `--light`

### 사용량 동의 흐름 (`on_demand` 모드)
대화형 터미널은 가격 프롬프트 확인. `--use-credits`로 사전 동의 가능. **동의는 현재 리뷰 콘텐츠에만 적용** — 콘텐츠가 바뀌거나 다른 리뷰를 시작하면 재확인.
**headless/agent 모드는 확인을 기다리거나 가정하지 않는다** — 대신 구조화된 `action_required` 결과를 반환: `status: "awaiting_confirmation"`, billable 파일 수, 최대 가격, **`confirmationHeadCommitId` 콘텐츠 신원**, 명시적 `coderabbit review --use-credits` 명령

### 정정 K — **PR 리뷰와 CLI 리뷰는 같은 코드에서도 다르다** (문서 명시)
"CLI reviews optimize for **immediate feedback during active development**, while PR reviews provide **comprehensive team collaboration context and broader repository analysis**."
→ Veriqo도 두 경로의 정책을 의도적으로 다르게 둬야 패리티다. 내 설계는 단일 파이프라인을 양쪽에 쓰려 했다.

### `cr skills`
대화형 터미널에서 **Codex, Claude Code, Cursor, Gemini CLI, GitHub Copilot** 감지 후 스킬 설치/갱신. 최신 릴리스 검증 → **모든 예정 경로와 변경을 프리뷰** → **기본 No로 1회 확인**.
설치 플래그·서브명령 **없음**. 비대화형 호출은 설치·갱신하지 않음(stale CLI 소유권 기록 정리만 가능). 확인 후 로컬 수정된 CLI 관리 사본을 교체하고 검증된 글로벌 package-runner 또는 Cursor 플러그인 설치를 갱신. **안전하지 않거나 모호한 충돌과 프로젝트 수준 사본은 변경하지 않으며, 공식 Codex·Claude Code 플러그인 파일은 각 마켓플레이스가 갱신하도록 보호**

### 설치·리전
install.sh / Homebrew / PowerShell(`install.ps1`). `CODERABBIT_INSTALL_DIR` 기본 `$HOME/.local/bin`, 바이너리 2개(`coderabbit`, `cr`).
리전 US(기본)/EU. `cr review`에서 `--region`은 인라인 `--api-key` 필수. 셀프호스트는 `--self-hosted`

## cli/skills.md
- **Skills는 오픈 표준**(agentskills.io) — `SKILL.md` 마크다운으로 에이전트 능력 패키징. CodeRabbit Skills는 **오픈소스: github.com/coderabbitai/skills** ← 추가 조사 가능 소스
- CLI가 직접 감지·설치하는 에이전트 5: **Codex, Claude Code, Cursor, Gemini CLI, GitHub Copilot**. package-runner 대안은 **35+ 에이전트** 지원
- `coderabbit skills` 4단계: 최신 릴리스 다운로드 + **릴리스 매니페스트·체크섬 검증** → 설치된 에이전트 감지 → **모든 예정 설치·갱신을 목적지 경로와 변경하지 않을 것까지 표시** → **기본 No로 1회 확인** 후 기록
- 소유권 규칙: 누락·구버전 CLI 관리 스킬은 제안 / 로컬 수정된 CLI 관리 사본은 경로 표시 후 확인하면 교체 / 검증된 글로벌 package-runner·Cursor 플러그인 설치는 확인 후 refresh(원 설치자가 소유권 유지) / **공식 Codex·Claude Code 플러그인 스킬은 절대 교체하지 않음**(마켓플레이스로) / 프로젝트 수준·일반·검증 불가·모호·중복·교차 소유 설치는 미변경
- package-runner: `npx|bunx|pnpm dlx|yarn dlx skills add coderabbitai/skills`. 플래그 `-g/--global` `-a/--agent` `-s/--skill` `--all`. `~/.agents/skills` 또는 에이전트 지정 디렉터리에 설치
- **스킬 2종**
  - **CodeRabbit review**: 자연어 트리거("Run a CodeRabbit review" 등). 동작 — CLI 설치·인증 확인 → 현재 변경 리뷰 → **severity별 그룹화(Critical / Warning / Info)** → 선택적으로 수정 후 깨끗해질 때까지 재리뷰. **자율 루프: Implement → Review → Fix Critical/Warning → Re-review until clean**. "정확한 CLI 플래그는 구현 세부이며 스킬의 자연어 인터페이스와 독립적으로 바뀔 수 있다"
  - **`autofix`**: 현재 브랜치 PR의 미해결 CodeRabbit 리뷰 스레드를 가져와 대화형/배치로 수정. **`gh` CLI 필수**(없으면 자동 설치 시도하나 GitHub 인증은 수동). 동작 7단계 — 로컬 브랜치 상태 확인 + 미커밋·미푸시 경고 → 현재 브랜치의 열린 PR 찾기 → **CodeRabbit이 작성한 미해결 리뷰 스레드 fetch** → **각 스레드에서 이슈 메타데이터와 fix prompt 추출** → review-each-fix 또는 auto-fix-all 선택 → 선택된 수정 적용 + **하나의 통합 커밋** → 푸시 여부 질의
  - **`autofix`가 쓰는 정확한 명령** (Veriqo가 그대로 쓸 수 있다):
    - `gh pr list --head $(git branch --show-current) --state open --json number,title`
    - `gh api graphql ... pullRequest.reviewThreads ...` ← 미해결 CodeRabbit 리뷰 스레드
    - `gh pr comment <pr-number> --body "<summary>"` ← 실행 요약 게시
    - `git add ... && git commit -m "fix: apply CodeRabbit auto-fixes"`
  - fix 모드 2: **Review each issue**(제안별 승인/연기/수정) / **Auto-fix all**(적격 전부 배치, **최고 severity 우선**)

## finishing-touches 본문 5개

### docstrings
- **ast-grep으로 PR 변경을 스캔**해 docstring 누락·불완전 함수 식별
- **기존 docstring을 분석해 포맷 패턴을 자동 감지** — JSDoc / Google-style / Sphinx / 커스텀 / **Go doc comment 관례**까지. **설정 불필요**
- **ast-grep 기반 18+ 언어**: Bash, C, C++, C#, Elixir, Go, Java, JavaScript, Kotlin, Lua, PHP, Python, React TypeScript, Ruby, Rust, Swift, TypeScript
- 새 브랜치에 커밋 + 원 브랜치 대상 후속 PR (**보통 30~60초**)
- **기존 docstring은 보존**하고 진짜 필요한 함수만 문서화
- **Bitbucket Data Center는 branch-and-PR 미지원 → PR 코멘트로 게시**(수동 적용)

### unit tests
- 테스팅 프레임워크·기존 패턴·**과거 리뷰의 팀 가이드라인**을 이해. 적절한 모킹 전략·프레임워크 관례·엣지케이스
- 전달 2: **별도 PR(권장)** / 현재 브랜치 커밋
- **별도 PR일 때 핵심 이점**: CodeRabbit이 **가용 CI 워크플로를 분석해 빌드 실패·import 오류·의존성 문제를 자동 수정**한다. GitHub Actions 로그를 분석해 fix를 푸시. **"보기에만 맞는 테스트 코드가 아니라 동작하는 테스트를 얻는다"**
- path_instructions가 **향후 테스트 생성의 컨텍스트로 누적**되어 품질·일관성이 계속 개선됨

### simplify
- 샌드박스 클론 → PR 브랜치를 base와 diff → 변경 파일 식별 → 에이전트가 각 파일 읽고 타깃 편집(재사용 함수 추출·조건문 단순화·중복 제거) → **기존 테스트 스위트 실행으로 회귀 없음 확인** → 새 PR 또는 직접 커밋
- **최대 20분 소요 가능**
- **동작 보존 보장**: public API 변경 안 함, export된 심볼 이름 변경 안 함, **테스트 assertion 변경 안 함**
- 테스트 실패해도 변경은 전달
- **직접 커밋은 fork PR에 불가**

### fix-ci
- **PR head 커밋에서 실패로 보고된 체크를 수집**
- 컨텍스트 수집: 가용한 실패 출력 + **실행된 잡의 관련 CI 설정**. **"체크 이름만으로 추측하는 게 아니라 무엇이 실패했고 각 잡이 어떻게 호출되는지 알려준다"**
- **테스트 대상 코드에 집중** — 인프라·설정 파일(CI/빌드 설정, 락파일, 의존성 매니페스트)은 **변경에서 제외하고 별도로 표면화**해 직접 적용하게 한다
- **`.github/workflows/` 는 커밋 불가.** 워크플로 파일 수정이 필요하면 status 코멘트에 표면화
- status 코멘트가 **다룬 실패 체크 + 변경한 파일**을 나열
- **"프로젝트의 실제 CI가 결과 커밋/스택 PR에 대해 돌고, 그 실행이 실패가 실제로 해결됐는지의 source of truth"**
- 재실행: 원 PR에서 `fix-ci` → 현재 실패에 대해 별도 PR / `fix-ci commit` → 현재 브랜치에 다음 fix 추가 / **CodeRabbit이 만든 스택 PR에서 재시도 → 끝없이 커지는 스택을 만들지 않고 그 PR에 직접 커밋**
- **타깃 브랜치 CI 필터 주의**: CI가 특정 브랜치(예 `main`) 대상 PR에만 돌면 스택 PR 자체에서는 안 돌 수 있다 → 스택 PR을 브랜치에 머지해 원 PR에서 CI 검증
- 전달 옵션은 리포 권한에 의존: 직접 커밋은 PR 브랜치 쓰기 권한, 스택은 브랜치·PR 생성 권한
- 에이전트가 만든 변경이 전부 범위 외였으면 **fix 커밋도 PR도 만들지 않고** status 코멘트가 건드린 파일을 나열

### resolve merge conflict
- **리뷰 중 샌드박스에서 머지를 시뮬레이션**(작업 트리 미변경). 충돌 발견 시 summary 코멘트에 해결 트리거와 함께 나열
- 각 충돌 파일에 대해 **각 브랜치의 변경이 어떤 문제를 풀려 했는지 판정** — **"무엇이 변했는지가 아니라 왜 변했는지"**
- **룰 적용이 아니라 first principles 추론.** 양쪽 버전을 각 브랜치의 의도 전체 컨텍스트와 함께 읽고 올바른 통합 결과를 판단
- 에이전트가 리포 안에서 직접 작업: git 상태 검사, 파일 읽기, git 명령 실행, 코드 편집. **충돌 hunk 자체를 넘어서는 변경 가능** — 한쪽을 고르는 게 아니라 양쪽을 수용하도록 코드 재구조화
- **검증 3**: 충돌 마커가 남지 않았는지 + **머지 인덱스가 완전히 정리됐는지** + 리포의 **build·lint 명령 실행**
- **부모가 둘인 정식 머지 커밋**으로 커밋 → git 히스토리가 머지를 정확히 반영
- **거부 조건 2**: 보안 critical 코드(인증 로직, 암호화, 시크릿 처리, 접근 통제) / 근본적으로 양립 불가한 비즈니스 로직(상호배타적 아키텍처 결정)
- **거부 시 전체 시도가 중단되고 어떤 파일에도 커밋이 만들어지지 않는다.** 어느 파일을 왜 거부했는지 코멘트로 알림
- **"거부 기준은 의도적으로 높다. 압도적 다수의 충돌을 자동 해결하려 시도한다"**
- 실행 중 브랜치에 새 커밋이 오면 **들어오는 변경을 덮어쓰지 않도록 중단**

## configuration/ast-grep-instructions.md
- **ast-grep = Rust 기반, tree-sitter 파서 사용.** "학습 곡선이 있고 YAML 설정에 익숙한 사용자에게 권장"
- **⚠️ AST 기반 컨텍스트는 자동 코드 리뷰 중에만 가용하고 chat에서는 불가**
- 설정: `rule_dirs[]`, `util_dirs[]`, `essential_rules`(**CodeRabbit 제공 필수 보안 룰 패키지** — 기존 설정을 덮어쓰지 않고 쉽게 설치하도록 자체 property를 가짐), `packages[]`(`organization/repository` 형식 **공개** 리포)
- **모든 룰은 `message` property 필수** — 리뷰 과정에서 사용됨
- **rule object 전체 필드** (모두 optional, 최소 1개 필수. 노드는 **모든 필드를 만족할 때만** 매칭):
  - atomic 3: `pattern` / `kind`(tree_sitter 노드 종류) / `regex`
  - relational 4: `inside` / `has` / `follows` / `precedes` — 전부 sub-rule 객체를 값으로 받고 **sub-rule이 주변 노드를, relational rule 자체가 대상 노드를 매칭**. `stopBy: end` 옵션
  - composite 3: `all` / `any` / `not`
  - `matches: "utility-rule"`
- 추가 필드(예시에서 확인): **`constraints`**(메타변수 제약, 예 `METHOD: {regex: "log|debug|warn"}`), **`transform`**(`replace: {source, replace, by}`), **`fix`**(자동 수정 패턴), `id`, `language`
- "rule object는 CSS 선택자에서 영감을 받았으나 더 조합 가능하고 표현력이 높다"
- 유틸 룰 2종: **local**(설정 파일의 `utils` 필드 — 문자열 키 딕셔너리) / **global**(별도 파일, 프로젝트 전체 룰 설정에서 가용)
- **`rules`와 `utils`는 예약 디렉터리명이며 정확히 그 이름이어야 한다.** 내부 구조는 자유
- **ast-grep 룰 지원 언어 9개**: JavaScript, TypeScript, C, Rust, Golang, Java, C#, Kotlin, Python ← docstring의 18+ 언어와 **다르다**
- 설계 도구: ast-grep **Playground**에서 먼저 설계·테스트 권장

## configuration/configuration-inheritance.md
- **`inheritance`는 기본 비활성.** 루트에 `inheritance: true`를 명시해야 함 (내가 스키마 diff로 발견한 그 키)
- 활성 시: ① 부모 설정 레벨의 값을 머지 ② **부모도 `inheritance: true`면 조부모까지 체인 계속** ③ **`inheritance`가 false이거나 미설정인 첫 레벨에서 체인 중단**
- 비활성이면 **최고 우선순위 소스만** 사용
- 적격 Enterprise SSO 워크스페이스의 **"Use workspace settings as defaults"** 는 inheritance 플래그와 **독립적으로** 적용되며, 리포·조직 설정이 남긴 미설정 값만 채운다

## ⭐ configuration 계층 — 8단계 전수 + 타입별 머지 규칙 (정본)

### Cloud/SaaS 우선순위 8단계
| 순위 | 소스 | 위치 |
|---|---|---|
| **0 (최고)** | Workspace global overrides | UI - Workspace Settings - Global Overrides (Enterprise) |
| 1 | **Organization global overrides** | UI - Organization Settings - Global Overrides |
| 2 | Repository file | 리포의 `.coderabbit.yaml` |
| 3 | **Central YAML** | **`coderabbit` 리포**의 `.coderabbit.yaml` |
| 4 | Repository UI | UI - Repository Settings |
| 5 | Organization UI | UI - Organization Settings |
| 6 | Workspace settings | UI - Workspace Settings (Enterprise) |
| 7 (최저) | Defaults | CodeRabbit **스키마 기본값** |

**Global overrides는 inheritance 체인이 해석된 뒤 마지막 머지 레이어로 적용**되어 모든 층을 이긴다. workspace global override는 organization global override 뒤에 적용되고 충돌 시 이긴다.

### 셀프호스트는 4단계 (다르다)
1 리포 YAML > 2 Central YAML(`coderabbit` 리포) > 3 **Environment YAML(`YAML_CONFIG` 환경변수)** > 4 스키마 기본값

### ⭐ 타입별 머지 규칙 (정확히 복제 필요)
| 타입 | 동작 |
|---|---|
| **Objects** | **deep merge** — 각 중첩 레벨에서 child property가 parent를 오버라이드 |
| **Arrays** | **child 항목 먼저, 그 다음 unique parent 항목을 append.** 중복 제거 키: **`path`, `label`, `name`, `id`, `key`** |
| **Scalars** | 단순 오버라이드 — 정의된 child 값이 이김 |

### Central configuration
- 조직에 **`coderabbit`이라는 이름의 리포**를 만들고 `.coderabbit.yaml` 배치 → 자체 설정이 없는 모든 리포에 자동 적용
- **CodeRabbit을 중앙 `coderabbit` 리포에 반드시 설치해야 한다**(설정 파일 읽기 권한)
- 위치: GitHub `organization/coderabbit` / GitLab `group/coderabbit`(중첩 그룹은 `group/subgroup/coderabbit`) / Azure `project/coderabbit` / Bitbucket `workspace/coderabbit`
- **GitLab 계층 설정**: 그룹 계층에서 **가장 가까운 `coderabbit` 리포**를 자동으로 찾는다 (`company/team-a/subteam/project1` → `company/team-a/subteam/coderabbit`). **계층 전체에서 작동하려면 최상위 그룹에 설치 필요**
- 플랫폼 제한: **Azure DevOps는 프로젝트별로 자체 `coderabbit` 리포 필요**(크로스 프로젝트 공유 없음) / **Bitbucket Server는 중앙 설정 미구현**
- **설정 출처가 PR 코멘트에 표시된다**: `Path: .coderabbit.yaml` / `Repository: coderabbit/.coderabbit.yaml` / `CodeRabbit UI`

### inheritance 체인
각 레벨이 `inheritance: true`면 부모와 머지, **`inheritance`가 false이거나 미설정인 첫 레벨에서 중단**. 없는 레벨은 자동 스킵.
**"Use workspace settings as defaults"**(Enterprise SSO)는 inheritance 플래그와 **독립** — 리포·조직이 남긴 미설정 값만 최저 고객 설정 레벨에서 채운다. 명시적 값·global override·상위 소스를 대체하지 않는다.
**함정**: 이미 dense하게 materialized된 설정은 workspace 기본값을 가린다. YAML 에디터로 다시 저장해 **생략된 키가 sparse하게 저장**되도록 해야 채워진다. **폼 기반 저장은 dense하게 남아 unset을 표현할 수 없다**

## configuration/yaml-validator.md
브라우저 대화형 YAML 에디터(`yaml-editor-ochre.vercel.app/embed` 임베드). 실시간 문법 검증 + 오류 하이라이팅. CLI 대안은 `cr config validate`

## knowledge-base/web-search.md
기본 활성. 리뷰·chat 모두에서 웹 질의. **웹 검색이 사용됐는지는 walkthrough의 `Review details` 섹션으로 확인**(`review_details: true` 필요).
비활성 사유: 에어갭/제한 환경, 정책 요구. **"최신 문서 접근은 원하지만 전체 웹 검색 권한은 주고 싶지 않으면 MCP 서버 연결을 고려하라"**

## knowledge-base/mcp-context.md
- **CodeRabbit이 MCP 클라이언트** — 연결된 서버에서 데이터를 ingest(반대가 아니다)
- **플랜별 MCP 서버 연결 수 상한: Essentials 5 / Team 10 / Advanced 15 / Enterprise 20**
- 동작 4: 관련 MCP 툴 자동 호출로 리뷰 컨텍스트 수집 → 검색된 정보로 **제안 리뷰 코멘트를 검증·보강** → PR chat 응답 시 지식베이스·문서 접근 → **사용한 툴을 walkthrough의 "Additional context used"에 나열**
- **Usage guidance**: 일부 툴(Jenkins Organization Folders, 커스텀 키 포맷 SonarQube 프로젝트)은 힌트 없이 리소스 발견이 어렵다 → **`{repo}`, `{pr}` 같은 URL 패턴으로 어디를 볼지 지시**
- `usage`: `auto`(**공개 리포에서 MCP 비활성**) / `enabled`(전 리포 활성) / `disabled`. `disabled_servers[]`로 이름별 선택 비활성
- MCP 서버는 **웹 UI에서 먼저 추가**해야 사용 가능(Connections → Add connection → 제안 커넥터 또는 커스텀)

## knowledge-base/multi-repo-analysis.md
- 용도: API 계약 / 마이크로서비스 / 공유 라이브러리 / DB 스키마
- **리서치 에이전트**가 크로스 리포 영향을 찾으면 리뷰에 포함. 자기완결적 변경이면 finding을 만들지 않음(**정상 동작이며 오설정이 아니다**)
- findings 위치: walkthrough의 **`Review details` > `Additional context used`**, 리포명별 그룹. 자동 링크가 기여하면 **`Review info` 섹션이 고려된 리포를 나열하고 각각 `manual`/`auto-detected` 라벨**. 인라인 코멘트·답글에도 표면화
- **⚠️ 조직 레벨에 linked_repositories를 설정하면 조직의 *모든* 리포에 동일 링크가 적용된다 — 거의 원하는 게 아니다.** 리포 레벨 권장
- 필드: `repository`(필수 — GitHub·Bitbucket `org/repo` / Azure `project/repo` / GitLab `group/subgroup/repo`) / `instructions`(**최대 2,000자**)
- `automatic_linking_mode`: `auto`(**가시성 인식** — 리뷰되는 private 리포는 적격 public·private에 링크, 리뷰되는 public 리포는 적격 public만) / `enabled`(조직의 적격 리포 전부, public/private 무관) / **`disabled`(기본)**. 수동 링크는 영향 없음
- **`automatic_repository_linking`은 deprecated이며 효과 없음** ← 내 대조표에 이 키를 유효한 것으로 적었다
- 자동 링크는 **import 문·의존성 매니페스트·API 소비·광범위 아키텍처 패턴을 검사**해 관계를 추론하고 각 관계를 서술
- **점진적 탐지** — 활성화 직후 리뷰에는 없을 수 있고 PR을 더 리뷰하며 늘어난다. 수동 링크는 항상 보존되고 **자동 링크가 남은 슬롯을 채운다**
- 자동 링크 지원: GitHub, GHES, Azure DevOps, Bitbucket Data Center (리포 신원·가시성이 동기화됐을 때). **GitLab과 Bitbucket Cloud는 미지원** — 수동 링크만
- **Auto-linked repositories 탭**(읽기 전용, 리포 스코프): 이름 검색·정렬 / 상태 필터(Enabled/Disabled — **기본은 enabled만 표시**) / 행 선택 시 상태와 탐지된 instructions를 보여주는 읽기 전용 drawer
- 개별 자동 링크 비활성화 시: 리뷰에서 완전 제외 + Disabled 표시·회색 처리 + **플랜 한도 슬롯이 해제되어 다른 리포를 링크할 수 있게 됨** + **선택이 영속**(후속 리뷰에서 재발견해도 비활성 유지)
- **⭐ 특정 브랜치/PR 대상 리뷰 (GitHub·GitLab만)**: PR 설명에 참조를 넣는다
  | 참조 대상 | GitHub | GitLab |
  |---|---|---|
  | PR/MR 번호 | `owner/repo#123` | `group/subgroup/repo#123` |
  | PR/MR URL | `https://github.com/owner/repo/pull/123` | `.../-/merge_requests/123` |
  | 브랜치 URL | `https://github.com/owner/repo/tree/branch` | `.../-/tree/branch` |
  | 브랜치 이름 | `owner/repo@branch-name` | `group/subgroup/repo@branch-name` |
  - **이미 링크된 리포에만 효과.** 링크되지 않은 리포 참조는 무시되고 링크 집합을 확장하지 않는다
  - 참조된 PR은 **열려 있어야 한다** — 닫힘·머지됨·없음이면 무시되고 기본 브랜치로 폴백
  - **⭐ 자동 same-branch 매칭**: 명시 참조가 없으면 링크된 리포에 **내 PR의 head(source) 브랜치와 이름이 같은 브랜치**가 있는지 확인. 있으면 그 브랜치 대상으로 리뷰(**그 브랜치의 열린 PR을 선호**, 없으면 브랜치 자체). 명시 참조가 항상 우선
  - 선택된 ref가 `Review info`에 표시됨 (예: *reviewed against open PR #123 `feat/orders-v2` instead of the default branch*)
- **플랫폼 요구**: 봇이 모든 링크 리포에 읽기 권한 필요. **같은 플랫폼만** — 액세스 토큰이 플랫폼별이라 GitHub↔GitLab 링크 불가
- GitHub: 링크된 모든 리포에 App 설치 필요. **접근 불가 리포는 스킵되고 리뷰 요약에 경고**
- GitLab: **링크 리포 클로닝이 현재 분석 샌드박스에 바인딩되고 CodeRabbit이 접촉하는 Git 호스트로 제한된 보호 자격증명을 사용. 이 보호를 수립할 수 없으면 raw 봇 토큰을 쓰지 않고 fail closed**

## multi-repo 나머지 (플랜 한도·머지)
- 조직 레벨 + 리포 레벨 항목이 **머지·중복제거된 뒤** 플랜 한도로 절단되며 **리포 레벨 항목이 보존**된다. 자동 링크는 그 뒤 남은 슬롯만 채운다. 드롭된 리포가 있으면 **리뷰 요약에 무엇이 유지되고 무엇이 스킵됐는지 경고**
- 설정이 플랜 한도를 초과하면: 설정은 **보존**(삭제·거부 안 함) / **설정에 나타난 순서대로 앞 N개만 활성** / 상위 플랜으로 가면 즉시 전부 활성
- **다중 리포 분석은 현재 리뷰 중인 리포 자신을 필터링한다** — 반드시 *다른* 리포를 링크해야 함
- 보안 자격증명 sealing이 불가하면 링크 리포 클론이 중단되고 **주 리포만으로 리뷰가 진행**된다(셀프호스트에서 주로 해당)

## pr-reviews/cicd-pipeline-analysis.md
CI 실패 시 **실패를 유발한 코드 라인에 직접 인라인 코멘트 + 수정 제안**.
동작 4단계: PR 열림/갱신 → 파이프라인 실행 → **CodeRabbit이 결과가 가용해질 때까지 대기** → 실패 로그를 읽어 **근본 원인 식별** → 관련 라인에 인라인 코멘트

| 플랫폼 | 읽는 방법 |
|---|---|
| GitHub Actions | **GitHub Checks** 경유 (`github-checks` 툴 설정에 의존) |
| GitLab CI/CD | GitLab 파이프라인 API. **GitLab Advanced Security SAST/DAST findings 포함** |
| CircleCI | CircleCI 파이프라인 API (**연결 필요**) |
| Jenkins | **PR head 커밋과 정확히 일치하는** 실패·unstable 빌드를 **Jenkins JSON API**로 (연결 필요) |
| Azure DevOps Pipelines | Azure DevOps Checks API |

분석 실패 유형 5: 빌드(Docker/Node/Java/Python/Go 모듈) / 테스트(단위·통합·E2E) / **보안 스캔(SAST·DAST)** / **IaC 검증(Terraform·Kubernetes·Ansible·CloudFormation)** / 린터·코드 품질
**초대형 GitHub Actions 로그는 커버리지 한도가 있어 앞선 실패 출력이 제외될 수 있다**

## pr-reviews/post-merge-actions.md
- **Pre-Merge Checks의 머지 시점 대응물** — pre는 PR이 랜딩하기 *전*에 게이트, post는 랜딩한 *후*에 작업
- GitHub Cloud / GitLab Cloud / Azure DevOps / Bitbucket Cloud. **셀프호스트 GitHub·GitLab과 Bitbucket Data Center 미지원**
- **최대 5개** 액션. 필드: `enabled`(기본 true) / `name`(**대소문자 무시 유일**, ≤100자) / `prompt`(**결정론적 자연어 지시문**, ≤10,000자)
- 흐름: 열린 PR 리뷰 중 각 액션이 walkthrough의 **`🚀 Post-Merge Actions`** 섹션에 체크박스로 나타남 → **CodeRabbit이 이 PR 변경에 해당한다고 판정할 때만 체크됨. 해당성을 판정할 수 없으면 미체크로 남는다** → 작성자·리뷰어가 머지 전 skip 가능 → **기본 브랜치로 머지될 때 체크 남은 액션 전부 실행**(다른 브랜치 머지는 트리거하지 않음) → 단일 결과 코멘트
- 각 액션은 **머지된 diff + PR 요약 + objectives**에 접근하는 보안 샌드박스 클론에서 에이전틱 실행
- **출력 모드 3 (액션이 지시문에 맞는 것을 선택)**: 파일 편집·생성·삭제 → **기본 브랜치 대상 후속 PR** / 자유형식 리포트·요약 → 결과 코멘트에 인라인 / **MCP 툴로 전달**(Linear·Jira 티켓, GitHub 이슈, Slack)
- 코드 생성 액션은 **각자 자기 후속 PR**을 만들고 브랜치명에 액션별 접미어를 써서 충돌하지 않는다. 제목 접두어 **`🔧 CodeRabbit Post-Merge Recipe:`**. **이 후속 PR을 머지해도 다시 post-merge action이 돌지 않는다(재귀 불가)**
- prompt에 **필터 조건(라벨·변경 경로·브랜치명) 포함 가능**
- **⭐ 신규 명령 (내 목록에 없던 것)**: `@coderabbitai skip post-merge actions` / `@coderabbitai skip post-merge actions --name "A" --name "B"` (**이름 정확 일치, 대소문자 보존**)
- 결과 코멘트 `🚀 Post-Merge Actions`: ✅ 성공(후속 PR 링크 / 텍스트 리포트 / 연동으로 전달됐다는 노트) / ❌ 실패(짧은 이유 + **실패 시 PR 작성자를 코멘트 최상단에 @멘션**)
- **실행 후 재트리거는 지원되지 않는다** — 결과 코멘트는 단일 실행의 기록

## guides/commands.md + guides/configuration-overview.md
- **요약 제목은 PR 설명에서 "Summary by CodeRabbit" 헤딩 아래**에 들어간다 ← 정확한 문자열
- `@coderabbitai ignore`가 설명에 남아 있는 동안 자동 리뷰 안 함. 단 **chat과 다른 명령은 계속 가능**. 제거하면 **다음 커밋부터** 자동 리뷰 재개
- full review는 "이 PR에 이미 한 코멘트를 무시하고 전체를 다시" / incremental은 "**가장 최근 full review 이후** 한 모든 코멘트를 고려해 새 변경만"
- **"설정 소스는 기본적으로 머지되지 않는다"** — 엄격한 우선순위. 예시: 조직 설정과 central에 타임아웃을 설정했고 로컬 `.coderabbit.yaml`에 타임아웃이 없고 inheritance가 꺼져 있으면 → **조직/central이 아니라 기본값이 쓰인다**
- **`@coderabbitai configuration`의 출처 라벨 8종**: `Repository YAML` / `Central YAML` / **`Environment YAML`(셀프호스트만)** / `Repository UI` / `Organization UI` / `Workspace UI`(enterprise) / `Defaults` / `Global overrides`
- UI 뷰 모드 3: **Concise**(가장 흔한 설정) / **All Settings**(전체) / **YAML Editor**. 앞 두 개는 **라이브 Preview 패널** 포함
- **Global overrides 머지 규칙** (inheritance와 유사하나 표현이 다름):
  | 타입 | 동작 |
  |---|---|
  | Objects | **재귀 머지** — override property가 각 중첩 레벨에서 일치 property를 교체 |
  | Arrays | **키로 결합** — 키가 일치하면 override 항목이 우선(예 `path_instructions`의 `path`), 다른 소스의 unique 항목은 유지 |
  | Scalars | 단순 오버라이드 |
- **⭐ global override에 `inheritance: true`를 넣으면 조직·워크스페이스 전체에 inheritance를 강제한다.** 자기 설정에 `inheritance: false`(또는 생략)를 둔 리포도 전체 체인을 머지한다. **override의 inheritance 플래그가 inheritance walk보다 먼저 평가되고 각 레벨의 자기 플래그보다 우선하므로 어떤 리포도 opt out 할 수 없다**
- global override 스키마는 `.coderabbit.yaml`과 동일(`schema.v2.json`). **강제할 키만 넣고 나머지는 빼라**

## ⭐ guides/code-review-overview.md — 정정 L: **렌더링 포맷(이모지 배지)이 문서화되어 있다**
내가 "문서로는 도달 불가"로 분류한 항목 중 배지 표기가 여기 있다.
**각 리뷰 코멘트는 content category 배지로 시작한다 (6개, 이모지 포함)**:
- 🔒 **Security & Privacy** — 취약점, 인증·인가 결함, 시크릿 처리, 데이터 노출
- 🩺 **Stability & Availability** — 크래시, 미처리 오류, 리소스 누수, 신뢰성 리스크
- 🗄️ **Data Integrity & Integration** — 데이터 정확성, 영속화, 스키마, 통합 경계
- 🎯 **Functional Correctness** — 로직 오류, 잘못된 동작, 미처리 엣지케이스
- 🚀 **Performance & Scalability** — 비효율, 병목, 확장성
- 📐 **Maintainability & Code Quality** — 가독성, 구조, 네이밍, 베스트프랙티스 준수

**severity 레벨 (5개, 이모지 포함)**:
- 🔴 **Critical** — 시스템 장애·보안 침해·데이터 손실을 유발할 수 있는 심각한 문제
- 🟠 **Major** — 기능·성능에 영향을 주는 유의미한 문제
- 🟡 **Minor** — 다뤄야 하나 시스템에 치명적이지 않음
- 🔵 **Trivial** — 코드 품질 개선을 위한 저영향 제안
- ⚪ **Info** — 조치가 필요 없는 정보·컨텍스트

→ Change Stack의 category 6개와 **완전히 일치**(표기만 이모지+앰퍼샌드). severity는 Change Stack의 critical/major/minor/trivial/info와 일치(`none`은 UI 미표기).
- 리뷰 트리거 2: PR 생성 시 **full comprehensive review** / 새 커밋 시 **incremental review**(새 변경에 집중, 이전 권고 갱신, **대화 컨텍스트 유지**)
- "50+ 오픈소스 린터·보안 스캐너 통합" (툴 페이지의 60+와 표현 차이)

## guides/repository-settings.md + organization-settings.md
- 리포 설정에 **`Use Organization Settings` 토글** — 켜두면 조직 설정 적용, 끄면 리포별 커스터마이즈
- **⚠️ inheritance가 꺼져 있고 리포가 설정 파일이나 리포 설정으로 개별 설정을 활성화했으면 Organization Settings는 무시된다. 미설정 값은 스키마 기본값으로 폴백**
- 뷰 모드 3: **Concise(기본)** — General/Reviews/Pre-merge checks/Finishing touches 카테고리로 묶인 가장 흔한 설정 / **All Settings** — 개별 툴 설정·chat·knowledge base·code generation·issue enrichment 등 전부 / **YAML Editor** — 문법 하이라이팅 + 실시간 스키마 검증 + 클립보드. **기본값이 아닌 값만 표시**. `.coderabbit.yaml`과 포맷 일치. **검증 오류는 저장 전에 해결해야 함**
- **`Cmd+K`/`Ctrl+K` 커맨드 팔레트로 모든 모드에서 설정 검색**
- **⭐ 라이브 Preview 패널** (Concise·All Settings): **모의 PR 리뷰 코멘트**를 보여줘 설정이 출력에 어떤 영향을 주는지 시각화. 기본 활성. **출력에 영향을 주는 설정에는 `Preview` 태그**가 붙는다. 설정 변경 시 **영향받는 섹션으로 자동 스크롤 + 변경 하이라이트**. 포함 섹션: PR 요약 / CodeRabbit 생성 요약 / **변경 테이블이 있는 walkthrough** / 시퀀스 다이어그램 / pre-merge 체크 결과 / finishing touches
- Enterprise `Use Workspace Settings`(조직 레벨): 조직 설정을 워크스페이스 설정으로 **교체**하고 해당 조직 섹션을 **읽기 전용**으로 만들고 워크스페이스 값이 없으면 스키마 기본값으로 폴백. **`Use workspace settings as defaults`와는 다른 설정**(후자는 미설정 값만 채움)

## guides/dashboard.md (❌ 대상 없음이지만 기록)
2개 섹션 — **Git platform reviews** / **IDE/CLI reviews**
필터: Timeframe / Org Name(셀프호스트만) / Repository(다중) / Username / Team
Git platform 페이지 10: Summary(ROI·처리량·chat 사용·**절약 시간**·코멘트 볼륨·수락률) / **Quality Metrics**(severity·category별 코멘트 수락률 + 개별 코멘트 드릴다운) / Time Metrics(리뷰 전·중·후 대기) / **Knowledge Base**(learnings·path instruction·MCP가 얼마나 적용되는지, 어느 컨텍스트 소스가 커버리지가 큰지) / Organization Trends / **Pre-merge Checks and Finishing Touches** / Reporting / Data Metrics / **Review Usage** / Data Export(CSV)
IDE/CLI 페이지 3: Summary / Organization Trends / Data Metrics
모든 메트릭은 **선택 기간에 CodeRabbit이 리뷰하고 머지된 PR만** 대상

## ⭐ guides/dashboard-metrics.md — 정정 M: **수락률(acceptance) 판정 알고리즘이 문서화되어 있다**
ADR-0008의 피드백 신호 설계가 부정확했다. CodeRabbit의 정의는 엄격하다.

**수락으로 카운트되는 4가지 (전부 CodeRabbit의 검증 로직이 확인한 것. provider의 스레드 상태가 아니다)**
1. 원클릭 커밋 제안을 적용 + **다음 증분 리뷰에서 CodeRabbit이 변경을 확인**
2. **Fix with AI** 사용 → 생성된 fix 커밋 → CodeRabbit이 이슈 해결을 검증
3. IDE에서 직접 수정 → 새 커밋 푸시 → **다음 증분 리뷰에서 addressed로 표시**
4. **리뷰 스레드에 답글로 수정을 확인**하고 코멘트에 확인이 표시됨

**수락으로 카운트되지 않는 6가지**
- GitHub/GitLab에서 **수동으로 대화 resolve**
- **`@coderabbitai resolve`** — 리뷰 블로커를 제거해 머지 가능하게 하지만 **수락으로 표시하지 않는다**
- **부분 해결** — 완전히 해결돼야 카운트
- 무시 — **메트릭은 적극적으로 거부된 코멘트와 조치하지 않은 코멘트를 구분하지 않는다**
- 다중 코멘트 스레드의 **일부만** 해결 → 완전 해결까지 not accepted
- **향후 코멘트를 dismiss하려고 Learning 생성** — 코드가 바뀌거나 개발자가 수정을 확인하지 않는 한 acceptance 플래그를 뒤집지 않는다

**"수락률은 수동 스레드 정리가 아니라 AI 검증 또는 개발자 확인 조치를 반영하므로 CodeRabbit 피드백의 품질 신호가 된다"**

### ⭐ category 6개의 구체적 예시 (리뷰 차원 프롬프트에 직접 사용 가능)
| Category | 정의 | 예시 |
|---|---|---|
| Security & Privacy | 악용을 가능하게 하거나 민감 데이터를 노출하는 취약점 | **auth bypass, injection attacks, exposed secrets** |
| Data Integrity & Integration | 데이터를 오염시키거나 API/스키마 계약을 깨는 문제 | **transaction issues, schema mismatches, broken migrations** |
| Performance & Scalability | 속도·리소스 사용에 영향을 주는 비효율 | **N+1 queries, missing caching, unoptimized loops** |
| Stability & Availability | 런타임 크래시·행·리소스 누수 | **null pointer errors, memory leaks, deadlocks** |
| Functional Correctness | 잘못된 결과를 내는 로직 오류 | **off-by-one, incorrect conditions, algorithm mistakes** |
| Maintainability & Code Quality | 가독성·향후 변경에 영향을 주는 코드 위생 | **unclear naming, duplication, poor structure** |

### Reviewer Time Saved의 정의
**"각 머지된 PR의 Walkthrough 섹션에 표시된 estimated review effort의 합"** — 즉 `estimate_code_review_effort`(1~5)가 절약 시간 프록시로 재사용된다.

### Human reviewer exclusion 정의
제외: PR 작성자 / 공백이거나 whitespace만인 username / 인식된 서비스·자동화 계정 — **`svc-*`, `bot-*`, `*-bot` 패턴**, CI 시스템, 의존성 봇, 보안 분석 봇 / 매칭 워크스페이스·SCM provider에서 봇으로 표시된 계정.
**"username 패턴 매칭은 보수적이다 — 서비스 계정 패턴을 따르는 실제 사람도 per-customer 예외가 가능해질 때까지 제외된다."**
계정이 새로 자동화로 인식되면 **새 PR 활동 없이도 기존 값이 변할 수 있다**(사람 리뷰 코멘트 총계 감소, 첫 사람 리뷰까지 시간 증가)

### Tool Findings 그룹 3
`SAST`(Semgrep, Betterleaks, Checkov) / `Linter`(ESLint, RuboCop, Flake8) / `Other`(미인식 툴)

### 시간 메트릭 계산식
`ready_for_review` = PR이 ready로 표시된 시각(**draft였던 적이 없으면 생성일**)
`last_commit` = **머지가 아니고 rebase되지 않은** 마지막 커밋 시각(이후 커밋이 없으면 머지일)
Time to Merge = `pr_merge - ready_for_review`. 평균·중앙값·**P75·P90** 표시
category 데이터는 **2025-11-10부터 수집**

## triage/* (🔷 GitHub Cloud + Team 플랜 + 조직별 베타 활성. GHES·셀프호스트 미지원)
- **카드는 projection이지 provider의 라이브 창이 아니다** — provider 이벤트 + 자체 리뷰 결과로 유지하므로 페이지 로드마다 GitHub을 폴링하지 않는다
- 카드의 3종 정보: **provider facts**(제목·작성자·리뷰 결정·체크 결과) / **review signals**(risk·blast radius·issue severity·review effort — 특정 커밋에 대해 생산됐으므로 **새 커밋이 오면 철회될 수 있다**) / **Triage 자체 판단**(priority·next action·reasoning)
- **priority 7값**: `P0` `P1` `P2` `P3` `Safe to close` `No priority` `Untracked`
- **next action 15값**: `Start review`/`Re-review` · `Review` · `Respond to feedback` · `Update PR` · `Fix CI` · `Fix merge conflicts` · `Refresh branch` · `Auto Fix` · `Find reviewer` · `Ping in Slack` · `Review and decide`(라인별 리뷰가 아니라 **메인테이너의 판단**이 필요) · `Merge` · `Close PR` · `Follow`(아직 할 일 없음 — Slack으로 추적) · `Open in GitHub`
  "옵션 목록이 아니라 이 PR을 전진시키는 **단 하나의 단계**"
- 토글 가능 display property 9: Review state / Last activity / **Change type**(`Bugfix`/`Feature`/`Refactor`) / **Review guidance**(`Quick review`/`Standard review`/`Deep review`/`Review later`) / **Risk**(`Low`/`Medium`/`High`/`Unknown` — **"CodeRabbit 리뷰 후의 잔여 리스크"**) / Security risk(`Minimal`~`Critical`) / Issue severity(`High`/`Medium`/`Low`) / Blast radius(`Low`/`Medium`/`High`) / **Review effort**(`Low`/`Medium`/`High` — estimated review effort 유래. **hover하면 기저 백분율**)
  Security risk는 CodeRabbit Security 활성 조직에만 제공. 없으면 **Risk가 기본 표시**
- 항상 표시: 리포·번호·제목·작성자·age / **Priority** / **Priority reasoning**(길면 축약, `Show full priority reason`으로 확장) / **Next action** / GitHub Actions 체크 상태 / **Diff size**(`+120`/`−45`) / Reviewers(최대 3 아바타 + `+N`)
- Review state 3: `Approved`/`Changes requested`/`Review required`. hover하면 라벨 뒤 리뷰 수. **승인이 최신 커밋을 커버하지 않으면 stale 라벨 대신 라벨을 표시하지 않는다**
- Check status 6: `Passed`/`Failed`/`In progress`/`Neutral`/`No checks`/`Check status not loaded`. **"실패가 진행 중 작업보다 우선한다"**
  **⚠️ 중요 경고**: "보이는 실패는 신뢰할 수 있는 증거다. 실패의 부재는 더 약하다 — 체크 목록이 절단되거나 로딩 중 타임아웃될 수 있고, **카드는 '모든 체크 통과'와 '읽을 수 있었던 만큼의 체크가 통과'를 구분하지 않는다**. 녹색 지표로 머지하기 전에 provider에서 확인하라"
- **충돌 배지는 따로 없다** — next action으로 본다(`Fix merge conflicts`=실제 충돌 / `Refresh branch`=뒤처짐만)
- `Untracked` = 리뷰 컨텍스트 없음. 큐에 나타나고 액션 가능하나 **리뷰 신호·가이던스·계산된 priority가 없다**
- **⭐ 신호 freshness — 새 푸시 시**: Change type·issue severity·blast radius·security risk는 **재리뷰까지 숨김**. **Review effort·risk·review guidance는 유지**("변경 전체를 기술하므로 푸시를 견딘다"). Review state는 provider 반영
  "카드는 freshness 타임스탬프 하나를 갖지만 필드는 서로 다른 소스에서 다른 시점에 도착한다. 최근 타임스탬프는 **무언가가** 최근 갱신됐다는 뜻이며 모든 필드가 그렇다는 뜻이 아니다"
- Review seat 필요: 리뷰 시작 / PR 닫기 / 리뷰어 요청·제거·재요청 / **수동 priority 설정**. 불필요: 브라우즈·필터·그룹·뷰 저장 / 모든 신호 읽기 / **safe-close 권고 dismiss 또는 잘못됐다고 신고**
- provider 쓰기 액션은 **내 GitHub 권한으로 내 이름으로** 실행 — 공유 봇 신원을 쓰지 않는다. GitHub에서 허용되지 않는 액션은 Triage에서도 거부
- 기본 뷰 **Requires my action**(내가 작성 + 내가 리뷰 중), 또는 `All PRs`
- 큐는 **내 GitHub 계정이 접근할 수 있는 리포**로 스코프. 아카이브 리포 제외

## ⭐ triage/prioritization.md — 정정 N: **우선순위 알고리즘이 문서화되어 있다**
핵심 원칙: **"mechanical state가 next action을 결정하고, value가 priority를 결정한다."**
**"Blockers do not raise priority"** — 실패 체크·머지 충돌·draft·base보다 뒤처진 브랜치·미해결 리뷰 스레드·stale 승인은 **next action을 형성하고 PR을 un-mergeable하게 만들지만 urgent하게 만들지는 않는다.** "빨간 체크가 달린 사소한 의존성 범프가 리뷰어를 기다리는 고객 대면 수정보다 위에 있어서는 안 된다"

**priority 입력 6**
| 입력 | 기여 |
|---|---|
| **Value of the change** | 고객 영향, issue severity, 전략적 중요도 |
| **Review effort** | **단위 노력당 가치가 높은 것을 선호** — 같은 가치면 작은 변경이 큰 변경보다 위 |
| **Momentum** | 작성자·리뷰어의 최근 **사람** 활동. **봇 활동은 momentum으로 카운트되지 않는다** |
| **Risk** | 잔여 리스크, 보안 아키텍처 리스크, 변경의 도달 범위 |
| **Relationships** | 다른 PR이 이것 뒤에 막혀 있는지, 다른 것을 중복·대체하는지, 스택에서의 위치 |
| **Confidence** | **증거가 실제로 얼마나 있는지.** 누락·구식 신호는 추측하지 않고 드롭하며, 랭킹을 발명하는 대신 confidence를 낮춘다 |

랭킹은 **비교적(comparative)** — 고정 기준 대비 점수가 아니라 열린 큐 전체에 대한 배치.
**숫자 점수는 노출하지 않는다** — "레벨이 인터페이스이고 그 뒤의 숫자는 아니며, 랭킹 모델이 개선되면서 바뀌기 때문에 의도적으로 문서화하지 않는다"

**priority reasoning 선택 우선순위 4단계** (가장 구체적인 것을 고른다)
1. **비교적 설명** — 왜 다른 것들 대비 이 위치인가. **"체크가 실패했다, 리베이스가 필요하다"처럼 mechanics만 재진술하는 설명은 거부한다** (그건 next action이지 priority가 아니다)
2. **CodeRabbit 리뷰 요약** — **최신 reviewable 커밋을 커버할 때만 사용.** 오래된 커밋을 기술하는 요약은 절대 이유로 표시하지 않는다
3. 신호별 문장 — 예: release-blocking이다, 리뷰 노력 대비 가치가 높다
4. next action 텍스트 — 더 구체적인 것이 없을 때 폴백

**close candidate 지명 조건 3** (낮은 우선순위가 아니라 **다른 권고**): 다른 작업을 중복·대체하며 조용해짐 / 버려진 것처럼 보이고 막혀 있음(유의미한 사람 활동 없고 아무도 치우지 않는 장애물 존재) / **base가 너무 멀어져 변경이 더 이상 적용되지 않음**(많은 커밋 뒤처지고 작성 당시 가정이 바뀔 만큼 오래됨)
**지명하지 않는 것**: watched·pinned / 보안·인시던트 신호 보유 / release-critical / 알려진 높은 리스크. **"지명은 설계상 보수적"**
**"Triage는 스스로 PR을 닫지 않는다. close candidate는 버튼이 옆에 달린 권고이며 누군가 눌러야 한다"**
응답 3: `Close PR` / **`Ignore close candidate`**(나에게만 park — close candidate로 남되 버튼을 잃고 내 Slack 다이제스트에서 사라짐. **다른 사람은 계속 본다.** `Undo close-candidate ignore`로 되돌림) / **`Mark not a close candidate`**(권고가 틀렸다고 알리고 나에게도 park)

**수동 priority**
- 설정한 priority가 **그룹화·필터·정렬 모든 곳에서 계산된 것을 이긴다.** 재평가되어도 계속 이김
- **계산된 priority는 그 아래에서 계속 유지된다** — "표시되는 것을 오버라이드하는 것이고 CodeRabbit의 결론을 지우는 것이 아니다"
- **Priority history**에 누가·언제·어떤 이유로 바꿨는지 기록
- **⚠️ 수동 priority는 지울 수 없다.** 다른 레벨로 바꿀 수는 있으나 **계산된 랭킹으로 되돌릴 방법이 없다 — 그 PR에 대한 일방향 결정**
- **수동 priority는 safe-close 권고를 dismiss한다** (중요하다고 말했으므로 닫기 제안을 멈춤)
- 보드가 열린 동안 다른 사람이 바꿨으면 저장이 실패하고 새로고침을 요구 — **보이지 않는 priority를 덮어쓰는 것에 대한 안전장치**

**priority가 바뀌는 시점**: 커밋 랜딩, 리뷰 도착, 체크 완료, 새 커밋 리뷰. **그리고 다른 PR이 머지될 때** — 기본 브랜치로 머지 후 Triage가 그 리포의 다른 열린 PR들을 재검사한다(일부는 이제 중복·대체됨, 일부는 base에서 유의미하게 drift, 나머지의 상대 순서도 변할 수 있음). **"건드리지 않은 PR이 아침에 다르게 랭크될 수 있다"**

## triage/actions.md
- provider 쓰기는 **내 GitHub 권한으로 내 이름으로** — 동료가 close·리뷰 요청에 내 이름을 본다. **"Triage는 내가 스스로 할 수 없는 일을 리포에 할 수 없다"**
- 액션은 **그 PR에서 가능할 때만 나타난다** — 고칠 게 있을 때만 repair, Triage가 나로서 닫을 수 있는 PR에만 close. 직접 액션 불가면 **`Open in GitHub`** 제공 → **"실패할 버튼만 남는 일이 없다"**
- `Start review`는 최신 reviewable 커밋 리뷰 요청. **리뷰가 이미 돌고 있으면 항목이 사라져 두 개를 큐에 넣을 수 없다.** 실행 후에는 같은 컨트롤이 `Retry review`가 된다
- **repair 3종은 카드 메뉴의 항목 하나로 현재 해당하는 것만 제공**: `Fix merge conflicts`(base와 충돌) / `Fix CI`(체크 실패) / `Auto Fix`(리뷰 피드백 미해결)
- **repair 라이프사이클 라벨**(PR을 열지 않고 진행을 알 수 있게): `Requesting fix…` → `Fixing CI…`/`Resolving conflicts…`/`Auto-fixing…` → `Fix requested`/`CI fix proposed`/`Conflicts resolved`/`Auto Fix proposed`/**`Manual CI fix required`**/**`Retry CI fix`**
- **체크 상세 패널**: 각 체크의 이름·보고한 앱·결과(`Successful`/`Failed`/`In progress`/`Skipped`)·소요 시간·provider 요약·GitHub 링크. **패널을 열면 카드가 아니라 라이브 결과를 fetch**하고, 하나라도 실행 중이면 **몇 초마다 갱신**하다가 전부 끝나거나 닫으면 중단. "카드 지표는 Triage의 저장된 뷰에서 오므로 지연될 수 있고, 패널은 열 때 provider를 읽는다"
- **⭐ 리뷰어 제안 근거 6단계 (강한 것 우선)** — ADR-0007의 `suggested_reviewers`에 직접 재사용 가능
  1. PR이 건드리는 경로의 **code owner**
  2. 이미 요청됐거나 이미 리뷰 중인 사람
  3. **같은 코드의 최근 기여자** — 최근성과 반복 작업에 가중
  4. 이 리포를 이전에 리뷰한 사람
  5. **이 작성자의 작업을 이전에 리뷰한 사람**
  6. CodeRabbit 설정에 명시된 리뷰어 + 관련 팀 멤버
  **"증거가 충분해야 카운트된다 — 오래된 커밋 하나로는 후보가 되지 않는다. 봇은 절대 제안되지 않고, 나 자신도 제안되지 않는다"**
- 검색은 **Triage가 증거를 가진 사람이 아니라 리포 접근 권한이 있는 누구나** 대상. 내 GitHub 권한을 쓰므로 GitHub에서 보이는 사람만 보인다
- 리뷰어 요청·철회·재요청은 **스테이징 없이 GitHub에 즉시** 반영
- `Close PR`은 **필수 코멘트**를 받는 확인 박스를 열고(예 "superseded by #4312") **코멘트를 게시한 뒤 닫는다**. **코멘트는 게시됐으나 close가 실패하면 그 코멘트를 보이게 유지하되 편집을 잠그고, 재시도 시 코멘트를 다시 게시하지 않는다**
- `Ping in Slack`: 리뷰어 선택·배정 없이 채널 또는 그룹 DM에 공유. PR 제목·링크 자동 포함. **"Slack message queued"는 요청이 전달을 위해 수락됐다는 확인이며 Slack이 받았다는 확인이 아니다**

## triage/views-and-filters.md + troubleshooting.md
- 4개 독립 컨트롤이 합성됨: **view**(어느 PR이 대상인지) → **filters/search**(좁히기) → **grouping/ordering**(배열) → **layout**(그리기). **saved view가 4개를 한꺼번에 캡처**
- 내장 뷰 3: **Requires my action**(내가 작성 + requested reviewer·reviewer·approver·changes requested. 기본 랜딩. **"authored by me" 별도 뷰는 의도적으로 없다** — 실무에서는 큐 하나를 원하므로 authoring과 reviewing의 합집합) / `All PRs` / `Safe to close`(내가 park하지 않은 close 권고)
- 뷰별로 자기 grouping·ordering·card property를 기억. Requires my action과 All PRs는 **Focus 레인 그룹 + 레인 내 priority 순**으로 시작, Safe to close는 **리포별 그룹 + 오래된 순**으로 시작
- 검색은 제목 + `owner/repository` + `#4312` 형태 참조를 매칭. **`Title` 필터는 제목만 substring 매칭**(리포명·번호 무시)하고 **`Exclude matching titles`가 Triage가 제공하는 유일한 제외 필터**
- 필터 축 9: Repository name / PR author / PR reviewers / Priority / **Review workflow**(`New changes, unreviewed by CodeRabbit`/`Awaiting human review`/`Action required by the author`/`Ready to merge`/`Other`) / Review guidance / Risk / Security risk / Change type
- **⚠️ 필터는 계정이 아니라 URL에 산다** → 필터된 큐는 **동료에게 붙여넣을 수 있는 링크**이고, 동시에 **나중에 돌아와도 복원되지 않는다**. 조합을 유지하려면 saved view
- grouping 7: Workflow / Priority / Security risk(+`No current Security review`) / Repository(**바쁜 순**) / Author(바쁜 순) / **Focus** / None. **sub-grouping으로 2차 분할**
- ordering 5축: Priority / Last activity / Created / PR number / Title (오름·내림)
- **grouping·ordering은 페이징 전에 큐 전체에 적용**된다 → 2페이지가 1페이지가 멈춘 곳에서 정확히 이어진다(슬라이스를 재정렬하지 않음)
- 섹션 접기 유지. **`Alt` 누르고 접으면 모든 섹션 한꺼번에**
- 레이아웃: **List**(1행/PR, 페이지당 100 — 랭킹을 내려 읽는 데 좋음) / **Board**(그룹당 컬럼, 컬럼당 20카드, 6컬럼으로 시작해 요청 시 더 로드 — 큐의 형태를 보는 데 좋음)
- **saved view는 개인용**(한 조직 내 나에게만, 팀 공유 안 됨). **50개, 이름 100자.** **정의를 저장하며 결과를 저장하지 않는다** — 다시 열면 현재 큐에 필터를 재실행
- **Team views**: 내가 속한 GitHub 팀. **그 팀이 requested reviewer인 PR로 스코프**(멤버가 관여한 모든 것이 아니라 **팀의 리뷰 백로그**). **`All PRs` 안에서만 동작.** 팀 멤버십은 내 GitHub 계정에서 읽고 주기적으로 갱신
- **⭐ Focus lanes 알고리즘 (문서화됨)**: `Now` = 랭크된 큐 상단에서 **작성자의 일일 capacity에 맞는 만큼**. `Next` = 그 이후 전부.
  **"capacity는 누구도 설정하지 않는다"** — Triage가 각 작성자의 최근 처리량을 측정한다: **최근 30일 머지된 PR이 담았던 review-complexity의 양**. 그 예산이 소진될 때까지 랭크 상단에서 `Now`를 채운다.
  **"하나가 맞지 않으면 그 이후 전부가 `Next`로 간다 — 기술적으로는 맞았을 더 작은 작업까지. 레인 경계는 랭킹 위의 선이며 knapsack이 아니다"**
  랭킹이 사람마다 다르므로 **같은 PR이 작성자에게는 `Now`, 리뷰어에게는 `Next`일 수 있다 — 의도된 것**
- **카드 자동 복구**: 카드가 렌더될 때 **화면에 있는 행에 대해 라이브 GitHub 상태를 조용히 다시 읽어 보정**한다. 탭으로 돌아오면 같은 복구가 **최대 10분에 한 번** 트리거. **지속 폴링도 refresh 버튼도 없다.** 스킵된 복구는 조용하다. 지금 당장 상태가 중요하면 **체크 패널을 열라**(열 때 provider를 읽는다)
- 빈 큐 상태 5종을 구분해 표시. **"Connect a repository to get started"가 버튼이 있는 유일한 빈 상태**
- Slack 실패 원인 7종을 이름으로 지목. **`Slack mapping couldn't be resolved safely`** = 그 리뷰어일 수 있는 Slack 계정이 둘 이상 → **"Triage는 추측하지 않는다"**. **다이제스트가 아예 없음 = 대기 중인 게 없었음. "Triage는 all-clear 메시지를 보내지 않는다"**
- **한도**: saved view 50/사람·조직, 이름 100자, 한 필터의 리포 선택 50, 작성자·리뷰어·프로젝트 선택 100, 검색·제목 텍스트 255자, list 페이지당 100 카드, board 그룹당 20 카드

## connections/* (Connections & Scopes 아키텍처)
- **connector** = 지원되는 서비스·연결 방법(Linear, Notion, Google Drive, 커스텀 MCP 서버). **connection** = 자격증명·설정을 포함한 connector의 구성된 인스턴스
- **같은 connector에 여러 connection 저장 가능**(Engineering Linear, Product Linear). 이름으로 구분
- Connections는 중앙에서 구성하되 **Review / Agent for Slack / Agent for Discord가 스코프를 각각 따로 관리**(각 제품이 리포·채널·대화 등 다른 컨텍스트에서 동작하므로)
- 테이블 라벨 4: Connection name / Connector / **Authentication type** / **Scope labels**(현재 이 connection을 쓰는 Review·Slack·Discord 스코프)
- **⭐ Base Scope**: "connection을 저장하면 스코프 선택에 사용 가능해진다. **해당 제품에 접근을 허용하는 Base Scope가 있어야 CodeRabbit이 사용할 수 있다**"
- direct connection(CodeRabbit 제공 가이드 통합) vs MCP connection. **제품 가용성이 연결 방법에 따라 다르다** — `Currently available in Review only` / `Currently available in Slack and Discord only` 표시. **direct냐 MCP냐가 어느 제품이 쓸 수 있는지를 결정하지 않는다**
- Review 전용 connection을 **자격증명 재입력 없이 Agent에도 활성화** 가능. 반복하면 중복 생성 대신 기존 Agent connection을 재사용
- GitLab SSO 워크스페이스: **선택된 GitLab 토큰이 각 Slack 스코프의 접근 경계를 정의.** 보이는 non-archived 최상위 그룹과 그 그룹·서브그룹의 리포를 발견. **개인 네임스페이스 프로젝트는 제외**(발견이 GitLab groups 엔드포인트에서 시작하므로). GitLab 그룹·리포는 **체크박스 없이 포함된 읽기 전용 컨텍스트로 표시**(GitHub은 개별 리포 선택). **GitLab 토큰에 보이는 프로젝트는 CodeRabbit Review가 설치되지 않아도 Agent 리포 컨텍스트에 들어갈 수 있다**
- 관리: Edit / **Reconnect**(OAuth 만료·provider 권한 변경 시) / **Remove from a scope**(저장된 connection을 삭제하지 않고 그 컨텍스트에서만 차단) / Delete
- 권한: 조직 관리자만 추가·편집·재연결·삭제. **billing-only 관리자는 connection·scope를 관리할 수 없다**

### MCP 서버 상세
- 설정 단계에 **툴 발견 후 CodeRabbit이 사용할 툴을 선택**하는 단계가 있다
- **`Re-authenticate`는 현재 토큰이 건강해도 사용 가능** — 만료 전에 새로 요구된 권한을 승인하기 위해. **API 키 연결에는 OAuth Re-authenticate 액션이 없다**
- **provider가 불완전한 권한 부여를 반환하면 CodeRabbit이 설정을 중단**하고 권한 메시지를 표시한다 — "요청한 콘텐츠를 읽을 수 없는 connection을 저장하지 않는다"
- **Atlassian MCP**: `https://mcp.atlassian.com/v1/mcp/authv2`. OAuth 요청 권한 7개 — `read:jira-work`, `search:confluence`, `read:confluence-user`, `read:page:confluence`, `read:space:confluence`, `read:comment:confluence`, `read:hierarchical-content:confluence`. 구 `/v1/mcp` 경로 연결은 자동 마이그레이션되지 않고 `Re-authenticate` 시 이동. **토큰 refresh로는 누락 권한을 추가할 수 없다**
- **Reverse tunnel 모드**: 공개 주소·인바운드 규칙 없는 MCP 서버에 도달. 네트워크 내부 커넥터가 CodeRabbit으로 **아웃바운드 dial**. 요구: HTTPS + origin이 워크스페이스의 기존 route 범위 내 / **Streamable HTTP와 SSE 전송은 되고 WebSocket은 안 됨** / route는 CodeRabbit이 프로비저닝(셀프서비스 아님). **route를 고르지 않고 URL을 입력하면 CodeRabbit이 활성 route와 매칭**. 매칭 없으면 `No active workspace connector route matches this MCP server.`로 저장 실패. **활성 MCP route가 하나도 없으면 Connection mode 컨트롤이 숨겨진다**
- **⭐ Usage guidance가 답해야 하는 3가지**: ① 여기 무엇이 저장돼 있나 ② CodeRabbit이 무엇을 찾아야 하나(코드리뷰에 관련된 것으로 범위 축소) ③ 어떻게 조직돼 있나(네이밍 관례·키 포맷·URL 패턴)
  guidance가 필요한 경우 4: 서버가 다양한 콘텐츠를 담음(엔지니어링 스펙+회의록+HR 정책+런북이 섞인 Notion) / 추측할 수 없는 내부 네이밍·프로젝트 키 / 툴 이름만으로 목적이 불분명한 자체 도구 / 자동 내비게이션 불가한 비표준 계층
- **⭐ URL 템플릿 플레이스홀더 (PR별로 자동 확장)**
  | 플레이스홀더 | 값 |
  |---|---|
  | `{repo}`, `{repo name}`, `{repository}` | 리포명 |
  | `{pr}`, `{pr number}` | PR 번호 |
  | `{mr}`, `{mr number}` | MR 번호(GitLab) |
  | `{workspace}`, `{owner}`, `{org}` | 조직·워크스페이스 |

## issues/enrichment.md — ⭐ 정확한 출력 마크다운 포맷
```markdown
## 🔗 Similar Issues
**Possible Duplicates**
- https://github.com/owner/repo/issues/42

## 🔗 Similar Issues
**Related Issues**
- https://github.com/owner/repo/issues/15

## 🔗 Related PRs
#123 - Fix authentication bug [merged]
#145 - Update auth flow [open]
#98 - Improve login error handling [closed]

## 👤 Suggested Assignees
- [@guritfaq](https://github.com/guritfaq)
```
- 5기능: 🔍 Duplicate Detection / 🔗 Similar Issues / 🔗 Related Pull Requests / 👤 Suggested Assignees / 🏷️ Smart Labeling
- **GitHub만.** 기본 활성. **공개·비공개 리포 모두 동작**하며 리포 접근 통제를 존중
- **관련 이슈·PR 탐색 방법**: "지식베이스에 대한 **의미 유사도 검색** — 이슈와 PR을 **벡터화 표현으로 인덱싱**(원본 이슈·PR로 역변환 불가)"
- **이슈를 편집하면**: 갱신된 내용을 재분석 → 새 관련 이슈·PR 검색 → enrichment 코멘트 갱신 → **라벨이 바뀌면 auto-planning 트리거**
- enrichment 포맷 자체는 표준화되어 커스터마이즈 불가. 커스터마이즈 가능한 것은 **auto-labeling의 라벨 카테고리**와 **어느 이슈가 플랜을 받을지(auto-planning)**
- 기본 라벨 지시문 예시 3: `bug`(런타임 오류·로직 오류·깨진 기능·리그레션·문서화된 동작과의 이탈) / `enhancement`(기능 요청·개선·성능 최적화·리팩터 제안·UI/UX) / `documentation`(누락 문서·구식 정보·불명확한 지시·API 문서·코드 예시·README)

## issues/creation.md
- **GitHub, GitLab, Jira, Linear** 4개 플랫폼에 이슈 생성. Git 기반은 추가 설정 없이 동작, **Jira·Linear는 통합 설정 필요**
- **Jira는 새 이슈 또는 기존 이슈의 sub-task 생성 가능**
- `chat.integrations.jira.issue_template`: 자유형식 문자열을 **Jira 에이전트 프롬프트에 추가**해 헤딩을 보존하고 순서를 유지하고 각 섹션을 요청·PR 컨텍스트로 채우도록 지시. 권장 내용은 **줄당 하나의 Markdown 헤딩, 최대 3,000자**(선택적으로 불릿·체크박스·고정 보일러플레이트). **⚠️ 설명 가이던스로 제한하라 — project·issue type·labels·assignee·커스텀 필드에 대한 직접 지시는 신뢰할 수 있는 제어 채널이 아니며 무시되거나 실수로 설명에 나타날 수 있다**
- 여러 플랫폼이 설정돼 있으면 **명시적으로 언급**("Create a Jira ticket for this")

## issues/planner + plan/* — CodeRabbit Plan
- **⭐ 신규 명령: `@coderabbitai plan`** (모든 이슈에서 온디맨드 플랜 생성) ← 내 명령 목록에 없었다
- 지원 트래커 5: GitHub, GitLab, Azure DevOps, **Jira, Linear**
- 진입 3경로: **웹앱**(`app.coderabbit.ai/plan/new` — 자유형식 텍스트 + 리포 선택 + Create plan) / **이슈 트래커**(`@coderabbitai plan` 또는 auto-planning) / **VS Code 확장**(Plans 탭 — 워크스페이스 파일 참조 가능)
- 입력: 이슈 / **PRD** / **디자인 스펙** / 자유형식 텍스트
- **⭐ Plan 구조 6 섹션**
  | 섹션 | 내용 |
  |---|---|
  | **Summary** | 구현 접근의 2~3문장 개요 |
  | **Research** | 프로젝트 지식을 활용한 심층 코드베이스 분석 — 관련 파일·패턴·의존성·프로젝트 특유 아키텍처 결정 식별 |
  | **Design Choices** | 계획 중 내린 결정 + **각각의 근거** |
  | **Phases** | 함께 해야 하는 작업의 논리적 덩어리 |
  | **Tasks** | 각 phase 내 개별 작업 |
  | **Agent Prompt** | **코딩 에이전트용 기계 판독 지시문 (phase별 + 통합)** |
- 조회·리파인: **GitHub·GitLab은 이슈에 코멘트로 전체 플랜 게시** → 플랜 코멘트에 답글로 리파인 / **Azure·Jira·Linear는 웹앱에서** 우측 chat 패널로 이터레이션
- **플랜 생성은 보통 5~10분**
- **모든 플랜 버전이 보존된다** — 무엇이·언제 계획됐고 왜 그렇게 결정됐는지 추적하는 감사 추적
- 핸드오프: agentic 프롬프트를 복사해 Claude Code/Cursor/Copilot에 붙여넣기 / **CodeRabbit IDE 확장으로 직접** / **GitHub·GitLab MCP 접근이 있는 에이전트에게 이슈를 가져와 플랜을 실행하라고 요청** / Coding Agent 접근 조직은 **적격 플랜을 코딩 태스크로 열어 승인하고 구현**
- 플랜의 가치 주장 5: 깊은 코드베이스 이해(에이전트는 보통 몇 개 파일만 본다) / **이슈 접근 — 담당 엔지니어가 모르는 관련 이슈까지 표면화** / 협업 리뷰 / 감사 추적 / **"정확하고 컨텍스트가 풍부한 플랜은 실행 단계에 더 빠르고 저렴한 모델을 쓸 수 있게 한다 — 어려운 사고가 이미 끝났으므로"**

## code/* — Coding Agent (🔷 로컬이 구조적으로 우위)
- **모든 실행은 "coding task"** — 조직 + 리포 + (PR 또는 브랜치)에 바인딩된 지속 작업 단위. 자기 페이지·주소·히스토리를 가짐
- 3가지 불변 속성: **자기 샌드박스에서 작업**(작업 사본에 손대지 않고 **전달까지 원격 리포를 건드리지 않는다**) / **제안하고 내가 결정**(기본은 제안된 패치 — 전달은 별개의 명시적 단계) / **내 자격증명으로 푸시하고 자기 커밋에 서명** — 내 브랜치 보호·권한이 그대로 적용되며 **결과 커밋의 author는 CodeRabbit**이라 `git log`에서 에이전트 작성 코드가 보인다
- **⭐ 멱등성**: 같은 요청을 두 번 보내도 두 태스크가 생기지 않는다. **조직 + 요청자 + 리포 + 요청 자체로 요청을 식별**하므로 재시도·더블클릭이 기존 태스크로 해석된다
- 라이프사이클 4: 요청(코드 직접 또는 **리뷰 가능한 플랜 먼저** 선택) → **turn 단위 실행**(turn = 하나의 지시에 대한 에이전트 1회 실행. 이후 보내는 모든 메시지가 또 다른 turn을 시작) → 플랜·패치 리뷰 → 전달(PR 브랜치 커밋 또는 새 브랜치+스택 PR). **turn이 과금 단위**
- **모드 2**: `Code`(기본 — 제안 패치) / `Plan`(사람이 승인할 버전관리된 구현 플랜. **승인되면 에이전트가 승인된 것을 정확히 구현**)
- 시작점 8: Coding Agent 앱 / Autofix / Finishing Touches / 머지 충돌 / Security Fix with AI / chat / **Change Stack(여러 finding을 하나의 태스크로 모을 수 있는 유일한 곳)** / 승인된 플랜
- **앱 composer**: 파일 멘션 / 첨부 / **음성 입력** / 슬래시 명령 `/plan` `/private` `/upload`. **요청은 65,536자 상한**
- 첨부 한도: **메시지당 최대 10개, 각 5,242,880 바이트(5 MiB), 저장 30일 보관.** 타입 — 이미지(PNG/JPEG/GIF/WebP) / 문서(PDF/Markdown/plain text/CSV) / 구조화(JSON/YAML/XML) / 소스(JavaScript/TypeScript)
- **자동 충돌 처리는 최대 500 충돌 파일**
- **first turn free 여부가 시작점별로 다르다**: 무료 — 보안 finding fix, Autofix, 머지 충돌 해결, finishing touches / 유료 — 앱, chat, 승인된 플랜, Change Stack
- 협업: **기본은 팀 전체 공개**(누구나 열어 진행·프롬프트·파일·활동 조회). `private`으로 표시하면 나만(직접 링크를 따라와도). **태스크 작성자만 변경 가능**하며 되돌릴 수 있음
- **태스크 상태 8군**: Queued/preparing · Running/revising · **Plan ready/patch ready** · Resolving conflicts/conflicts detected · **Completed/no file changes** · Failed/canceled/rejected · **Stale**(생성 당시 브랜치 컨텍스트와 더 이상 일치하지 않음)
- **활동 피드 8종**: Read / Search / Edit / **Command**(셸 명령과 결과) / Tool / **Web** / Task / Status. **재방문 시 최근 15분의 최대 200 이벤트를 리플레이**
- **라이브 diff**(작업 중 갱신) + **presence**(지금 누가 보고 있는지 — 두 사람이 반대 방향으로 조종하지 않게)
- 워크스페이스 검사: **Files**(에이전트가 작업하는 checkout 브라우즈 + 다음 메시지에서 파일 참조) / Command output / **Browser**(웹 인터페이스가 있으면 뷰어를 열어 직접 내비게이트. **뷰어 활동이 세션을 살려둔다**)
- 워크스페이스는 활성 동안 유지되고 **미사용 시 약 1주**, 스냅샷은 **30일 보관**
- 조종 4: **Steer**(실행 중 turn에 즉시 지시) / **Queue a message** / 큐 메시지 편집·삭제 / **Promote**(큐 메시지를 맨 앞으로)
- **태스크 생성 실패는 durable 태스크가 생기기 전에** 일어날 수 있다(권한·과금·리포 접근·디스패치 검사) → **태스크 페이지도 재시도할 것도 없다. 시작한 곳에서 다시 하라. 반쯤 만들어진 것은 없다**
- ⚠️ **이름 충돌 4가지**를 문서가 명시: Coding Agent(클라우드) ≠ 내가 돌리는 coding agent(Claude Code/Codex/Cursor/Devin) / Security의 Fix with AI(태스크 생성) ≠ **IDE 확장의 Fix with AI(로컬 에이전트에 넘기고 태스크를 만들지 않는다)** / CodeRabbit Agent(Slack·Discord) ≠ Coding Agent
- **코딩 태스크를 시작하지 않는 것 4**: IDE 확장 Fix with AI / **Slack·Discord의 어떤 액션도** / 이슈 트래커 티켓 직접(Issue Planner → 승인된 플랜 경로로만) / **리포의 파일** — "Coding Agent는 리포에 커밋된 지시문 파일이 아니라 coding environment에서 상시 설정을 가져온다"

## ⭐⭐ tools/* 62페이지 — 패리티에 가장 중요한 3가지 규칙

### ① 보편 스킵 규칙: **"이미 CI에서 돌고 있으면 스킵"**
거의 모든 툴 페이지에 반복된다: *"X is already running in **GitHub Actions, GitLab CI, CircleCI, or Azure Pipelines**"* → 스킵.
→ **중복 findings를 만들지 않기 위해 CI에서 이미 실행 중인 툴을 감지해 건너뛴다.** 내 ADR-0005에 없던 핵심 동작.
그 외 공통 스킵 조건: 설정에서 비활성 / **그 툴이 이해하는 확장자의 변경 파일이 없음** / 필요한 설정 파일 없음 / 필요한 프로젝트 구조 없음(예 Cargo.toml, Shopify theme 디렉터리) / 샌드박스 tools 이미지에 러너 없음

### ② 설정 해석: **프로젝트 설정이 있으면 그대로 쓰고, 없으면 profile 기반 설정을 생성**
"When a tool-specific configuration file is present, CodeRabbit uses it **as-is**. When no configuration file is found, most tools fall back to a **profile-based default configuration** so reviews still run without any setup."
- **툴은 리포가 이해할 수 있는 파일을 담을 때만 호출된다**(PHP 린터는 Java 프로젝트에서 안 돌고 Rust 린터는 Python에서 안 돈다) → **대부분 프로젝트는 툴 설정이 전혀 필요 없다**
- 거의 모든 툴이 기본 활성

### ③ **보안 정책 — 리포가 통제하는 실행 가능 코드를 절대 로드하지 않고, 그런 설정이 있으면 툴을 스킵한다**
ADR-0010의 공급망 우려에 대한 CodeRabbit의 답이 이것이다. 툴별 allow-list + fail-closed.
| 툴 | 정책 |
|---|---|
| **ESLint** | **npm/yarn/pnpm 설치 전에 설정 파일을 스캔**하고 **큐레이션된 allow-list 플러그인만 허용**. 설정의 `plugins` 배열·`extends: "plugin:..."`·`eslint-plugin-...` 언급에서 플러그인을 추출 → **allow-list 밖 플러그인이 하나라도 참조되면 그 실행에서 ESLint를 스킵**. allow-list는 8 카테고리로 문서에 전수 공개(`@typescript-eslint` `@stylistic` / `import` `import-x` `simple-import-sort` `unused-imports` `n` `node` / `react` `react-hooks` `react-native` `react-refresh` `jsx-a11y` `next` / `jest` `jest-dom` `vitest` `testing-library` `cypress` `playwright` `mocha` / `vue` `nuxt` `angular` `@angular-eslint` `@angular-eslint/template` `@nx` `svelte` `astro` `solid` `qwik` `turbo` `hydrogen` `storybook` / `sonarjs` `security` `unicorn` `promise` `regexp` `compat` `jsdoc` `deprecation` `lodash` `boundaries` `perfectionist` `eslint-comments` `e18e` / `prettier` `tailwindcss` / `mdx`) |
| **RuboCop** | 설정에 `inherit_from`·`inherit_gem`·안전하지 않은 `require`/`plugins`가 있으면 **스킵**. 허용 목록 15개(`rubocop`, `-performance`, `-rails`, `-rspec`, `-minitest`, `-rake`, `-sequel`, `-capybara`, `-factory_bot`, `-i18n`, `-packaging`, `-sorbet`, `-thread_safety`, `-graphql`, `standard`) |
| **Pylint** | 설정에 `init-hook`·`load-plugins`·`load_plugins`가 있으면 **스킵**("분석 전에 리포 통제 코드를 로드할 수 있으므로") |
| **golangci-lint** | 플러그인 금지. top-level `plugins`, allowlist 밖 built-in 린터의 비어있지 않은 `linters-settings`, 비어있지 않은 preset 번들 → 스킵. **설정 버전 검증 — "unsafe" 평가는 버전 `0`을 반환하고 fail-closed** |
| **Oxlint** | **비어있지 않은 `jsPlugins`**(top-level 또는 `overrides` 내부)이면 스킵. built-in `plugins` 설정은 계속 동작 |
| **React Doctor** | 실행 가능 설정 파일(`doctor.config.{ts,js,mjs,cjs,mts,cts}`) 미지원. 정적 설정이나 `package.json`의 `reactDoctor`에 비어있지 않은 `plugins`면 스킵. **dead-code 분석은 비활성** |
| **Biome** | JS 기반 플러그인·커스텀 Node 훅·`node_modules`로 해석되는 패키지 기반 `extends` 로드 안 함 |
| **SwiftLint** | 선언적 YAML + 명시적 소스 파일만. **설정의 `swiftlint_version`이 CodeRabbit 버전보다 크면 스킵** |
| **SQLFluff** | 리포 제공 Python 패키지·커스텀 플러그인·서드파티 dbt 어댑터·커스텀 템플레이터 미지원 |
| **Trivy** | 리포 통제 `--config`/`--policy`/`--template` 플래그 전달 안 함. 커스텀 Rego는 **OPA 샌드박스 VM**에서 평가 |
| **Vale** | 오프라인, 글로벌 설정 비활성. **`vale sync` 실행 안 함** → 패키지 선언이 스타일을 다운로드할 수 없다. `NLPEndpoint` 설정 미지원 |
| **OpenGrep** | 샌드박스 내 **네트워크 프록시 접근 없음**. 설정은 리포 로컬이어야 하고 **원격 설정 URL 미지원**. 스캔 대상을 escape해 **파일명이 CLI 옵션으로 해석되는 것을 방지** |
| **Betterleaks** | 한 번에 **escape된 로컬 파일 경로 하나**씩, 업데이트 비활성. **Git 히스토리를 스캔하지 않고 리포 코드·플러그인을 실행하지 않음** |
| **Brakeman** | built-in 체크만. **리포 제공 외부 체크와 Ruby 체크 번들은 로드하지 않음** |
| **SkillSpector** | **LLM 분석 비활성** — 정적 분석만 쓰고 LLM·네트워크 호출을 하지 않음. 후보 경로가 절대경로거나 `..`·`|`·개행·널바이트를 포함하면 스킵 |
| **Shopify Theme Check** | `shopify theme check`를 JSON 출력으로 호출. **theme 스크립트·플러그인을 실행하지 않는 경로** |

### ④ profile(chill/assertive)의 **툴별 정확한 룰 매핑** (전수 문서화됨 — 발췌)
| 툴 | Chill | Assertive |
|---|---|---|
| **Trivy** | `--severity CRITICAL,HIGH` | `--severity CRITICAL,HIGH,MEDIUM,LOW,UNKNOWN` |
| **OSV-Scanner** | `high`·`critical`만 | 전 severity |
| **PHPStan** | `level: default` 생성 설정에서 **level 3, findings를 error로** | **level 8, findings를 warning으로** |
| **PHPCS** | **완전 스킵** | 실행 |
| **PHPMD** | `unusedcode` 룰셋만 | `cleancode,codesize,controversial,design,naming,unusedcode` |
| **YAMLlint** | `relaxed` 룰셋 | `default` 룰셋 |
| **Flake8** | warning·convention 필터링, **error만** | 전부 |
| **Pylint** | warning·convention + `E0401`(import 불가) + `C0301`(라인 길이) 필터 | 전부 |
| **Luacheck** | error만 | error + warning |
| **Blinter** | style 억제 + **비-assertive에서는 warning도 억제** | |
| **Cppcheck** | `warning`/`style`/`information`/`portability`/`unusedFunction` 비활성 + severity가 warning·error인 것만 | `warning`/`style`/`information` 비활성, 카테고리 무관 전부 보고 |
| **Ruff** | F, B, S, BLE, T10, EXE, RUF, PLE, A + 선택된 pycodestyle error | + ANN ASYNC FBT C4 DTZ DJ ISC LOG G PIE PT FLY UP PLR SIM PERF RET ARG TRY PLW |
| **Biome** | correctness·suspicious·security·performance 집중 | + style·accessibility·complexity. **CSS 린팅은 Assertive에서만** |
| **RuboCop** | security + 확정 런타임 버그 | + 버그·deprecation·코드품질. **양 프로파일에서 `Naming`·`Style/StringLiterals`·`Layout/IndentationStyle` cop 필터** |
| **SwiftLint** | `force_cast`·`force_try` 비활성 | 활성 + 메모리관리·버그탐지 룰. 양쪽 모두 `strong_iboutlet`·`self_in_property_initialization`·`private_swiftui_state` 활성 |
| **oasdiff** | error 레벨 breaking change | warning + error |
| **React Doctor** | security + 확정 버그 | + performance·accessibility(React Doctor 기본 severity로). **maintainability·test-noise는 양쪽 비활성**. 9개 룰을 양쪽에서 비활성 |
| **SQLFluff** | 잘못된 결과·런타임 실패를 유발하는 좁은 룰셋(bare `UNION`, set 연산 컬럼 수 불일치, 암묵적 cross join, 중복 테이블 alias, `=`/`!=`로 `NULL` 비교) | 넓은 의미·구조 룰셋. **layout·capitalization·style-preference·고노이즈 reference 룰은 제외 유지** |
| **Squawk** | unsafe 마이그레이션·blocking lock·breaking 스키마 변경. schema-style 선호 제외 | + schema preference(identity 컬럼, timezone 있는 timestamp). **양쪽에서 `require-timeout-settings`·`syntax-error` 억제** |
| **HTMLHint** | `attr-lowercase`·`attr-value-double-quotes` 필터 | 전부 |
| **LanguageTool** | **`QB_NEW_EN*`**(실험적 "There might be a mistake here" — 오탐 다수) 필터 | **여전히 `QB_NEW_EN*`은 필터**하고 나머지 보고 |
| **detekt / Regal** | 적은 룰의 집중 설정 생성 | 더 포괄적인 설정 생성 |
| **Vale / SkillSpector** | **프로파일이 룰을 바꾸지 않음** | |

### ⑤ 툴 출력 포맷 — walkthrough의 **`Review details`** 아래 구조화 출력
```
ESLint
src/components/Button.tsx
12-12: 'React' must be in scope when using JSG
Add React import statement
(react/react-in-jsx-scope)
```
(툴명 / 파일경로 / `시작-끝: 메시지` / 권고 / `(룰 ID)`). **많은 툴이 1-click fix 제공**

### ⑥ GitHub Checks 한도 (수치)
초대형 로그: **1,048,576자(1 MiB) 초과 로그는 마지막 완전 라인 세그먼트만 분석** → 로그 끝에서 1 MiB 이상 떨어진 실패는 누락될 수 있고, **한도보다 긴 단일 라인 로그는 체크 상세를 아예 만들지 않는다**. 표시 체크 텍스트는 **65,535자 상한**. **출력 전에 시크릿 redaction은 여전히 실행된다**

### 기타 툴 개별 사실
- **Semgrep**: **8 MiB 이상 개별 파일은 스킵**
- **Infer(fbinfer)**: **기본 비활성**. Java 분석은 별도로 `enable_java`(기본 false)
- **SkillSpector**: 같은 디렉터리에서 여러 지원 파일이 바뀌면 **디렉터리를 한 번 스캔하고 변경 파일에만 findings를 귀속**

## getting-started/yaml-configuration.md — ⭐ 중요
- `.coderabbit.yaml`은 **리포 루트**에 있어야 한다
- **⭐ "리뷰 중인 feature 브랜치에 있는 설정이 자동 감지되어 그 리뷰에 사용된다"** ← base 브랜치가 아니다. (단 fork PR은 **target 브랜치 설정**을 쓴다 — review-commands 문서)
- UI 설정을 YAML로 이전하는 방법: **`@coderabbitai configuration`으로 해석된 설정을 YAML로 받아 복사**
- **shared configuration**(에어갭 셀프호스트): 공개 접근 가능한 **URL로 설정 파일 참조** 또는 **리뷰에 쓰는 같은 플랫폼 연결로 읽을 수 있는 설정 파일 참조**

## platforms/github-com.md
- GitHub App 권한 — **읽기 전용**: Actions, discussions, members, metadata, **merge queues** / **읽기·쓰기**: **Checks**, code, commit statuses, issues, pull requests
- checks 쓰기가 필요한 이유: **`CodeRabbit` check run을 게시**해 리뷰 상태를 보고하기 위해
- **⭐ merge queue 처리**: PR이 머지 큐에 들어가면 GitHub이 **합성 merge-group 커밋**을 만들고 **원 PR의 체크가 그 커밋으로 이어지지 않는다** → CodeRabbit이 그 커밋에 대해 체크를 게시해 **머지 큐가 막히지 않게 한다. 리뷰를 재실행하지는 않는다**
- 소스코드는 리뷰 후 보관하지 않음. **단 review caching이 켜져 있으면 예외**
- **CodeRabbit egress IP 3개**(조직 IP allow list용): `35.222.179.152/32`, `34.170.211.100/32`, `136.113.208.247/32`
- IP allow list로 막히면 **action-required 이메일**("CodeRabbit is intermittently unable to access your GitHub organization" / 액션 "Review IP allowlist") 발송, 복구되면 자동 복구 이메일
- GitHub Enterprise Cloud `*.ghe.com` 사용자는 **Self-Hosted GitHub 가이드**를 써야 함
- GitLab 그룹 설치는 **나중에 추가된 리포를 자동 커버**할 수 있다
- 셀프호스트는 **Enterprise 500+ 시트** 대상

## faq.md — ⭐ 정정 O: **"리뷰 1회를 소모하는 것"의 정확한 정의**
opening a PR / **draft를 ready로 표시**(auto-review 활성 시) / working 브랜치에 푸시(증분 auto-review 활성 시) / **force-push** / **rebase** / **GitHub 웹 UI에서 파일 편집** — **"working 브랜치에 대한 어떤 변경이든"**
→ ADR-0003의 `reviewKey` 설계가 이걸 흡수해야 한다(force-push·rebase를 patchId로 흡수하는 설계는 오히려 CodeRabbit보다 절약적)
- **"푸시가 리뷰보다 빨리 도착해 이전 리뷰가 피드백을 내기 전에 superseded된 PR을 플래그한다 — 그래도 전체 리뷰 단위 하나를 소모하고 플랜에 카운트된다"**
- **리뷰 한도는 개발자 신원별**. CI 봇·공유 서비스 계정·단일 코딩 에이전트 계정이 모든 PR을 열면 **조직 전체 리뷰 볼륨이 그 한 신원에 떨어지고 다른 시트는 안 쓰인다. 시트를 추가해도 바뀌지 않는다**
- **⭐ 모델**: "Your code is shared with **OpenAI and/or Anthropic** for reviewing purposes only" ← 다중 모델 확정
- 데이터 보관이 커버하는 것 4: 암호화된 코드·의존성 아카이브 캐싱 / **코드 인덱싱 — 코드의 벡터 표현 저장** / Learnings 같은 장기 리뷰 컨텍스트(옵트아웃 가능) / 완전한 데이터 격리. **"CodeRabbit은 고객 코드를 학습에 절대 쓰지 않는다 — 데이터 보관 활성 여부와 무관"**
- **Model output logging** 설정(비오픈소스 적격 조직, `Account > Settings`): **기본 off, 자동 옵트인 없음.** 활성 시 **비공개 리포 리뷰의 OpenAI·Anthropic 모델 출력과 추론이 지원 트러블슈팅 로그에 포함될 수 있다.** 프롬프트는 제외하고 학습에 쓰지 않음. 공개·오픈소스 리포의 기존 로깅 동작은 변경 없음. **저장 후 시작된 리뷰에만 적용**
- **⭐ 미발견 제품: CodeRabbit Reports** (내 대조표에 없었다)
  역할 = **프로젝트 매니저·커뮤니케이션 허브.** 접근 = **요약 전용, 코드 직접 접근 없음**
  기능: 최근 PR들의 포맷된 요약 생성 / **커스터마이즈 가능한 요약 프롬프트·템플릿** / 코드 상세 없는 고수준 개요 / 기존 코멘트·논의 읽고 요약 / **다채널 전달 — 이메일, Slack, Discord 웹훅, Microsoft Teams**. Essentials 이상
  대비: Code Reviews = 전체 코드 접근 + **셸 명령 실행 가능** + 전 툴체인 + chat
- 레이트리밋(참고): Essentials 5 PR리뷰/시간, Team 8, Advanced 10, Enterprise 12. Pro+에서 Team으로 승계된 기존 고객은 10 유지. 14일 Advanced 트라이얼은 개발자당 시간당 **10 PR·IDE·CLI 리뷰 + 챗 50 메시지**. **전부 rolling window** — 이전 사용이 밀려나면서 용량이 생긴다(한꺼번에 리셋 아님). Essentials·Team·Advanced의 **adaptive limit**은 rolling window가 과거 **24시간 또는 7일**일 수 있고 지속 활동은 추가 리뷰 간격을 점진적으로 벌린다
- 리뷰 절약 방법(문서 권장): `auto_pause_after_reviewed_commits`를 1~2로 / auto-review를 끄고 **ready-for-review 라벨로 opt-in** / WIP·생성 변경에 title 제외 / 수동 요청
- 플랜 경계: **Essentials**(=구 Pro) — PR 리뷰·docstring·autofix·내장 pre-merge check·통합·Knowledge base·분석 / **Team**(=구 Pro+) — + **Triage** + CodeRabbit Plan·이슈 플래닝·unit test 생성·simplify·머지 충돌 해결·pre/post-merge 액션 + 높은 레이트리밋·MCP·링크 리포 한도 / **Advanced** — + CodeRabbit Security 지속 PR 보안 리뷰(AI Deep Scan은 별도 사용량 과금)
- **CodeRabbit Agent(Slack·Discord)는 리뷰 플랜과 별도 과금** — **agent minutes**(각 실행의 실제 런타임)로 측정. 유료 리뷰 플랜이 Agent 사용을 포함하지 않고, Agent를 쓰려고 유료 리뷰 플랜이 필요하지도 않다
- 기본 브랜치 이름을 **자동 감지**(master, main, dev 등)

## ⭐ management/rate-limits.md — 리뷰 이벤트의 정확한 회계 + 안티패턴
**"CodeRabbit은 커밋이 아니라 푸시를 리뷰한다"** — 함께 푸시된 3커밋 = 1 이벤트, 하나씩 푸시한 같은 3커밋 = 3 이벤트. **"예상치 못한 소모의 최대 단일 원인이며 완전히 통제 가능하다"**

| 액션 | 소모 |
|---|---|
| PR 열림 | 1 |
| `commit`×3 → `push` | 1 |
| `commit`→`push` ×3 | **3** |
| **GitHub 웹 UI에서 파일 편집** | 1 (커밋+푸시가 한 액션) |
| **GitHub의 `Update branch` 또는 `Resolve conflicts` 버튼** | 1 (둘 다 새 커밋을 쓴다) |
| `@coderabbitai review` / `full review` | 각 1 |
| **force-push, rebase, reopen, draft→ready** | 1 |
| 레이트리밋된 푸시 | **0** |
| 크레딧으로 계속된 리뷰 | 0 (usage로 과금) |

절대 소모하지 않는 것: 푸시하지 않은 커밋 / **열린 PR이 없는 브랜치로의 푸시** / auto-review 컨트롤로 제외된 PR / 챗 메시지(별도 한도)

### ⭐ 안티패턴 — superseded review (Veriqo 설계에 직결)
**"CodeRabbit은 브랜치의 head를 리뷰한다. 리뷰가 실행 중인데 새 푸시가 랜딩하면 그 리뷰는 superseded되고 결과가 PR에 도달하지 않는다 — 그런데 리뷰 이벤트는 이미 카운트됐고 할당량은 이미 소모됐다."**
**"대부분 프로젝트에서 리뷰는 5분 이상 걸린다. 그 창 안에서 푸시하는 것은 더 빠른 리뷰가 아니라 버려지고 비용을 지불한 리뷰다."** 10분간 `commit-push`×3 = 3 리뷰 소모, 피드백 1개.
Review Usage 대시보드는 **`Since previous` 컬럼**에서 이 클러스터를 표시 — **PR에 5분 이하 간격의 이벤트가 3개 이상이면 플래그**하고 "마지막 푸시에 리뷰 1회로 대체할 수 있었다"고 알린다. **"타이밍만으로 탐지하며 커밋을 비교하지 않으므로 진짜 별개 변경의 연속과 같은 작업의 반복 푸시를 구분할 수 없다. 판정이 아니라 볼 계기로 취급하라"**

### 안티패턴 — WIP 브랜치 리뷰
"할당량이 읽히지도 않은 리뷰에 쓰이고, 정작 중요한 리뷰 — 완성된 브랜치에 대한 것 — 가 레이트리밋에 걸린다." 신호: **리뷰 이벤트가 길게 이어지는데 resolved 리뷰 코멘트가 거의 없는 PR**

### 레이트리밋될 때
- PR에 rate-limit 코멘트 + **"Review rate limited"라는 통과하는 체크**를 게시 — **"설계상 통과시켜 보호된 브랜치에서 머지를 막지 않는다"**. **코멘트가 리뷰가 돌지 않았다는 권위 있는 신호**. 이전에 승인된 PR은 승인을 유지
- **막힌 푸시는 리뷰를 소모하지 않고 다음 리뷰 가용 시점을 늦추지도 않는다** — 용량은 rolling window의 이전 리뷰로 제한되며 현재 푸시가 아니다
- adaptive 밴드가 플랜별로 문서화됨 (Essentials 5→4→3→2→1 / Team 8→6→4→2→1 / Advanced 10→8→4→2→1 / Enterprise 12→10→5→3→1). 7일 활동 기준. **"1 review/hour, one review at a time"**이 최하 밴드
- Enterprise adaptive 카운터는 **확정된 청구 주기 시작에 리셋**. 막힌 시도·전달 전 superseded된 리뷰·유료 continuation은 카운터를 올리지 않는다. **native Git PR/MR 리뷰만 카운트하고 CLI·IDE 리뷰는 아니다**

## 마지막 배치 — 잔여 페이지
### management/plans.md — ⭐ 파일 한도 (내 fileChangeLimit 설계에 직결)
**Files/review**: Free 150 / OSS — / Essentials **150** / Team **300** / Advanced **300** / Enterprise **300**
**"단일 리뷰에서 리뷰하는 최대 파일 수이며 시간당 한도가 아니다. path filter 제외 후에 센다."**
적격 GitHub 리뷰가 포함 파일 한도를 넘되 **300 파일 이하면 "Review on demand using usage pricing" 액션을 제공**할 수 있다. **300 파일 초과 리뷰는 usage pricing으로도 지원되지 않는다**
챗 한도: Free N/A / OSS 25 / Essentials 50 / Team 75 / Advanced·Enterprise 100 (시간당)
**공개 리포 중 별 10개 미만은 리뷰를 수동으로 트리거해야 한다** — status 코멘트의 `Trigger review` 또는 `@coderabbitai review`
가격: Essentials $24/dev/월(연간) 또는 $30(월납) / Team $48 또는 $60 / Advanced $90(월납 USD) / Enterprise 영업
Free 플랜은 **PR 요약만** — 코드 리뷰는 VS Code 확장과 CLI로만. 신규 조직은 **14일 Advanced 트라이얼**
OSS는 **Team 기능을 무료로**. OSS 리뷰는 **프로젝트의 커뮤니티·인기에 따라 변하는 별도 레이트리밋 티어**이며 **리포별로도 스코프**된다

### guides/data-export.md — ⭐ `estimated_review_minutes`가 별도로 존재
CSV 필드에 **`estimated_complexity`(1~5)** 와 **`estimated_review_minutes`(정수, 분)** 가 **둘 다** 있다 → estimated review effort는 1~5 점수와 분 추정치를 동시에 갖는다.
severity×6 + category×6의 posted/accepted 카운트가 전부 개별 필드. **severity·category 데이터는 2025-10-10 이후 리뷰만 가용**
`author_id`/`organization_id`/`repository_id`는 **이름이 바뀌어도 불변인 provider 숫자 ID** — 이름이 아니라 ID로 추적
CSV: UTF-8, ISO 8601 UTC, null은 빈 값. **최대 10,000행**(초과 시 절단 경고)

### management/reports/* + guides/custom-reports.md — CodeRabbit Reports
**자연어 프롬프트로 리포트의 모양과 내용을 정의**한다. 인터페이스가 예시 프롬프트를 제공하거나 직접 작성.
전달: **이메일 / Slack / Discord / Microsoft Teams**. 스케줄 또는 온디맨드. Essentials 이상

### self-hosted/* (🔷 Veriqo는 정의상 셀프호스트)
- **Enterprise 500+ 시트만.** 컨테이너 이미지로 배포
- 흐름: 에이전트와 Git 통합이 내 인프라에서 실행 → Git 플랫폼이 PR 이벤트를 에이전트에 보냄 → 에이전트가 리뷰·코멘트를 게시 → **에이전트가 리뷰 프롬프트·소스코드·관련 데이터를 내가 설정한 LLM 제공자로 보낸다**
- **"PR 오케스트레이션과 리뷰 결과는 내 환경에 머물고, 코드와 프롬프트 데이터는 LLM 제공자에 도달하기 위해서만 환경을 떠난다"** ← **Veriqo의 데이터 경계 서술과 정확히 동일한 구조**
- **Bring your own model** 지원
- 지원: GHES / GitLab self-managed / Azure DevOps / Bitbucket Data Center
- **Reverse Tunnel** — Git 플랫폼이 인바운드를 받을 수 없을 때 모든 연결을 내 네트워크에서 아웃바운드로 유지 (ADR-0002의 cloudflared 터널과 동일 개념)

### slack-agent / discord-agent (🔷 후순위)
- **agent minutes = 각 Agent 실행이 실제로 작동한 런타임.** 리뷰 구독과 **완전히 별도 과금**
- 지식 3계층: **Team knowledge**(조직 전역) / **Channel memory**(팀별 패턴·런북·관례) / **Thread memory**(현재 태스크)
- 자동화: **cadence 스케줄** 또는 **매칭되는 새 채널 메시지** 트리거 — 채널의 알림·공지를 감시해 트리거한 스레드에 응답
- 속성: Synchronous(스레드에 상주) / **Steerable**(작업 중간에 방향 전환·확장) / **Resumable**(중단, 기기 전환, 내일 복귀)
- Agent 과금은 **canonical billing subject**로 해석 — 지원 클라우드 provider는 워크스페이스, 없으면 조직 레벨 폴백. **그 subject에 연결된 Slack과 Discord가 하나의 Agent 유료 권한과 하나의 agent-minute 풀을 공유**

### ide/*
- VS Code / Cursor / Windsurf 등 **VS Code 확장을 지원하는 모든 에디터**
- **"유료 사용자는 IDE에서 PR 리뷰 기능 거의 전부를 얻는다. chat·docstrings·unit test 생성만 PR 리뷰 전용으로 남는다"**. "PR 리뷰와 IDE 리뷰는 같은 PR에서도 다를 수 있다"
- 주장: **"커밋 전에 잡아 PR 코멘트 노이즈를 80% 감소"**
- **Fix with AI 대상 에이전트 11종**: `Native`(기본) / `Claude Code` / `Claude Code Extension` / `Codex CLI` / `Clipboard` / `Cline` / `Devin` / `Roo` / `Kilo Code` / `Augment Code` / `OpenCode`
- **Auto Review Mode 3**: `Disabled` / **`Prompt`(기본 — 커밋마다 리뷰할지 묻는 다이얼로그)** / `Auto`
- **Auto Start Task**(기본 `true`) — 지원 에이전트가 자동으로 작업을 시작할지, 아니면 프롬프트를 준비한 상태로 열지
- Region `us`(기본)/`eu`, Self Hosted URL
- 리뷰 스코프 3: Review all changes / Review committed changes / Review uncommitted changes. base 브랜치 선택 가능
- 코멘트 관리 3: **Ignore**(에디터 뷰에서 제거) / **Collapse**(숨기되 지시 아이콘 유지) / **Restore**
- **"Send all review comments and context to your coding agent at once"** 기능

### api/* (❌ 대상 없음)
Enterprise API. Base URL + 인증. workspace API 토큰. 학습 CRUD·메트릭·리포트·역할·시트·보안 스캔 엔드포인트. **Learnings 쓰기는 조직당 분당 10요청 공유 한도**. user·workspace API 키는 Learnings 쓰기 가능, **legacy 조직 API 키와 agentic API 키는 불가**. workspace 키는 쓰기마다 조직 하나를 선택해야 함
