#!/bin/bash
# Compile pap-tailnet pour Linux et Windows (x86-64). Le secret OAuth est celui de x2-tailnet (même tailnet,
# même étiquette tag:x2player), lu dans ~/Downloads/typex-build/lobby/.tailnet-key, jamais dans le code source.
set -e
cd "$(dirname "$0")"
G=$HOME/Downloads/typex-build/go
export PATH=$G/bin:$PATH GOPATH=$HOME/Downloads/typex-build/gopath GOCACHE=$HOME/Downloads/typex-build/gocache GOTELEMETRY=off GOFLAGS=-mod=mod CGO_ENABLED=0
KEY=${X2_TAILNET_KEY:-$(cat $HOME/Downloads/typex-build/lobby/.tailnet-key 2>/dev/null || true)}
[ -n "$KEY" ] || { echo "secret OAuth manquant"; exit 1; }
mkdir -p dist
GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.authKey=$KEY" -o dist/pap-tailnet .
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.authKey=$KEY" -o dist/pap-tailnet.exe .
ls -la dist
