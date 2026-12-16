#!/bin/zsh
set -e
cd -- "${0:A:h}"
url=http://127.0.0.1:8765
python3 -m http.server 8765 --bind 127.0.0.1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for attempt in {1..30}; do
  kill -0 "$server_pid"
  if curl -fsS "$url/" >/dev/null 2>&1; then
    open "$url/"
    wait "$server_pid"
    exit
  fi
  sleep 0.2
done
print 'Не удалось открыть локальный сайт.'
exit 1
