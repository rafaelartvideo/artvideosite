#!/usr/bin/env bash
# Chave de publicação das versões do PABX. Rodar no Git Bash, na raiz do repositório, por quem administra o GitHub.
#
#   bash scripts/union-pbx-agent/setup-release-key.sh            # primeira chave
#   bash scripts/union-pbx-agent/setup-release-key.sh --rotate   # chave nova, sem tirar a atual
#
# A chave privada é gerada numa pasta temporária, enviada direto ao segredo do ambiente "pbx-release" (com
# aprovação obrigatória) e apagada. Ela não é exibida nem fica no repositório. Só a chave pública é gravada.
set -euo pipefail
repo=rafaelartvideo/artvideosite
environment=pbx-release
keys=scripts/union-pbx-agent/release-keys.json
mirror=supabase/functions/_shared/pbx-release-keys.ts
mode="${1:-}"
[[ -z "$mode" || "$mode" == --rotate ]] || { echo "uso: $0 [--rotate]" >&2; exit 2; }
[[ -f "$keys" && -f "$mirror" ]] || { echo "Rode na raiz do repositório." >&2; exit 1; }
# No Windows, "python3" pode ser o atalho da Microsoft Store: vale o primeiro que de fato executa.
python=""
for candidate in python3 python; do
  if "$candidate" -c 'import json' >/dev/null 2>&1; then python="$candidate"; break; fi
done
for tool in openssl gh "${python:-python}"; do command -v "$tool" >/dev/null || { echo "Ferramenta ausente: $tool" >&2; exit 1; }; done
[[ -n "$python" ]] || { echo "Python não está funcionando." >&2; exit 1; }
gh auth status >/dev/null

count="$("$python" -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["keys"]))' "$keys")"
secret=PBX_RELEASE_SIGNING_KEY
if [[ "$mode" == --rotate ]]; then
  [[ "$count" -gt 0 ]] || { echo "Não há chave atual; rode sem --rotate." >&2; exit 1; }
  secret=PBX_RELEASE_SIGNING_KEY_NEXT
else
  [[ "$count" == 0 ]] || { echo "Já existe chave. Para trocar, use --rotate." >&2; exit 1; }
fi

umask 077
folder="$(mktemp -d)"
trap 'rm -rf "$folder"' EXIT
openssl genpkey -algorithm ED25519 -out "$folder/key.pem"
openssl pkey -in "$folder/key.pem" -pubout -outform DER -out "$folder/public.der"
public="$(tail -c 32 "$folder/public.der" | base64 | tr -d '\n')"

# Ambiente com aprovação do administrador e restrito à main.
reviewer="$(gh api user --jq .id)"
printf '{"reviewers":[{"type":"User","id":%s}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' "$reviewer" \
  | gh api -X PUT "repos/$repo/environments/$environment" --input - >/dev/null
gh api -X POST "repos/$repo/environments/$environment/deployment-branch-policies" -f name=main >/dev/null 2>&1 || true
gh secret set "$secret" --env "$environment" --repo "$repo" < "$folder/key.pem"

"$python" - "$keys" "$mirror" "union-pbx-$(date +%Y%m%d%H%M)" "$public" <<'PY'
import json, sys
keys_path, mirror_path, key_id, public = sys.argv[1:5]
document = json.load(open(keys_path))
document['keys'].append({'id': key_id, 'public_key': public})
text = json.dumps(document, indent=2) + '\n'
open(keys_path, 'w', newline='\n').write(text)
source = open(mirror_path, encoding='utf-8').read()
start = source.index('= {') + 2
open(mirror_path, 'w', encoding='utf-8', newline='\n').write(source[:start] + text.rstrip('\n') + ';\n')
print('Chave pública registrada: ' + key_id)
PY
echo "Segredo $secret gravado no ambiente $environment."
echo "Agora: faça commit de $keys e $mirror (só contêm a chave pública) e publique a função union-pbx-release."
