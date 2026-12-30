// Chaves PÚBLICAS que assinam as versões do PABX. Espelho de scripts/union-pbx-agent/release-keys.json
// (um teste exige que sejam iguais). A chave privada fica só no ambiente protegido de publicação.
export const PBX_RELEASE_KEYS: { keys: { id: string; public_key: string; slot?: string }[]; revoked: string[] } = {
  "keys": [
    {
      "id": "union-pbx-202612301707",
      "public_key": "TU64TmhVKUUDGR3bMqEj0se1wMcWvTHW/zQvD5RU7GM=",
      "slot": "principal"
    }
  ],
  "revoked": []
};
