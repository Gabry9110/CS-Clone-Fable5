#!/bin/sh
# CS-Clone launcher: installs dependencies on first run, then starts the server.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed (version 18+ required)." >&2
  echo "Install it from https://nodejs.org or your distro's package manager." >&2
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Installing dependencies (three, ws)..."
  npm install
fi
echo "Starting CS-Clone server on http://localhost:8087"
npm start
