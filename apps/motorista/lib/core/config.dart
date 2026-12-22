/// Configuração injetada na compilação (`--dart-define-from-file=build-config.json`).
const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
const supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

/// Ingestão de posições: a mesma Edge Function que recebe o Traccar Client (protocolo OsmAnd).
const traccarIngestUrl = '$supabaseUrl/functions/v1/field-tracking-traccar';

/// Publicação das versões do aplicativo (mesmo padrão do agente de impressão do CRM).
const releaseRepository = 'rafaelartvideo/artvideosite';
const releaseTag = 'union-motorista-app';
const apkDownloadUrl =
    'https://github.com/$releaseRepository/releases/download/$releaseTag/UnionMotorista.apk';
const updateManifestUrl =
    'https://github.com/$releaseRepository/releases/download/$releaseTag/latest.json';

/// Intervalos de atualização com o app aberto.
const snapshotPollInterval = Duration(seconds: 30);
const outboxRetryInterval = Duration(seconds: 20);
