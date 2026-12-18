---
name: pabx-telefonia
description: Use ao alterar o PABX e a telefonia do Union World: ramais, filas, URA, gravações, operadoras, troncos SIP, fluxos de chamada e o agente Python na VPS.
---

# PABX e Telefonia

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/PABX e Telefonia.md`.

**Código**
- Interface e regras: `src/features/telephony/` (aplicação: `outbound-dialing.ts`, `pbx-call-flows.ts`, `call-modes.ts`, `dtmf.ts`).
- Agente na VPS: `scripts/union-pbx-agent/` (`agent.py`, `call_flows.py`, `audit_universal_telephony.py`).
- Edge Functions: `union-pbx-agent`, `union-pbx-voice-bootstrap`, `union-pbx-contact-cards`, `union-pbx-queue-preview`, `union-pbx-recording-access`.
- Documentação: `docs/pbx-*.md`.

**Testes**
- Domínio: `npm run test:telephony`.
- Agente: `python3 -m unittest discover -s scripts/union-pbx-agent -p 'test_*.py'`.
- Os arquivos `test_*.sql` e `test_*_pg.sh` exigem banco de teste e não rodam no comando acima.

**Armadilhas**
- O roteamento universal está **desativado** na Union e na Artvideo. Não ativar sem autorização.
- Credenciais de telefonia ficam no Vault. Nunca no código nem no cofre.
- Não repetir o Dial automaticamente depois de iniciado.
- Não reiniciar o Asterisk com chamadas ativas.
