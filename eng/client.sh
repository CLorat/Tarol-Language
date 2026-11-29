#!/usr/bin/env bash
# The chain to the browser for an example: its host writes the OpenAPI document, tarol-codegen (Tarol-Svelte) turns it into
# the typed client. Run after eng/verify-net.sh built the example.
#   eng/client.sh <example> <Tarol-Svelte checkout>
set -euo pipefail
example="$(cd "$1" && pwd)"
svelte="$(cd "$2" && pwd)"
host="$(find "$example/net" -maxdepth 2 -name '*.Host.csproj' | head -1)"
ASPNETCORE_ENVIRONMENT=Development dotnet run --project "$host" --no-build -- openapi "$example/ui/openapi.json"
npx tsx "$svelte/packages/tarol-codegen/src/cli.ts" "$example/ui/openapi.json" -o "$example/ui/src/lib/api.ts" --strict
