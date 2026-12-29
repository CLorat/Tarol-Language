#!/usr/bin/env bash
# Builds the generated C# of an example against Tarol-Net (warnings are errors), checks its format and runs its tests.
#   eng/verify-net.sh <example> [feed]
# feed: a folder of Tarol*.nupkg (`dotnet pack Tarol.slnx -c Release -p:MinVerVersionOverride=<version> -o <feed>` in a
# Tarol-Net checkout), for environments without access to the GitHub Packages feed. Without it, nuget.config's feeds apply.
set -euo pipefail
example="$(cd "$1" && pwd)"
net="$example/net"
config="$net/nuget.config"
if [ "${2:-}" != "" ]; then
  feed="$(cd "$2" && pwd)"
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  cat > "$tmp/nuget.config" <<XML
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources><clear /><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /><add key="local" value="$feed" /></packageSources>
  <auditSources><clear /><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></auditSources>
  <packageSourceMapping>
    <packageSource key="local"><package pattern="Tarol" /><package pattern="Tarol.*" /></packageSource>
    <packageSource key="nuget.org"><package pattern="*" /></packageSource>
  </packageSourceMapping>
</configuration>
XML
  config="$tmp/nuget.config"
fi
cd "$net"
for proj in $(find . -name '*.csproj' -not -path '*/obj/*' | sort); do
  dotnet restore "$proj" --configfile "$config" -v q
done
for proj in $(find . -name '*.csproj' -not -path '*/obj/*' | sort); do
  dotnet build "$proj" --no-restore -v q -nologo -clp:NoSummary
done
# an application's CI runs this over the generated files too; after the build, as it needs the analyzers' and generators' output
for proj in $(find . -name '*.csproj' -not -path '*/obj/*' | sort); do
  dotnet format "$proj" --no-restore --verify-no-changes
done
for proj in $(find . -name '*.Tests.csproj' -not -path '*/obj/*' | sort); do
  dotnet test --project "$proj" --no-build
done
