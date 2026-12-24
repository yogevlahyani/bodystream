#!/bin/sh
# Makes the key that signs the phone app's releases. Run it once, on your own computer.
# With GitHub's gh command signed in, it also puts the key in this repo's secrets.
# Given a folder, it only writes the key there.
set -eu
umask 077

out="${1:-$HOME/bodystream-signing-key}"
if [ -e "$out" ]; then
  echo "$out is already there. Phones only take updates signed with the first key, so keep it." >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

PASS=$(openssl rand -hex 24)
export PASS
openssl req -x509 -newkey rsa:4096 -sha256 -days 10950 -nodes -subj "/CN=bodystream" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
openssl pkcs12 -export -name bodystream -inkey "$work/key.pem" -in "$work/cert.pem" \
  -passout env:PASS -out "$work/key.p12"

mkdir "$out"
openssl base64 -A -in "$work/key.p12" >"$out/RELEASE_KEY"
printf %s "$PASS" >"$out/RELEASE_KEY_PASSWORD"

if [ -z "${1:-}" ] && gh auth status >/dev/null 2>&1; then
  gh secret set RELEASE_KEY <"$out/RELEASE_KEY"
  gh secret set RELEASE_KEY_PASSWORD <"$out/RELEASE_KEY_PASSWORD"
else
  echo "Add the two files in $out as repo secrets on GitHub, named after the files:"
  echo "Settings, Secrets and variables, Actions, New repository secret."
fi
echo "Keep a copy of both files from $out in your password manager, then delete the folder."
echo "If the key is lost, every phone has to remove the app and install it again."
