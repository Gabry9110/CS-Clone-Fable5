#!/bin/sh
# CS-Clone launcher: installs dependencies on first run, then starts the server.
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then
  echo "Installing dependencies (three, ws)..."
  npm install
fi
echo "Starting CS-Clone server on http://localhost:8087"
npm start
