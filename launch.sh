#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")"

if [[ ! -d node_modules ]]; then
  ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci
fi

if [[ ! -f dist/index.html || ! -f dist/echo-drill.png || ! -f dist-electron/main.js ||
      ! -f dist-electron/preload.js || ! -f dist-electron/tts/kokoroWorker.py ]] ||
   [[ -n "$(find src electron public index.html package.json package-lock.json tsconfig.json tsconfig.node.json vite.config.ts \
      -newer dist/index.html -print -quit)" ]]; then
  npm run build
fi

electron_bin="${ELECTRON_OVERRIDE_DIST_PATH:-$PWD/node_modules/electron/dist}/electron"
if [[ ! -x "$electron_bin" ]] && ! electron_bin="$(command -v electron)"; then
  printf 'Electron executable not found. Run npm rebuild electron and try again.\n' >&2
  exit 1
fi

exec "$electron_bin" . "$@"
