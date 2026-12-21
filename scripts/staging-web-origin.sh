#!/usr/bin/env bash
# Run after kamal-deploy-setup on an ephemeral GitHub-hosted runner.
# Keep the real origin for TLS, OAuth and cookies in every browser/API context.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_KIND:-} == github-hosted ]] || {
  echo "Only configure routing on a disposable GitHub-hosted runner" >&2
  exit 1
}

# Only this host resolves to the loopback alias. The runner and its routing
# disappear together. A dead tunnel must fail the job, never fall back to Access.
ssh -fNT -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 \
  -o ServerAliveCountMax=3 -L 127.0.0.2:18443:127.0.0.1:443 nadeshiko
sudo iptables -t nat -I OUTPUT 1 -p tcp -d 127.0.0.2 --dport 443 -j DNAT --to-destination 127.0.0.2:18443
echo '127.0.0.2 stg.nadeshiko.co' | sudo tee -a /etc/hosts >/dev/null
curl -fsS --max-time 15 --retry 2 https://stg.nadeshiko.co/up |
  jq -e '.status == "ok" and (.releaseSha | length > 0)' >/dev/null
