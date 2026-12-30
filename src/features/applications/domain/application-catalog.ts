/** Only trusted, public Union World release endpoints are used. Never send CRM credentials. */
export const APPLICATION_REPOSITORY = "rafaelartvideo/artvideosite";
const releaseBase = "https://github.com/" + APPLICATION_REPOSITORY + "/releases/download/";
export type ApplicationDefinition = {
  id: string;
  name: string;
  description: string;
  platform: "Android" | "Windows" | "iOS";
  releaseTag: string;
  assetName: string;
  versionedAssetPattern: RegExp;
  /** Canal de pré-lançamento: release marcada como pré-lançamento no GitHub e aviso visível na tela. */
  preview?: { notice: string };
  requirements: readonly string[];
  tutorial: readonly { title: string; text: string }[];
  videos: readonly { title: string; url: string }[];
};
export const APPLICATION_CATALOG: readonly ApplicationDefinition[] = [
  {
    id: "union-motorista",
    name: "Union World",
    description: "Aplicativo corporativo do Union World. Hoje com o módulo Motorista: jornadas, coletas, entregas, evidências e rastreamento durante o atendimento em campo. Novos módulos chegam pelo mesmo aplicativo.",
    platform: "Android",
    releaseTag: "union-motorista-app",
    assetName: "UnionMotorista.apk",
    versionedAssetPattern: /^UnionMotorista-(\d+\.\d+\.\d+)-b(\d+)\.apk$/,
    requirements: [
      "Celular Android com GPS, câmera e conexão à internet para sincronização.",
      "Motorista cadastrado no CRM, com acesso pessoal. O GPS é do próprio aplicativo.",
    ],
    tutorial: [
      { title: "Configurar o motorista no CRM", text: "Em Ferramentas → Mapa de Campo → Motoristas, cadastre o motorista e monte a jornada. O rastreador do aplicativo é criado sozinho quando a jornada é iniciada; o app Traccar Client não é necessário." },
      { title: "Baixar e instalar", text: "No Android, toque em Baixar aplicativo ou leia o QR Code. Abra UnionMotorista.apk. Se o Android solicitar, permita temporariamente a instalação a partir do navegador de confiança e desative essa permissão depois de instalar." },
      { title: "Entrar no aplicativo", text: "Abra o Union World e entre com o mesmo usuário e senha do CRM. O módulo Motorista abre direto quando é o único liberado para você. Se não houver acesso, solicite a liberação ao gestor." },
      { title: "Conceder as permissões", text: "Autorize localização precisa, localização em segundo plano quando solicitada, notificações e câmera para registrar as evidências. Siga as orientações do próprio aplicativo." },
      { title: "Realizar uma jornada", text: "Abra a jornada atribuída, inicie o percurso e siga as paradas de coleta e entrega. Confirme diretamente a coleta ou entrega com a evidência solicitada. Em entrega com pagamento (versão 1.9.5 ou mais nova), informe a forma de pagamento, o valor recebido e anexe o comprovante. A coleta aguarda o recebimento na assistência." },
      { title: "Acompanhar os ganhos", text: "A partir da versão 1.10.0, Perfil → Meus ganhos mostra os valores previstos, apurados, aprovados e pagos, e o botão Financeiro da jornada detalha cada um. Cada motorista vê somente a própria remuneração. Operações criadas pela empresa sem Ordem de Serviço aparecem na jornada junto com as demais." },
      { title: "Encerrar e sincronizar", text: "Ao concluir ou cancelar a jornada, confira que o rastreamento foi encerrado e que as evidências foram sincronizadas. Se estiver sem internet, reconecte para enviar as pendências." },
      { title: "Atualizar o aplicativo", text: "Baixe a versão oficial mais recente e instale por cima da anterior. Não desinstale uma versão oficial para atualizar; aguarde o envio de evidências pendentes antes de iniciar a atualização." },
      { title: "Trocar da versão 1.6.0 ou anterior", text: "A versão 1.7.0 usa um identificador novo e instala como outro aplicativo. Antes de remover o antigo, encerre a jornada, fique conectado à internet e confira em Configurações que não há nada aguardando envio. Depois desinstale o antigo, instale o novo, entre novamente e autorize as permissões." },
    ],
    videos: [],
  },
  {
    id: "union-world-windows",
    name: "Union World para Windows",
    description: "Aplicativo para computadores Windows: vincula o computador à empresa e executa os agentes locais (impressão e monitoramento autorizado pela empresa: visualização de tela ao vivo, capturas periódicas e, nas versões novas, suporte remoto aceito no computador). Gerenciado em Ferramentas → Estações de trabalho.",
    platform: "Windows",
    releaseTag: "union-world-windows",
    assetName: "UnionWorld-Windows-Setup.exe",
    versionedAssetPattern: /^UnionWorld-Windows-(\d+\.\d+\.\d+)-b(\d+)\.exe$/,
    preview: { notice: "Pré-lançamento: o instalador ainda não tem assinatura digital de código (Authenticode) e a validação em computadores físicos e em redes diferentes ainda está pendente. As atualizações são verificadas por assinatura e SHA-256. O Windows pode exibir um aviso de segurança. Instale somente em computadores autorizados pela empresa." },
    requirements: [
      "Windows 10 (1809) ou Windows 11, 64 bits, com conexão à internet.",
      "Permissão para gerenciar Estações de trabalho no CRM para gerar o código de vínculo.",
    ],
    tutorial: [
      { title: "Gerar o código de vínculo", text: "No CRM, abra Ferramentas → Estações de trabalho → Vincular computador e copie o código. Ele vale por 15 minutos e só pode ser usado uma vez." },
      { title: "Baixar e instalar", text: "Baixe o instalador e execute-o no computador. A instalação é por usuário e não pede privilégios de administrador. Se o Windows SmartScreen avisar sobre editor desconhecido, confirme que o arquivo veio desta tela antes de continuar." },
      { title: "Vincular o computador", text: "Abra o Union World, escolha Vincular computador, cole o código e confirme. O computador recebe uma identidade própria; nenhuma senha de usuário é gravada." },
      { title: "Conferir o status", text: "Em Início, confira se o agente está conectado. No CRM, o computador aparece como Online em Estações de trabalho." },
      { title: "Monitoramento e privacidade", text: "Presença, inventário, visualização de tela, capturas e suporte remoto só funcionam se a empresa ativar cada recurso. O aviso na tela segue o modo escolhido pela empresa, e a transmissão pode ser encerrada no próprio computador. O suporte remoto, disponível nas versões novas, precisa ser aceito no computador a cada sessão. Não há captura do teclado local nem coleta de senhas." },
      { title: "Mecanismo de captura", text: "Em Estações de trabalho → Configurações → Transmissão, deixe em Automático. No Windows 11 a captura usa o Windows Graphics Capture sem a borda amarela, quando o Windows autoriza; no Windows 10 usa o DXGI, sem borda. Se um mecanismo falhar, o computador usa o próximo, e a janela ao vivo mostra qual está em uso." },
      { title: "Desvincular", text: "Para remover o computador, use Revogar em Estações de trabalho no CRM. A identidade local é descartada na próxima conexão." },
    ],
    videos: [],
  },
];
export function applicationDownloadUrl(app: ApplicationDefinition): string {
  return releaseBase + encodeURIComponent(app.releaseTag) + "/" + encodeURIComponent(app.assetName);
}
export function applicationReleaseUrl(app: ApplicationDefinition): string {
  return "https://github.com/" + APPLICATION_REPOSITORY + "/releases/tag/" + encodeURIComponent(app.releaseTag);
}
export type ApplicationVersion = { version: string; build: number; publishedAt: string; size: number };
export type ApplicationRelease = { current: ApplicationVersion; history: ApplicationVersion[]; downloadSize: number; notes: string[] };
/** Release notes of the current version: the `- item` lines of the release body published by the app pipeline. */
export function parseReleaseNotes(body: unknown): string[] {
  if (typeof body !== "string") return [];
  return body.split(/\r?\n/).map(line => /^\s*[-*]\s+(.*\S)\s*$/.exec(line)?.[1]).filter((item): item is string => !!item).slice(0, 12);
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function validAsset(asset: Record<string, unknown> | null): asset is Record<string, unknown> & {name: string; size: number; updated_at: string; label?: string} {
  return !!asset && typeof asset.name === "string" && asset.state === "uploaded" &&
    typeof asset.size === "number" && Number.isSafeInteger(asset.size) && asset.size > 0 &&
    typeof asset.updated_at === "string" && Number.isFinite(Date.parse(asset.updated_at));
}
/** The immutable versioned assets in the fixed official release are the published build history.
 * Do not invent a version from the source tree or trust URLs provided by a remote response. */
export function parseApplicationRelease(app: ApplicationDefinition, value: unknown): ApplicationRelease {
  const release = record(value);
  if (!release || release.tag_name !== app.releaseTag || release.draft !== false || release.prerelease !== Boolean(app.preview) || !Array.isArray(release.assets)) throw new Error("Release oficial indisponível.");
  const assets = release.assets.map(record).filter(validAsset);
  const stable = assets.find(asset => asset.name === app.assetName);
  const byBuild = new Map<number, ApplicationVersion>();
  for (const asset of assets) {
    const match = app.versionedAssetPattern.exec(asset.name);
    if (!match) continue;
    const build = Number(match[2]);
    if (!Number.isSafeInteger(build) || build <= 0) continue;
    const candidate = { version: match[1], build, publishedAt: asset.updated_at, size: asset.size };
    const previous = byBuild.get(build);
    if (!previous || Date.parse(candidate.publishedAt) > Date.parse(previous.publishedAt)) byBuild.set(build, candidate);
  }
  // Canais sem arquivo versionado (instalador Windows): a versão fica no rótulo do arquivo estável, publicado pelo pipeline.
  const label = stable && typeof stable.label === "string" ? /^(\d+\.\d+\.(\d+))$/.exec(stable.label) : null;
  if (!byBuild.size && stable && label && Number(label[2]) > 0) byBuild.set(Number(label[2]), { version: label[1], build: Number(label[2]), publishedAt: stable.updated_at, size: stable.size });
  const history = [...byBuild.values()].sort((a, b) => b.build - a.build);
  if (!stable || !history.length) throw new Error("Arquivos oficiais ainda indisponíveis.");
  return { current: history[0], history, downloadSize: stable.size, notes: parseReleaseNotes(release.body) };
}
export async function fetchApplicationRelease(app: ApplicationDefinition, signal?: AbortSignal): Promise<ApplicationRelease> {
  const response = await fetch("https://api.github.com/repos/" + APPLICATION_REPOSITORY + "/releases/tags/" + encodeURIComponent(app.releaseTag), {
    signal, credentials: "omit", headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error("Não foi possível consultar a versão publicada.");
  return parseApplicationRelease(app, await response.json());
}
