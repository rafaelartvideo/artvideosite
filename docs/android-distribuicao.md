# Distribuição do aplicativo Union World (Android)

Situação em 28/12/2026. As regras do Google mudam: confira os links antes de agir.

## Resumo

- Identificador definitivo: `br.com.unionworld.app`. Publicado na 1.8.0 (build 42) em 27/12/2026.
- Aviso do Google Play Protect: **visto no aparelho e não resolvido** (texto abaixo).
- Distribuição: APK direto (release `union-motorista-app`, CRM › Aplicativos e QR Code). Mesclar na `main` não
  publica: é preciso executar o workflow com **publicar**.

## Aviso registrado no aparelho (28/12/2026)

> "O app foi bloqueado para proteger seu dispositivo. O Play Protect nunca viu um app desse desenvolvedor. Ele pode
> não ser seguro."

O aviso fala de um desenvolvedor que o Play Protect ainda não conhece. **Não** é uma classificação do aplicativo
como malware. O guia do Google não traz essa frase em português; o texto mais próximo que ele descreve é o pedido de
análise de um aplicativo nunca visto, para o qual o próprio guia diz que o formulário de recurso não remove o aviso.
Nada no projeto desativa ou contorna o Play Protect, e o certificado oficial não muda.

O caminho oficial para o desenvolvedor passar a ser conhecido é a verificação descrita abaixo (ou a distribuição
pela Play). Nenhum dos dois garante, sozinho e de imediato, o fim do aviso.

## O que foi verificado no APK

| Item | Resultado |
|---|---|
| Assinatura | v2 válida, 1 assinante, certificado igual ao das versões publicadas |
| Certificado | autoassinado (normal no Android), RSA 4096, SHA-256, válido até 14/12/2056 |
| `targetSdk` | 36 (`minSdk` 24) |
| Depuração / tráfego sem criptografia / backup | desativados |
| SMS, leitura de notificações, acessibilidade | não solicita nenhuma |
| Bibliotecas nativas | só Flutter e suas pontes |
| SDKs relevantes | Traccar (GPS), Firebase Messaging, geolocator, image_picker |

Permissões declaradas, todas com função no aplicativo:

- GPS da jornada: localização precisa, aproximada e em segundo plano, serviço em primeiro plano, atividade física
  (detecção de movimento do SDK de rastreamento), ignorar otimização de bateria, manter o processador ativo.
- Avisos: notificações, recebimento de push.
- Operação: internet, estado da rede, iniciar após reiniciar.
- Atualizador próprio: instalar pacotes (`REQUEST_INSTALL_PACKAGES`).

## Aviso do Play Protect

Instalar fora da Play Store pode gerar aviso mesmo num aplicativo legítimo. O texto mostrado define o que fazer
([guia do Google](https://developers.google.com/android/play-protect/warning-dev-guidance)):

| Texto (em inglês no guia) | Significado | Ação |
|---|---|---|
| "Play Protect hasn't seen this app before" | aplicativo desconhecido; pede análise | tocar em analisar; é o esperado num APK novo |
| "This app is unknown to Play Protect... send it to Google" | pedido de envio para análise | enviar; recurso não remove este aviso |
| "Harmful app blocked" | classificado como nocivo | não insistir na instalação; abrir recurso |
| "This app can request access to sensitive data" | bloqueio por SMS, notificações ou acessibilidade | não se aplica: o APK não pede nenhuma delas |
| "Built for an older version of Android" | `targetSdk` antigo | não se aplica |

O português do aparelho pode ser diferente. Guarde uma captura da tela inteira do aviso.

`REQUEST_INSTALL_PACKAGES` e o rastreamento em segundo plano são comportamentos que ferramentas de segurança costumam
observar, mas o guia não os cita como causa de bloqueio. Não há prova de que provoquem o aviso, e removê-los quebraria o
atualizador ou o GPS.

### Recurso ao Google

[Formulário de recurso](https://support.google.com/googleplay/android-developer/contact/protectappeals): pede e-mail,
nome do pacote, SHA-256 do APK **enviado ao VirusTotal** e a justificativa. O Google não responde e a decisão é final.
Enviar o APK ao VirusTotal o compartilha com terceiros.

## Verificação de desenvolvedor do Android

Desde 30/09/2026 o Brasil exige desenvolvedor verificado **para instalações feitas por lojas participantes**. Segundo o
[FAQ](https://developer.android.com/developer-verification/guides/faq), a instalação direta do APK ainda não é afetada; o
Google anuncia expansão global em 2027. Registrar o aplicativo antes disso evita o bloqueio.

Há também uma conta de **distribuição limitada** (até 50 aparelhos, sem taxa e sem documento), criada para estudantes e
uso pessoal; para uma empresa, o caminho é a conta completa.

Registro fora da Play ([Android Developer Console](https://developer.android.com/developer-verification/guides/android-developer-console)):

1. Criar a conta de organização em <https://android.google.com/developerconsole> (taxa de US$ 25; exige número D-U-N-S,
   que pode levar até 28 dias, site verificado no Search Console e documentos da empresa).
2. Em **Packages**, informar `br.com.unionworld.app` e o SHA-256 do certificado de assinatura.
3. Comprovar a posse da chave enviando um APK assinado com o trecho que o console fornecer (vai na pasta `assets`).

Quem publica pela Play Console tem o pacote registrado por ela.

## Google Play Store (teste interno)

Caminho mais confiável para os funcionários: o aplicativo é instalado pela própria Play, sem o aviso de origem
desconhecida.

1. Criar a conta de organização na [Play Console](https://play.google.com/console) (US$ 25, verificação de identidade).
2. Criar o aplicativo com o pacote `br.com.unionworld.app`.
3. **Antes da primeira versão aberta ou de produção**, em Play App Signing, trocar a chave e escolher "Provide a copy of
   your app signing key", enviando a chave atual pela ferramenta PEPK
   ([ajuda](https://support.google.com/googleplay/android-developer/answer/9842756)). Sem isso o Google gera outra chave,
   e o APK da Play e o direto deixam de atualizar um ao outro.
4. Gerar um **AAB para a Play** (ainda não existe no projeto).
5. Teste interno: até 100 testadores por e-mail; cada um entra pelo link de adesão com a conta Google.

Antes de enviar à Play é preciso preparar uma variante própria:

- **Sem o atualizador interno e sem `REQUEST_INSTALL_PACKAGES`**: a
  [política](https://support.google.com/googleplay/android-developer/answer/9888379) proíbe o app de se atualizar fora
  da Play.
- Localização em segundo plano: declaração, vídeo curto e aviso destacado dentro do app
  ([regras](https://support.google.com/googleplay/android-developer/answer/9799150)). Testes internos podem não passar por
  revisão; produção passa.
- Revisar a elegibilidade de `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.

## Transição do aparelho que tem a 1.6.0

1. Encerrar a jornada aberta e conferir no Mapa de Campo que não há outra em andamento.
2. Com internet, abrir o app antigo até **Configurações** mostrar "Nada pendente de envio."
3. Conferir no mapa que a última posição está atualizada (as posições ainda na fila do SDK não aparecem no app).
4. Desinstalar o antigo, instalar o novo, entrar e autorizar as permissões.

## A cada publicação

- [ ] `flutter analyze` e `flutter test` aprovados e a versão com seção no `CHANGELOG.md`.
- [ ] Actions › Build Union World APK › executar na `main` com **publicar** (mesclar na `main` não publica).
- [ ] Conferir o `latest.json`, o SHA-256 do arquivo baixado e a tela CRM › Aplicativos.
- [ ] No aparelho: instalar por cima, login, permissões, jornada com GPS em segundo plano, fotos e envio sem internet.

## Pendências de distribuição

- Registrar a organização na verificação de desenvolvedor (depende do responsável: conta, D-U-N-S e taxa).
- Decidir entre seguir com o APK direto ou usar o teste interno da Play.
