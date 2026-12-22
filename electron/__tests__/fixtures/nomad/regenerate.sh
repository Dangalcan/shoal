#!/usr/bin/env bash
# Writes again what Nomad makes of every job file in this folder:
#
#   <name>.json          nomad job run -output   (no server involved)
#   <name>.inspect.json  nomad job inspect       (after a server took the job)
#
# Needs the `nomad` binary on the PATH (Linux or macOS). It starts a
# development agent on 127.0.0.1, registers the jobs in it (nothing runs:
# the agent has no node that fits them) and stops it. The files in git were
# written by Nomad 2.1.1; run the tests afterwards and review what changed.
set -euo pipefail
cd "$(dirname "$0")"

for job in *.nomad.hcl; do
  nomad job run -output "$job" > "${job%.nomad.hcl}.json"
done

data=$(mktemp -d)
nomad agent -dev -data-dir="$data" > "$data/agent.log" 2>&1 &
agent=$!
trap 'kill "$agent" 2> /dev/null; wait "$agent" 2> /dev/null; rm -rf "$data"' EXIT
for _ in $(seq 1 60); do
  nomad job status > /dev/null 2>&1 && break
  sleep 1
done

for job in *.nomad.hcl; do
  name=${job%.nomad.hcl}
  namespace=$(sed -n 's/^ *namespace *= *"\(.*\)"/\1/p' "$job" | head -n 1)
  if [ -n "$namespace" ]; then nomad namespace apply "$namespace" > /dev/null; fi
  nomad job run -detach "$job" > /dev/null
  id=$(sed -n 's/^job *"\(.*\)" *{/\1/p' "$job" | head -n 1)
  nomad job inspect -namespace "${namespace:-default}" "$id" > "$name.inspect.json"
  echo "$name"
done
