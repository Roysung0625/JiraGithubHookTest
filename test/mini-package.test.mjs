import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const cli = fileURLToPath(new URL('../miniapp/package.mjs', import.meta.url));
const teamsFile = 'teams-plan-check.zip';
const slackFile = 'slack-plan-check.manifest.json';
const exampleFile = 'operator-config.example.json';
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'plan-check-package-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function configuredInput() {
  const domain = 'plan-check-fixture-' + randomUUID() + '.dev';
  return {
    publicOrigin: 'https://' + domain,
    developerName: 'Synthetic Plan Check Fixture',
    websiteUrl: 'https://' + domain + '/support',
    privacyUrl: 'https://' + domain + '/privacy',
    termsOfUseUrl: 'https://' + domain + '/terms',
    teamsAppId: randomUUID(),
    microsoftAppId: randomUUID(),
  };
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function unzipStored(bytes) {
  const entries = new Map();
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  assert.equal(bytes.readUInt16LE(end + 4), 0);
  assert.equal(bytes.readUInt16LE(end + 6), 0);
  const fileCount = bytes.readUInt16LE(end + 10);
  assert.equal(bytes.readUInt16LE(end + 8), fileCount);
  const directoryStart = bytes.readUInt32LE(end + 16);
  let central = directoryStart;
  assert.equal(central + bytes.readUInt32LE(end + 12), end);
  let nextLocal = 0;
  for (let index = 0; index < fileCount; index++) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50);
    assert.equal(bytes.readUInt16LE(central + 10), 0);
    const expectedCRC = bytes.readUInt32LE(central + 16);
    const length = bytes.readUInt32LE(central + 20);
    assert.equal(bytes.readUInt32LE(central + 24), length);
    const nameLength = bytes.readUInt16LE(central + 28);
    const name = bytes.toString('utf8', central + 46, central + 46 + nameLength);
    assert.ok(!entries.has(name));
    const local = bytes.readUInt32LE(central + 42);
    assert.equal(local, nextLocal);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    assert.equal(bytes.readUInt16LE(local + 8), 0);
    assert.equal(bytes.readUInt32LE(local + 14), expectedCRC);
    assert.equal(bytes.readUInt32LE(local + 18), length);
    assert.equal(bytes.readUInt32LE(local + 22), length);
    assert.equal(bytes.readUInt16LE(local + 26), nameLength);
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + nameLength), name);
    const start = local + 30 + nameLength + bytes.readUInt16LE(local + 28);
    nextLocal = start + length;
    const contents = bytes.subarray(start, nextLocal);
    assert.equal(crc32(contents), expectedCRC);
    entries.set(name, contents);
    central += 46 + nameLength + bytes.readUInt16LE(central + 30) + bytes.readUInt16LE(central + 32);
  }
  assert.equal(nextLocal, directoryStart);
  assert.equal(central, end);
  return entries;
}

function inspectPNG(bytes, dimension) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const dataChunks = [];
  const chunkTypes = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const contents = bytes.subarray(offset + 8, offset + 8 + length);
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    chunkTypes.push(kind);
    assert.equal(crc32(bytes.subarray(offset + 4, offset + 8 + length)), bytes.readUInt32BE(offset + 8 + length));
    if (kind === 'IHDR') {
      assert.equal(contents.readUInt32BE(0), dimension);
      assert.equal(contents.readUInt32BE(4), dimension);
      assert.deepEqual([...contents.subarray(8)], [8, 6, 0, 0, 0]);
    }
    if (kind === 'IDAT') dataChunks.push(contents);
    offset += 12 + length;
  }
  assert.equal(offset, bytes.length);
  assert.deepEqual(chunkTypes, ['IHDR', 'IDAT', 'IEND']);
  const pixels = inflateSync(Buffer.concat(dataChunks));
  const stride = dimension * 4 + 1;
  assert.equal(pixels.length, dimension * stride);
  const colors = new Set();
  for (let row = 0; row < dimension; row++) {
    assert.equal(pixels[row * stride], 0);
    for (let column = 0; column < dimension; column++) {
      const position = row * stride + column * 4 + 1;
      colors.add(pixels.toString('hex', position, position + 4));
    }
  }
  return colors;
}

test('example Teams ZIP has a personal bot, Korean localization and intact PNG icons', t => {
  const output = join(workspace(t), 'example app');
  const result = run(output);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'EXAMPLE_ONLY');
  assert.deepEqual(readdirSync(output).sort(), [exampleFile, slackFile, teamsFile]);
  const archive = unzipStored(readFileSync(join(output, teamsFile)));
  assert.deepEqual([...archive.keys()].sort(), ['color.png', 'ko-kr.json', 'manifest.json', 'outline.png']);
  const manifest = JSON.parse(archive.get('manifest.json'));
  const configuration = readJSON(join(output, exampleFile));
  assert.equal(manifest.manifestVersion, '1.22');
  assert.equal(manifest.name.short, 'Plan Check');
  assert.equal(manifest.defaultInstallScope, 'personal');
  assert.deepEqual(manifest.validDomains, ['example.invalid']);
  assert.equal(manifest.id, configuration.teamsAppId);
  assert.match(manifest.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(manifest.bots, [{ botId: configuration.microsoftAppId, scopes: ['personal'], isNotificationOnly: false }]);
  assert.notEqual(manifest.id, manifest.bots[0].botId);
  assert.deepEqual(manifest.localizationInfo.additionalLanguages, [{ languageTag: 'ko-kr', file: 'ko-kr.json' }]);
  assert.equal(JSON.parse(archive.get('ko-kr.json'))['name.short'], '계획 승인');
  assert.deepEqual(manifest.icons, { color: 'color.png', outline: 'outline.png' });
  assert.deepEqual(inspectPNG(archive.get('outline.png'), 32), new Set(['00000000', 'ffffffff']));
  const color = inspectPNG(archive.get('color.png'), 192);
  assert.ok(color.size >= 3);
  assert.ok([...color].every(pixel => pixel.endsWith('ff')));
});

test('Slack manifest enables interactions and only the chat:write bot scope', t => {
  const output = join(workspace(t), 'example');
  const result = run(output);
  assert.equal(result.status, 0, result.stderr);
  const manifest = readJSON(join(output, slackFile));
  assert.equal(manifest.display_information.name, 'Plan Check');
  assert.equal(manifest.features.bot_user.display_name, 'Plan Check');
  assert.equal(manifest.features.app_home.messages_tab_enabled, true);
  assert.equal(manifest.features.app_home.messages_tab_read_only_enabled, true);
  assert.deepEqual(manifest.oauth_config, { scopes: { bot: ['chat:write'] } });
  assert.deepEqual(manifest.settings, {
    interactivity: { is_enabled: true, request_url: 'https://example.invalid/slack/actions' },
    org_deploy_enabled: false,
    socket_mode_enabled: false,
  });
});

test('operator settings reach the intended manifest fields without appearing in shell output', t => {
  const root = workspace(t);
  const configFile = join(root, 'private-config.json');
  const output = join(root, 'configured');
  const configuration = configuredInput();
  writeFileSync(configFile, '\ufeff' + JSON.stringify(configuration));
  const result = run(output, configFile);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'PACKAGES_CREATED');
  const shellOutput = result.stdout + result.stderr;
  for (const input of [...Object.values(configuration), output, configFile]) {
    assert.ok(!shellOutput.includes(input));
  }
  const archive = unzipStored(readFileSync(join(output, teamsFile)));
  const teams = JSON.parse(archive.get('manifest.json'));
  assert.equal(teams.id, configuration.teamsAppId);
  assert.equal(teams.bots[0].botId, configuration.microsoftAppId);
  assert.deepEqual(teams.developer, {
    name: configuration.developerName,
    websiteUrl: configuration.websiteUrl,
    privacyUrl: configuration.privacyUrl,
    termsOfUseUrl: configuration.termsOfUseUrl,
  });
  assert.deepEqual(teams.validDomains, [new URL(configuration.publicOrigin).hostname]);
  assert.equal(readJSON(join(output, slackFile)).settings.interactivity.request_url, configuration.publicOrigin + '/slack/actions');
  assert.equal(readJSON(join(output, exampleFile)).publicOrigin, 'https://example.invalid');
});

test('invalid operator settings fail before creating a directory without printing submitted values', t => {
  const root = workspace(t);
  const output = join(root, 'never-created');
  const configFile = join(root, 'config.json');
  const valid = configuredInput();
  const host = new URL(valid.publicOrigin).hostname;
  const cases = [
    ['publicOrigin', 'http://' + host],
    ['publicOrigin', 'https://secret-marker.invalid'],
    ['publicOrigin', 'https://127.0.0.1'],
    ['publicOrigin', 'https://[::1]'],
    ['publicOrigin', 'https://host.internal'],
    ['publicOrigin', valid.publicOrigin + ':8443'],
    ['publicOrigin', valid.publicOrigin + '/path'],
    ['publicOrigin', valid.publicOrigin + '/a/..'],
    ['privacyUrl', 'https://secret-marker:private-marker@' + host + '/privacy'],
    ['privacyUrl', valid.privacyUrl + '#secret-marker'],
    ['termsOfUseUrl', valid.termsOfUseUrl + '?key=secret-marker'],
    ['websiteUrl', null],
    ['developerName', 'bad\nsecret-marker'],
    ['developerName', 'x'.repeat(33)],
    ['teamsAppId', 'secret-marker'],
    ['teamsAppId', '11111111-1111-4111-8111-111111111111'],
    ['microsoftAppId', '00000000-0000-0000-0000-000000000000'],
    ['runtimeKey-secret-marker', 'private-marker'],
  ];
  for (const [key, value] of cases) {
    writeFileSync(configFile, JSON.stringify({ ...valid, [key]: value }));
    const result = run(output, configFile);
    assert.equal(result.status, 2, key);
    const log = result.stdout + result.stderr;
    assert.ok(log.length > 0, key);
    assert.ok(!log.includes('secret-marker') && !log.includes('private-marker'), key);
    assert.ok(!log.includes(configFile), key);
    assert.ok(!existsSync(output), key);
  }
  writeFileSync(configFile, '{"secret-marker":oops}');
  const badJSON = run(output, configFile);
  assert.equal(badJSON.status, 2);
  assert.ok(!(badJSON.stdout + badJSON.stderr).includes('secret-marker'));
  assert.ok(!existsSync(output));
});

test('an existing directory and its package files remain byte-for-byte intact', t => {
  const output = join(workspace(t), 'keep-existing');
  mkdirSync(output);
  const existing = Buffer.from([0, 15, 255, 10]);
  writeFileSync(join(output, teamsFile), existing);
  const result = run(output);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /이미/);
  assert.deepEqual(readdirSync(output), [teamsFile]);
  assert.deepEqual(readFileSync(join(output, teamsFile)), existing);
});

test('offline package check verifies the exact delivered files and fails safely on changes or mismatched input', t => {
  const root=workspace(t);
  const dest=join(root,'review');
  const path=join(root,'do-not-log.json');
  const config=configuredInput();
  writeFileSync(path,JSON.stringify(config));
  assert.equal(run(dest,path).status,0);
  const check=(...args)=>run('--check',dest,...args);
  const valid=check(path);
  assert.equal(valid.status,0,valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout),{status:'PACKAGES_VERIFIED',mode:'configured',files:[teamsFile,slackFile,exampleFile]});
  assert.equal(check().status,2);
  const snapshot=readFileSync(join(dest,teamsFile));
  for(const name of [teamsFile,slackFile,exampleFile]) {
    const file=join(dest,name),before=readFileSync(file);
    const after=Buffer.from(before);
    after[after.length-1]^=1;
    writeFileSync(file,after);
    const invalid=check(path);
    assert.equal(invalid.status,2);
    assert.ok(!invalid.stderr.includes(path) && !invalid.stderr.includes(config.publicOrigin));
    assert.deepEqual(readFileSync(file),after);
    writeFileSync(file,before);
  }
  assert.deepEqual(readFileSync(join(dest,teamsFile)),snapshot);
  const missing=join(root,'never-created');
  assert.equal(run('--check',missing).status,2);
  assert.equal(existsSync(missing),false);
  assert.equal(run('--check').status,2);
});

test('sample package verification is explicitly marked as example mode',t=>{
  const output=join(workspace(t),'example');
  assert.equal(run(output).status,0);
  const probe=run('--check',output);
  assert.equal(probe.status,0,probe.stderr);
  assert.equal(JSON.parse(probe.stdout).mode,'example');
});
