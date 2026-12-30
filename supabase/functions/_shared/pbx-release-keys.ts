// Chaves PÚBLICAS que assinam as versões do PABX. Espelho de scripts/union-pbx-agent/release-keys.json
// (um teste exige que sejam iguais). A chave privada fica só no ambiente protegido de publicação.
export const PBX_RELEASE_KEYS: { keys: { id: string; public_key: string; slot?: string }[]; revoked: string[] } = {
  "keys": [],
  "revoked": []
};
