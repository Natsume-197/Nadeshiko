#!/usr/bin/env bash
# Makes a key for one environment to call our word model on Modal, and keeps it where that environment reads its secrets.
# Nothing is shown, and the key is good for nothing but calling the model. Run it again to replace a key.
#
#   bash modal/save-keys.sh local     # backend/.env
#   bash modal/save-keys.sh staging   # AWS, read by the next deploy
#   bash modal/save-keys.sh prod      # AWS, read by the next deploy
#
# Needs the model deployed (modal/README.md), `modal` signed in, and for AWS: aws sso login --sso-session nadeshiko
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=eu-north-1 AWS_PAGER=""

WHERE="${1:-}"
case "$WHERE" in
  local) [ -f .env ] || { echo "✗ There is no backend/.env"; exit 1; } ;;
  staging | prod)
    aws sts get-caller-identity --profile nadeshiko-admin >/dev/null 2>&1 ||
      { echo "✗ Sign in to AWS first: aws sso login --sso-session nadeshiko"; exit 1; } ;;
  *) echo "Say where: local, staging or prod"; exit 1 ;;
esac

MODAL="${MODAL:-$(command -v modal || echo "$HOME/Documentos/nadeshiko-backups/own-model/.venv/bin/modal")}"
[ -x "$MODAL" ] || { echo "✗ Modal's program is not here. Say where it is: MODAL=/path/to/modal bash $0 $WHERE"; exit 1; }

URL=$("$(dirname "$MODAL")/python" - <<'PY'
import modal
print(modal.Cls.from_name("nadeshiko-word-model", "Reader")().read.get_web_url())
PY
) || { echo "✗ The model is not deployed on Modal yet (modal/README.md)"; exit 1; }

MADE=$("$MODAL" workspace proxy-tokens create --name "nadeshiko-$WHERE" --json) ||
  { echo "✗ Modal did not make the key. Nothing saved."; exit 1; }
part() { python3 -c 'import json, sys; print(json.load(sys.stdin)[sys.argv[1]], end="")' "$1" <<<"$MADE"; }
KEY=$(part Modal-Key) && SECRET=$(part Modal-Secret) || { echo "✗ Modal answered something else. Nothing saved."; exit 1; }
# A new key opens no environment of Modal until it is allowed there, and the model answers it with a 401.
"$MODAL" workspace proxy-tokens allow "$KEY" "${MODAL_ENVIRONMENT:-main}" >/dev/null ||
  { echo "✗ Modal did not let the key call the model. Nothing saved. Delete nadeshiko-$WHERE in Modal and try again."; exit 1; }

save() {
  if [ "$WHERE" = local ]; then
    python3 -c '
import pathlib, re, sys
name, value, path = sys.argv[1], sys.stdin.read(), pathlib.Path(".env")
lines = [line for line in path.read_text(encoding="utf-8").splitlines() if not re.match(rf"{name}=", line)]
path.write_text("\n".join([*lines, f"{name}={value}"]) + "\n", encoding="utf-8")' "$1"
  else
    aws ssm put-parameter --profile nadeshiko-admin --name "/nadeshiko/$WHERE/$1" --type SecureString \
      --value file:///dev/stdin --overwrite >/dev/null
  fi
}
printf %s "$URL" | save WORD_MODEL_URL
printf %s "$KEY" | save WORD_MODEL_KEY
printf %s "$SECRET" | save WORD_MODEL_SECRET
unset MADE KEY SECRET

echo "✓ Saved for $WHERE. Nobody has seen the key, and it is not written anywhere else."
if [ "$WHERE" = local ]; then
  touch bin/dev.ts # `npm run dev` watches it, and starts again with the key
  echo "  The page of Words can read now. If the backend is not running, start it."
else
  echo "  The next deploy of $WHERE uses it."
fi
