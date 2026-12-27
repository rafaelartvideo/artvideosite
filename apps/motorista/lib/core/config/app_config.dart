/// Identidade e configuração central do aplicativo Union World.
///
/// Nome, pacote de distribuição e endereços de atualização ficam aqui; nenhuma outra parte do
/// código repete esses valores.
const appName = 'Union World';

/// Identificador do pacote Android (nunca muda: é o que permite atualizar por cima).
const appPackage = 'br.com.unionworld.motorista_union';

/// Configuração injetada na compilação (`--dart-define-from-file=build-config.json`).
const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
const supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

/// Ingestão de posições: a mesma Edge Function que recebe o Traccar Client (protocolo OsmAnd).
const traccarIngestUrl = '$supabaseUrl/functions/v1/field-tracking-traccar';

/// Publicação das versões do aplicativo (mesmo padrão do agente de impressão do CRM).
///
/// A release fixa, o nome do arquivo e o pacote Android são os mesmos do aplicativo já distribuído:
/// quem já o instalou atualiza por cima, e os links do CRM continuam válidos.
const releaseRepository = 'rafaelartvideo/artvideosite';
const releaseTag = 'union-motorista-app';
const apkAssetName = 'UnionMotorista.apk';
const apkDownloadUrl = 'https://github.com/$releaseRepository/releases/download/$releaseTag/$apkAssetName';
const updateManifestUrl = 'https://github.com/$releaseRepository/releases/download/$releaseTag/latest.json';

/// Intervalos de atualização com o app aberto.
const snapshotPollInterval = Duration(seconds: 30);
const outboxRetryInterval = Duration(seconds: 20);

/// Reconsulta de acesso (empresa, módulos, permissões, horário) com o app aberto.
const accessRecheckInterval = Duration(minutes: 5);
const accessResumeThrottle = Duration(seconds: 20);
