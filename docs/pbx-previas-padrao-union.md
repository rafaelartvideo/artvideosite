# Prévias de avisos padrão da Union

A prévia padrão é publicada uma vez pela central administrativa (perfil da organização operadora da plataforma). Não utiliza credenciais ou áudio personalizado de outra empresa.
A função `union-pbx-queue-preview` valida a assinatura antes de publicar no caminho reservado `standard/periodic_*.wav`.
A migration `20261231170000` limita a leitura às pessoas com acesso a telefonia e conserva o isolamento dos demais arquivos.

Após aplicar a migration e implantar a função, baixar o script de publicação da revisão aprovada e executar como root na VPS:

```sh
python3 /root/publish_queue_periodic_previews.py --profile ID_DA_ORGANIZACAO_UNION --standard
```

O script exige que o pacote de voz original verificado esteja instalado. Somente a chave do agente da organização operadora pode publicar a prévia padrão. Não reinicia a telefonia, não altera dialplan, SIP ou credenciais. O áudio específico da Artvideo continua no caminho privado e não é substituído. A sequência de avisos aceita dois tipos distintos somente quando o agente já dispõe do segundo arquivo; não inventa um áudio que não existe na central.
