# Prévias de avisos padrão da Union

A prévia padrão é publicada uma vez pela central administrativa (perfil da organização operadora da plataforma). Não utiliza credenciais ou áudio personalizado de outra empresa.
A função `union-pbx-queue-preview` valida a assinatura antes de publicar no caminho reservado `standard/periodic_*.wav`.
A migration `20261231170000` limita a leitura às pessoas com acesso a telefonia e conserva o isolamento dos demais arquivos.

Desde a versão 2.0.0 da VPS o próprio agente publica as prévias (ver [Catálogo central de áudios](pbx-catalogo-de-audios.md)); nenhum comando manual é necessário.

O script continua disponível para diagnóstico, como root na VPS, e resolve sozinho a organização principal ou isolada:

```sh
python3 /root/publish_queue_periodic_previews.py --profile ID_DA_ORGANIZACAO --standard
```

`--standard` publica a prévia padrão da Union e só é aceito com a chave do agente da organização operadora. O script não reinicia a telefonia nem altera dialplan, SIP ou credenciais. Os áudios próprios de cada empresa continuam no caminho privado. A sequência de avisos aceita dois tipos distintos somente quando o agente já dispõe do segundo arquivo; não inventa um áudio que não existe na central.
