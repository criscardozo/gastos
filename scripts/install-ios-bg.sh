#!/bin/zsh
# Install Gastos on the household's iPhone without holding the terminal.
#
# Called by the dotfiles' `upd` (Cristian, 30/11/2026: install on every `upd`,
# in the background so it never hangs it). `pnpm install:ios` takes a few
# minutes and renews the free team's 7-day signing, so running it on every
# update keeps the phone signed without anyone remembering to.
#
# Returns at once. Skips quietly when the phone is not reachable or another
# install is already running; the outcome arrives as a macOS notification and
# the full output in the log.

repo=${0:A:h:h}
log=$HOME/Library/Logs/gastos-install-ios.log
lock=${TMPDIR:-/tmp}/gastos-install-ios.lock
# Read from the same config install-ios.mjs uses, so there is one place that
# names the phone (Osaka; never Manhattan).
device=$(node -e 'console.log(require(process.argv[1]).iosDevice ?? "")' "$repo/scripts/project.json" 2>/dev/null)

if [[ -z $device ]]; then
  echo "Gastos: no iosDevice in scripts/project.json, not installing."
  exit 0
fi
# "available" as a whole word: devicectl also prints "unavailable" for a paired
# phone that is out of reach, and a bare grep matched that too, so every `upd`
# launched a multi-minute build that could only fail.
if ! xcrun devicectl list devices 2>/dev/null | grep -F "$device" \
    | grep -Eq '(^|[[:space:]])(available|connected)([[:space:]]|$)'; then
  echo "Gastos: the iPhone is not reachable, not installing this time."
  exit 0
fi
# mkdir is atomic: two `upd`s at once start one install, not two fighting over
# the provisioning profiles install-ios.mjs moves aside. The lock holds the
# installer's PID: a run killed by a shutdown or a logout never reaches its
# EXIT trap, and a lock nobody holds used to silence every later `upd` while
# the 7-day signing ran out.
if ! mkdir "$lock" 2>/dev/null; then
  holder=$(cat "$lock/pid" 2>/dev/null)
  if [[ -n $holder ]] && kill -0 "$holder" 2>/dev/null; then
    echo "Gastos: an install is already running (log: $log)."
    exit 0
  fi
  echo "Gastos: clearing a lock left by an install that died."
  rm -rf "$lock"
  mkdir "$lock" 2>/dev/null || { echo "Gastos: could not take the lock."; exit 0; }
fi

(
  trap 'rm -rf "$lock"' EXIT
  cd "$repo" || exit 1
  if pnpm install:ios >"$log" 2>&1; then
    msg=$(grep -m1 -oE "Vence en [0-9]+ días" "$log")
    osascript -e "display notification \"Instalada en el iPhone. ${msg:-}\" with title \"Gastos\"" 2>/dev/null
  else
    osascript -e "display notification \"No se pudo instalar. Ver ~/Library/Logs/gastos-install-ios.log\" with title \"Gastos\"" 2>/dev/null
  fi
) </dev/null >/dev/null 2>&1 &!
# $! from out here: inside a zsh subshell $$ is still this script's PID, which
# is gone a second later and would make the lock look abandoned.
echo $! >"$lock/pid"

echo "Gastos: installing on the iPhone in the background (log: $log)."
