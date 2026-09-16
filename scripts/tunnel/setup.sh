#!/usr/bin/env bash
#
# Veriqo 대시보드를 veriqo.example.com 으로 공개한다 (ADR-0002 named tunnel).
#
# 한 번만 돌리면 된다. 여러 번 돌려도 안전하다 — 이미 있는 것은 건너뛴다.
#
# 먼저 해야 할 것 (브라우저가 열리므로 사람이 직접):
#   cloudflared tunnel login
#
set -euo pipefail

TUNNEL_NAME=veriqo
HOSTNAME=veriqo.example.com
PORT=9920
CF_DIR="$HOME/.cloudflared"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASSWORD_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/veriqo/dashboard-password"

die() { printf '%s\n' "$*" >&2; exit 1; }

command -v cloudflared >/dev/null || die 'cloudflared 가 없다: brew install cloudflared'

# launchd 는 로그 디렉터리를 만들어 주지 않는다. 없으면 기동이 통째로 실패한다.
mkdir -p "$HOME/Library/Logs/veriqo"

# 1. 로그인 인증서. 이것 없이는 터널을 만들 수 없고, 로그인은 브라우저가 필요하다.
if [[ ! -f "$CF_DIR/cert.pem" ]]; then
  die "먼저 로그인해야 한다 (브라우저가 열린다):

  cloudflared tunnel login

example.com 을 고르면 $CF_DIR/cert.pem 이 생긴다. 그 뒤 이 스크립트를 다시 돌려라."
fi

# 2. 터널. 이름이 이미 있으면 그대로 쓴다 — 두 번 만들면 DNS 가 어느 쪽을 가리키는지 흐려진다.
if cloudflared tunnel list --output json | grep -q "\"name\":\"$TUNNEL_NAME\""; then
  echo "터널이 이미 있다: $TUNNEL_NAME"
else
  echo "터널을 만든다: $TUNNEL_NAME"
  cloudflared tunnel create "$TUNNEL_NAME"
fi

TUNNEL_ID="$(cloudflared tunnel list --output json \
  | python3 -c "import json,sys;print(next(t['id'] for t in json.load(sys.stdin) if t['name']=='$TUNNEL_NAME'))")"
[[ -n "$TUNNEL_ID" ]] || die "터널 id 를 읽지 못했다"
echo "터널 id: $TUNNEL_ID"

CREDENTIALS_FILE="$CF_DIR/$TUNNEL_ID.json"
[[ -f "$CREDENTIALS_FILE" ]] || die "자격증명 파일이 없다: $CREDENTIALS_FILE"

# 3. 설정. **기존 파일을 말없이 덮지 않는다** — 다른 터널이 얹혀 있을 수 있다.
if [[ -f "$CF_DIR/config.yml" ]]; then
  cp "$CF_DIR/config.yml" "$CF_DIR/config.yml.bak.$(date +%Y%m%d%H%M%S)"
  echo "기존 config.yml 을 백업했다"
fi
sed -e "s|__TUNNEL_ID__|$TUNNEL_ID|" -e "s|__CREDENTIALS_FILE__|$CREDENTIALS_FILE|" \
  "$REPO_DIR/scripts/tunnel/config.yml.template" > "$CF_DIR/config.yml"
echo "설정을 썼다: $CF_DIR/config.yml"

# 4. DNS. 이미 가리키고 있으면 cloudflared 가 알려 준다.
cloudflared tunnel route dns "$TUNNEL_NAME" "$HOSTNAME" 2>&1 | sed 's/^/  /' || true

# 5. 비밀번호. **없을 때만 만든다** — 있는 것을 갈아치우면 로그인이 조용히 깨진다.
if [[ -f "$PASSWORD_FILE" ]]; then
  echo "비밀번호 파일이 이미 있다: $PASSWORD_FILE"
else
  mkdir -p "$(dirname "$PASSWORD_FILE")"
  # 읽고 옮겨 적을 수 있는 형태로 낸다. 24자면 무차별 대입은 의미가 없다.
  LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 24 > "$PASSWORD_FILE"
  chmod 600 "$PASSWORD_FILE"
  echo "비밀번호를 만들었다: $PASSWORD_FILE (cat 으로 읽어라)"
fi
chmod 600 "$PASSWORD_FILE"

cat <<EOF

끝났다. 이제 상시 기동을 건다:

  cp $REPO_DIR/scripts/tunnel/*.plist ~/Library/LaunchAgents/
  launchctl load -w ~/Library/LaunchAgents/dev.veriqo.daemon.plist
  launchctl load -w ~/Library/LaunchAgents/dev.veriqo.cloudflared.plist

확인:
  curl -s http://127.0.0.1:$PORT/api/health
  open https://$HOSTNAME     # 사용자명은 아무거나, 비밀번호는 위 파일

비밀번호를 바꾸려면 파일을 고치고 데몬만 재시작한다:
  launchctl kickstart -k gui/\$(id -u)/dev.veriqo.daemon
EOF
