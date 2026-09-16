# 대시보드 외부 공개 — veriqo.example.com

로컬 데몬(`127.0.0.1:9920`)을 cloudflared named tunnel로 공개한다. 포트 포워딩도
공유기 설정도 없다 — 터널은 **아웃바운드 전용**이다 (ADR-0002).

## 왜 비밀번호인가

데몬에는 인증이 없다 (ADR-0012: "로컬 단일 사용자 전제에서 로그인은 순수 마찰").
`/api/session`은 GET이라 **아무나 CSRF 토큰을 받아간다** — 그 토큰은 인증이 아니다.
공개 주소를 그대로 열면 누구든 리뷰 내용·리포 경로·파일을 읽고, `POST /api/review`로
내 Claude 자격증명을 태울 수 있다.

그래서 `--public-url`을 주면 데몬이 **그 호스트로 들어온 요청에만** Basic 인증을
요구한다. 로컬 접속은 그대로 무마찰이다.

**Cloudflare가 TLS를 종단하므로 비밀번호는 Cloudflare 구간에서 평문이다.** 개인용
도구에서 감수한 트레이드오프고, 더 세게 잠그려면 Cloudflare Access를 앞에 둔다.

## 설치

```sh
cloudflared tunnel login          # 브라우저가 열린다. example.com 을 고른다
./scripts/tunnel/setup.sh         # 터널·DNS·설정·비밀번호를 만든다

cp scripts/tunnel/*.plist ~/Library/LaunchAgents/
launchctl load -w ~/Library/LaunchAgents/dev.veriqo.daemon.plist
launchctl load -w ~/Library/LaunchAgents/dev.veriqo.cloudflared.plist
```

비밀번호는 `~/.config/veriqo/dashboard-password`(0600)에 있다. `cat`으로 읽어
브라우저에 입력한다. 사용자명은 보지 않으므로 아무거나 넣어도 된다.

## 확인

```sh
curl -s http://127.0.0.1:9920/api/health          # 로컬 — 비번 없이 200
curl -s -o /dev/null -w '%{http_code}\n' \
  -H 'Host: veriqo.example.com' \
  http://127.0.0.1:9920/api/session                # 401 이어야 한다
open https://veriqo.example.com
```

## 운영

```sh
tail -f ~/Library/Logs/veriqo/daemon.log
tail -f ~/Library/Logs/veriqo/cloudflared.log

launchctl kickstart -k gui/$(id -u)/dev.veriqo.daemon       # 재시작
launchctl unload -w ~/Library/LaunchAgents/dev.veriqo.daemon.plist   # 중지
```

**코드를 고치면 `pnpm build`를 돌리고 데몬을 kickstart 해야 반영된다.** plist는
`packages/cli/dist/cli.js`를 직접 실행한다.

## 알아 둘 것

- **맥이 잠들면 대시보드도 죽는다.** launchd는 잠든 동안 아무것도 하지 않는다.
  상시로 두려면 `caffeinate -s` 또는 시스템 설정 > 배터리 > 잠자기 안 함.
- 비밀번호 실패가 1분에 10회를 넘으면 창이 끝날 때까지 **맞는 비밀번호도 거부한다.**
  공개 주소는 스캐너가 반드시 찾는다.
- 비밀번호를 바꾸면 파일만 고치고 데몬을 kickstart 한다. 터널은 건드릴 필요 없다.
- `--public-url`은 https만 받는다. 평문으로 열면 비밀번호가 그대로 흐른다.
