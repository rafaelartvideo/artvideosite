# Aplicativos do Union World

A central de distribuição fica em **Aplicativos** no menu lateral (`/admin/aplicativos`). O acesso é controlado por `applications.view` em Funções e Permissões. É uma permissão transversal para acesso ao catálogo de instaladores públicos, sem conceder nenhuma autorização operacional no app. A migration concede acesso inicial às funções que já consultam/compartilham localização ou administram a central de impressão; as permissões individuais permanecem independentes.

Para adicionar outro aplicativo, acrescente sua definição em `src/features/applications/domain/application-catalog.ts`: URL de release fixa no repositório oficial, nome do instalador, padrão de arquivo versionado com número de versão/build, plataforma, requisitos, passos do tutorial e lista de vídeos. A interface usa esse catálogo e lê os assets publicados na API pública do GitHub, sem token ou dados do usuário. O download e QR são sempre do instalador estável; a consulta de versão pode falhar por rede ou limite da API, sem impedir o download. O histórico contém os builds versionados mantidos na release; não inventa notas de mudanças nem lista arquivos de piloto. Adicione os links dos tutoriais em vídeo quando forem publicados.

Union World (módulo Motorista; antes chamado Union Motorista, mesma release e mesmo instalador): consulte `apps/motorista/README.md` e o workflow `build-motorista-apk.yml`. O APK continua independente do deploy do CRM. O motorista precisa ter cadastro e rastreador vinculado pelo gestor antes de entrar. Teste o aplicativo em aparelho real antes de liberar o uso em campo.

## Publicação, atualização e novidades (Union World)

- O pipeline `build-motorista-apk.yml` publica `UnionMotorista.apk`, `UnionMotorista-<versão>-b<build>.apk`, `SHA256SUMS.txt` e `latest.json` (v2) na release fixa `union-motorista-app`. O `latest.json` traz versão, build, tamanho, data, novidades, histórico e a política de atualização obrigatória; clientes antigos continuam lendo `version`, `build`, `url`, `sha256` e `notes`.
- As novidades vêm de `apps/motorista/CHANGELOG.md` (seção `## <versão do pubspec>`). O texto da release leva os mesmos itens e o CRM os mostra em "Histórico de versões" como "Novidades da versão atual".
- Atualização obrigatória só por incompatibilidade crítica ou segurança: workflow manual com `somente_politica` (altera só a política do `latest.json` publicado) ou `update-policy.json` no commit da versão. O aplicativo nunca interrompe uma jornada ativa para instalar.
