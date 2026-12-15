import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { planCheckIcon, zipFiles } from './package-assets/binary.mjs';

const name = 'Plan Check';
const koreanName = '계획 승인';
const accentColor = '#173F43';
const schemaBase = 'https://developer.microsoft.com/json-schemas/teams/v1.22/';
const example = Object.freeze({
  publicOrigin: 'https://example.invalid',
  developerName: 'Plan Check Example',
  websiteUrl: 'https://example.invalid/',
  privacyUrl: 'https://example.invalid/privacy',
  termsOfUseUrl: 'https://example.invalid/terms',
  teamsAppId: '11111111-1111-4111-8111-111111111111',
  microsoftAppId: '22222222-2222-4222-8222-222222222222',
});
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const reservedDomain = /(?:^|\.)(?:example\.(?:com|net|org)|home\.arpa|invalid|test|example|localhost|local|internal|onion)$/;
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const zeroGuid = '00000000-0000-0000-0000-000000000000';

class PackageError extends Error {}

function httpsUrl(configuration, field, originOnly = false) {
  const value = configuration[field];
  const invalid = new PackageError(field + '에 공개 HTTPS 주소를 입력하세요.');
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) {
    throw invalid;
  }
  const parts = /^https:\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(value);
  if (!parts || parts[1].includes('@') || !URL.canParse(value)) throw invalid;
  if (originOnly && parts[2] && parts[2] !== '/') {
    throw new PackageError('publicOrigin에는 공개 HTTPS 서버의 호스트까지만 입력하세요.');
  }
  const url = new URL(value);
  if (url.port || url.hostname.length > 253 || !dnsName.test(url.hostname) || reservedDomain.test(url.hostname)) {
    throw invalid;
  }
  const normalized = originOnly ? url.origin : url.href;
  if (normalized.length > 2048) throw invalid;
  return normalized;
}

function appId(configuration, field) {
  const id = configuration[field];
  if (typeof id !== 'string' || !guid.test(id) || [zeroGuid, example.teamsAppId, example.microsoftAppId].includes(id.toLowerCase())) {
    throw new PackageError(field + '에 예시가 아닌 앱 등록 GUID를 입력하세요.');
  }
  return id.toLowerCase();
}

function readConfiguration(filename) {
  let settings;
  try {
    settings = JSON.parse(readFileSync(filename, 'utf8').replace(/^\ufeff/, ''));
  } catch {
    throw new PackageError('운영자 설정 파일에서 UTF-8 JSON을 읽을 수 없습니다.');
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || Object.keys(settings).some(key => !Object.hasOwn(example, key))) {
    throw new PackageError('운영자 설정은 operator-config.example.json에 정의된 필드만 사용하세요.');
  }
  const developerName = settings.developerName;
  if (typeof developerName !== 'string' || !developerName.trim() || /^null$/i.test(developerName.trim())
      || [...developerName.trim()].length > 32 || /[\u0000-\u001f\u007f]/u.test(developerName)) {
    throw new PackageError('developerName에는 개발자 표시명을 32자 이내로 입력하세요.');
  }
  return {
    publicOrigin: httpsUrl(settings, 'publicOrigin', true),
    developerName: developerName.trim(),
    websiteUrl: httpsUrl(settings, 'websiteUrl'),
    privacyUrl: httpsUrl(settings, 'privacyUrl'),
    termsOfUseUrl: httpsUrl(settings, 'termsOfUseUrl'),
    teamsAppId: appId(settings, 'teamsAppId'),
    microsoftAppId: appId(settings, 'microsoftAppId'),
  };
}

function teamsManifest(config) {
  return {
    $schema: schemaBase + 'MicrosoftTeams.schema.json',
    manifestVersion: '1.22',
    version: '1.0.0',
    id: config.teamsAppId,
    localizationInfo: {
      defaultLanguageTag: 'en-us',
      additionalLanguages: [{ languageTag: 'ko-kr', file: 'ko-kr.json' }],
    },
    developer: {
      name: config.developerName,
      websiteUrl: config.websiteUrl,
      privacyUrl: config.privacyUrl,
      termsOfUseUrl: config.termsOfUseUrl,
    },
    name: { short: name, full: name },
    description: {
      short: 'Review summaries and decide on development plans and releases.',
      full: 'Plan Check sends the designated approver a summary in a personal Teams conversation for each development plan and final release. The approver can approve or decline from that message.',
    },
    icons: { color: 'color.png', outline: 'outline.png' },
    accentColor,
    bots: [{ botId: config.microsoftAppId, scopes: ['personal'], isNotificationOnly: false }],
    defaultInstallScope: 'personal',
    validDomains: [new URL(config.publicOrigin).hostname],
  };
}

const teamsKorean = {
  $schema: schemaBase + 'MicrosoftTeams.Localization.schema.json',
  'name.short': koreanName,
  'name.full': koreanName,
  'description.short': '개발계획과 최종 반영의 개요를 보고 승인 여부를 선택합니다.',
  'description.full': '계획 승인은 지정된 승인자에게 개발계획과 최종 반영 개요를 각각 Teams 개인 대화로 보냅니다. 승인자는 수신한 메시지에서 승인하거나 반려할 수 있습니다.',
};

function slackManifest(config) {
  return {
    display_information: {
      name,
      description: '계획 승인 · 개발계획 및 최종 반영의 승인 여부를 개인 메시지에서 선택합니다.',
      background_color: accentColor,
    },
    features: {
      bot_user: { display_name: name, always_online: false },
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: true },
    },
    oauth_config: { scopes: { bot: ['chat:write'] } },
    settings: {
      interactivity: { is_enabled: true, request_url: config.publicOrigin + '/slack/actions' },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
    },
  };
}

const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

function packages(config) {
  return [
    ['teams-plan-check.zip', zipFiles([
      ['manifest.json', jsonBytes(teamsManifest(config))],
      ['ko-kr.json', jsonBytes(teamsKorean)],
      ['color.png', planCheckIcon(true)],
      ['outline.png', planCheckIcon(false)],
    ])],
    ['slack-plan-check.manifest.json', jsonBytes(slackManifest(config))],
    ['operator-config.example.json', jsonBytes(example)],
  ];
}

function writePackages(directory, files) {
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    const message = error.code === 'EEXIST'
      ? '출력 경로가 이미 존재합니다. 새 경로를 지정하세요.'
      : '출력 폴더를 만들 수 없습니다. 상위 폴더와 쓰기 권한을 확인하세요.';
    throw new PackageError(message);
  }

  const created = [];
  try {
    for (const [name, content] of files) {
      const filename = join(directory, name);
      const fd = openSync(filename, 'wx', 0o600);
      created.push(filename);
      try {
        writeFileSync(fd, content);
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    try {
      for (const filename of created) unlinkSync(filename);
      rmdirSync(directory);
    } catch {
      throw new PackageError('출력 파일 쓰기와 정리에 실패했습니다. 새 출력 폴더의 파일을 확인하세요.');
    }
    throw new PackageError('출력 파일을 쓸 수 없습니다. 저장 공간과 쓰기 권한을 확인하세요.');
  }
}

function verifyPackages(directory,files) {
  try {
    for (const [name,bytes] of files) {
      const file=join(directory,name);
      const info=lstatSync(file);
      if (!info.isFile() || info.size!==bytes.length || !readFileSync(file).equals(bytes)) throw new Error();
    }
  } catch {
    throw new PackageError('설치 파일이 없거나 내용이 다릅니다. 생성에 사용한 설정과 파일을 확인하세요.');
  }
}

try {
  const checking=process.argv[2]==='--check';
  const [directory, configFile, ...extra] = process.argv.slice(checking?3:2);
  if (!directory || configFile === '' || extra.length) {
    throw new PackageError('사용법: node miniapp/package.mjs [--check] <output-dir> [operator-config.json]');
  }
  const files = packages(configFile ? readConfiguration(configFile) : example);
  if(checking)verifyPackages(resolve(directory),files);
  else writePackages(resolve(directory),files);
  console.log(JSON.stringify({
    status: checking ? 'PACKAGES_VERIFIED' : configFile ? 'PACKAGES_CREATED' : 'EXAMPLE_ONLY',
    ...(checking ? {mode:configFile?'configured':'example'} : {}),
    files: files.map(([name]) => name),
  }, null, 2));
} catch (error) {
  console.error(error instanceof PackageError ? error.message : '설치 패키지 생성에 실패했습니다.');
  process.exitCode = 2;
}
