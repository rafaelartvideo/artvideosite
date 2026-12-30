#!/usr/bin/env bash
# Chave de publicação das versões do PABX. Rodar no Git Bash, na raiz do repositório, por quem administra o GitHub.
#
#   bash scripts/union-pbx-agent/setup-release-key.sh            # primeira chave
#   bash scripts/union-pbx-agent/setup-release-key.sh --rotate   # chave nova, sem tirar a atual
#
# Há dois segredos, "principal" (PBX_RELEASE_SIGNING_KEY) e "reserva" (PBX_RELEASE_SIGNING_KEY_NEXT). A troca
# grava no que NÃO guarda a chave mais nova, então trocas seguidas se alternam sem apagar a chave em uso.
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

# Espaço da chave mais nova ainda válida ("" quando não há chave).
newest="$("$python" -c 'import json,sys
d = json.load(open(sys.argv[1]))
valid = [k for k in d["keys"] if k["id"] not in d.get("revoked", [])]
print(valid[-1].get("slot", "principal") if valid else "")' "$keys" | tr -d '\r')"
if [[ "$mode" == --rotate ]]; then
  [[ -n "$newest" ]] || { echo "Não há chave atual; rode sem --rotate." >&2; exit 1; }
else
  [[ -z "$newest" ]] || { echo "Já existe chave. Para trocar, use --rotate." >&2; exit 1; }
fi
if [[ "$newest" == principal ]]; then slot=reserva; secret=PBX_RELEASE_SIGNING_KEY_NEXT
else slot=principal; secret=PBX_RELEASE_SIGNING_KEY; fi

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

"$python" - "$keys" "$mirror" "union-pbx-$(date +%Y%m%d%H%M)" "$public" "$slot" <<'PY'
import json, sys
keys_path, mirror_path, key_id, public, slot = sys.argv[1:6]
document = json.load(open(keys_path))
document['keys'].append({'id': key_id, 'public_key': public, 'slot': slot})
text = json.dumps(document, indent=2) + '\n'
open(keys_path, 'w', newline='\n').write(text)
source = open(mirror_path, encoding='utf-8').read()
start = source.index('= {') + 2
open(mirror_path, 'w', encoding='utf-8', newline='\n').write(source[:start] + text.rstrip('\n') + ';\n')
print('Chave pública registrada: ' + key_id)
PY
echo "Segredo $secret gravado no ambiente $environment (espaço de chave: $slot)."
echo "Agora: faça commit de $keys e $mirror (só contêm a chave pública) e publique a função union-pbx-release."
