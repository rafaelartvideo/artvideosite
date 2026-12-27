#!/usr/bin/env node
// Monta o latest.json (v2) do aplicativo Union World a partir da versão recém-compilada, do
// latest.json já publicado (histórico e política) e do CHANGELOG. O aplicativo lê este arquivo
// no endereço estável da release fixa; clientes antigos continuam lendo os campos de topo
// (version, build, url, sha256, notes).
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const PACKAGE_ID = 'br.com.unionworld.app';
export const HISTORY_LIMIT = 20;

export function releaseUrl(repo, tag, file) {
  return `https://github.com/${repo}/releases/download/${tag}/${file}`;
}

export function versionedFile(version, build) {
  return `UnionMotorista-${version}-b${build}.apk`;
}

/** Itens (`- texto`) da seção `## <versão>` do CHANGELOG. Vazio se a seção não existe. */
export function changesFromChangelog(markdown, version) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const header = new RegExp(`^##\\s+\\[?v?${version.replace(/\./g, '\\.')}\\]?(\\s|$|-)`);
  const start = lines.findIndex((l) => header.test(l));
  if (start < 0) return [];
  const items = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    const match = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
    if (match) items.push(match[1]);
  }
  return items;
}

function toEntry(raw, {repo, tag}) {
  const build = Number(raw?.build);
  const version = String(raw?.version ?? '');
  if (!Number.isInteger(build) || build <= 0 || !version) return null;
  const changes = Array.isArray(raw.changes)
    ? raw.changes.map(String).filter(Boolean)
    : raw.notes ? [String(raw.notes)] : [];
  const entry = {
    version,
    build,
    // Cada versão tem seu arquivo imutável; "UnionMotorista.apk" sempre aponta para a mais nova.
    url: releaseUrl(repo, tag, versionedFile(version, build)),
    sha256: /^[0-9a-f]{64}$/.test(String(raw.sha256 ?? '')) ? raw.sha256 : '',
    size: Number.isFinite(Number(raw.size)) && Number(raw.size) > 0 ? Number(raw.size) : null,
    published_at: raw.published_at ?? null,
    changes,
  };
  return entry;
}

/**
 * @param {object} o
 * @param {string} o.version versionName do pubspec
 * @param {number} o.build versionCode (número da execução da CI)
 * @param {string} o.sha256 SHA-256 do APK
 * @param {number} o.size tamanho do APK em bytes
 * @param {string} o.publishedAt ISO 8601
 * @param {string[]} o.changes novidades desta versão
 * @param {object|null} o.previous latest.json publicado antes (v1 ou v2)
 * @param {object} o.policy update-policy.json versionado
 */
export function buildLatest({repo, tag, version, build, sha256, size, publishedAt, changes, previous = null, policy = {}}) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 inválido');
  if (!Number.isInteger(build) || build <= 0) throw new Error('build inválido');
  const prevBuild = Number(previous?.build ?? 0);
  if (prevBuild >= build) throw new Error(`build ${build} não é maior que o publicado (${prevBuild})`);
  // Depois de uma troca de identificador, as versões antigas não instalam por cima: o histórico e o
  // piso de versão suportada recomeçam.
  const samePackage = !previous?.package || previous.package === PACKAGE_ID;
  const carried = samePackage ? previous : null;

  const notes = changes.length ? changes : [`Versão ${version} (build ${build})`];
  const latest = {
    version,
    build,
    url: releaseUrl(repo, tag, versionedFile(version, build)),
    sha256,
    size,
    published_at: publishedAt,
    changes: notes,
  };

  const byBuild = new Map();
  const previousItems = carried ? [carried, ...(Array.isArray(carried.history) ? carried.history : [])] : [];
  for (const raw of previousItems) {
    const entry = toEntry(raw, {repo, tag});
    if (entry && entry.build < build && !byBuild.has(entry.build)) byBuild.set(entry.build, entry);
  }
  byBuild.set(build, latest);
  const history = [...byBuild.values()].sort((a, b) => b.build - a.build).slice(0, HISTORY_LIMIT);

  // Política: o piso de versões suportadas nunca diminui sozinho; "obrigatória" vale só para a
  // versão publicada agora e vem do arquivo versionado (ou do workflow de política manual).
  const minSupported = Math.max(Number(carried?.min_supported_build ?? 0), Number(policy.min_supported_build ?? 0));
  const mandatory = policy.mandatory === true;
  return {
    schema: 2,
    package: PACKAGE_ID,
    // Campos de topo: leitura por clientes antigos (1.1.0) e pelo CRM.
    version,
    build,
    url: releaseUrl(repo, tag, 'UnionMotorista.apk'),
    sha256,
    notes: notes.join(' '),
    size,
    published_at: publishedAt,
    changes: notes,
    mandatory,
    min_supported_build: minSupported,
    reason: mandatory || minSupported > 0 ? String(policy.reason ?? '') : '',
    history,
  };
}

/** Altera só a política do latest.json já publicado (sem recompilar nem trocar o APK). */
export function applyPolicy(latest, {mandatory, minSupportedBuild, reason}) {
  const min = Number(minSupportedBuild ?? latest.min_supported_build ?? 0);
  if (!Number.isInteger(min) || min < 0) throw new Error('min_supported_build inválido');
  if (min > Number(latest.build)) throw new Error('min_supported_build não pode ser maior que a versão publicada');
  const forced = mandatory === true || min > 0;
  return {
    ...latest,
    mandatory: mandatory === true,
    min_supported_build: min,
    reason: forced ? String(reason ?? latest.reason ?? '') : '',
  };
}

/** Texto da release (lido pelo CRM em "Aplicativos"). */
export function releaseBody({version, build, changes}) {
  const lines = ['Aplicativo Union World (Android). Baixe UnionMotorista.apk no aparelho e abra para instalar; o aplicativo instalado avisa as atualizações sozinho.', '', `## Versão ${version} (build ${build})`];
  for (const c of changes.length ? changes : ['Atualização do aplicativo.']) lines.push(`- ${c}`);
  lines.push('', 'Confira o arquivo SHA256SUMS.txt para validar o download.');
  return lines.join('\n');
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

function readJson(path) {
  return path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = arg('mode', 'build');
  if (mode === 'policy') {
    const latest = readJson(arg('latest'));
    if (!latest) throw new Error('latest.json atual não encontrado');
    const next = applyPolicy(latest, {
      mandatory: arg('mandatory', 'false') === 'true',
      minSupportedBuild: arg('min-build', ''),
      reason: arg('reason', ''),
    });
    writeFileSync(arg('out'), `${JSON.stringify(next, null, 2)}\n`);
  } else {
    const version = arg('version');
    const build = Number(arg('build'));
    const changelog = existsSync(arg('changelog', '')) ? readFileSync(arg('changelog'), 'utf8') : '';
    const changes = changesFromChangelog(changelog, version);
    const latest = buildLatest({
      repo: arg('repo'),
      tag: arg('tag'),
      version,
      build,
      sha256: arg('sha256'),
      size: Number(arg('size')),
      publishedAt: arg('published-at', new Date().toISOString()),
      changes,
      previous: readJson(arg('previous')),
      policy: readJson(arg('policy')) ?? {},
    });
    writeFileSync(arg('out'), `${JSON.stringify(latest, null, 2)}\n`);
    if (arg('body-out')) writeFileSync(arg('body-out'), `${releaseBody({version, build, changes})}\n`);
  }
}
