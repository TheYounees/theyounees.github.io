/* NOVA 3.3 — nüvə testləri. Xarici asılılıq yoxdur: node tests/core.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIntent, INTENT, fold } from '../assets/js/intent.js';
import { classifyTask, buildPlan, errorKind, retryPolicy, COMPLEXITY } from '../assets/js/router.js';
import { locateFiles, makePlan, verifyCode, DevelopmentSystem, DEV_STATUS } from '../assets/js/evolution.js';
import { PROVIDERS } from '../assets/js/config.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('intent');

test('fənəri yandır', () => {
  const i = parseIntent('Fənəri yandır');
  assert.equal(i.kind, INTENT.TORCH);
  assert.equal(i.on, true);
});

test('fənəri söndürmə — inkar', () => {
  assert.equal(parseIntent('fənəri söndürmə'), null);
});

test('səsi artır', () => {
  const i = parseIntent('Səsi artır');
  assert.equal(i.kind, INTENT.VOLUME);
  assert.equal(i.direction, 'up');
});

test('səs səviyyəsini 40 et', () => {
  const i = parseIntent('səs səviyyəsini 40 et');
  assert.equal(i.kind, INTENT.VOLUME);
  assert.equal(i.direction, 'set');
  assert.equal(i.level, 40);
});

test('YouTube-dan təsadüfi musiqi aç — app + axtarış', () => {
  const i = parseIntent('YouTube-dan təsadüfi musiqi aç');
  assert.equal(i.kind, INTENT.APP_SEARCH);
  assert.equal(i.app, 'youtube');
  assert.ok(i.query.includes('music'), i.query);
});

test('musiqi dayandır', () => {
  const i = parseIntent('musiqi dayandır');
  assert.equal(i.kind, INTENT.MEDIA);
  assert.equal(i.command, 'pause');
});

test('zəng təsdiq tələb edir', () => {
  const i = parseIntent('0501234567-yə zəng et');
  assert.equal(i.kind, INTENT.CALL);
  assert.equal(i.confirm, true);
  assert.equal(i.number, '0501234567');
});

test('wifi aç → ayarlar (settings-only)', () => {
  const i = parseIntent('wifi aç');
  assert.equal(i.kind, INTENT.SETTINGS);
  assert.equal(i.panel, 'wifi');
  assert.equal(i.note, 'settings-only');
});

test('alarm 7:30', () => {
  const i = parseIntent('7:30-a alarm qur');
  assert.equal(i.kind, INTENT.ALARM);
  assert.equal(i.hour, 7);
  assert.equal(i.minute, 30);
});

test('kamera', () => {
  assert.equal(parseIntent('kamera aç').kind, INTENT.CAMERA);
});

test('sadə söhbət əmr sayılmır', () => {
  assert.equal(parseIntent('sabah üçün plan qur'), null);
  assert.equal(fold('Fənər'), 'fener');
});

console.log('router');

test('mürəkkəb tapşırıq complex', () => {
  assert.equal(classifyTask('Bu kodu refaktor et və test yaz').complexity, COMPLEXITY.COMPLEX);
});

test('şəkil → modality image', () => {
  const t = classifyTask('bu nədir?', { hasImage: true });
  assert.equal(t.modality, 'image');
  assert.equal(t.hasImage, true);
});

test('şəkil planı yalnız vision modelləri', () => {
  const settings = { provider: 'groq', apiKey: 'k', providerKeys: {}, model: '', baseUrl: '' };
  const plan = buildPlan({ settings, task: { complexity: 'standard', hasImage: true } });
  const vision = new Set(PROVIDERS.groq.visionModels);
  assert.ok(plan.length > 0);
  assert.ok(plan.every((c) => (PROVIDERS[c.provider].visionModels || []).includes(c.model)), JSON.stringify(plan));
  assert.ok([...vision].some((m) => plan.some((c) => c.model === m)));
});

test('fallback yalnız açarı olan provayderə keçir', () => {
  const settings = {
    provider: 'groq', apiKey: 'gsk_x', model: '',
    providerKeys: { openai: 'sk_x' }
  };
  const plan = buildPlan({ settings, task: { complexity: 'standard' } });
  assert.ok(plan.some((c) => c.provider === 'openai'));
  assert.ok(!plan.some((c) => c.provider === 'openrouter'));
  assert.ok(!plan.some((c) => c.provider === 'ollama'));
});

test('xəta növləri və limitli retry', () => {
  assert.equal(errorKind(401, { error: { message: 'invalid api key' } }), 'auth');
  assert.equal(errorKind(429, null), 'rate');
  assert.equal(retryPolicy('rate').retry, 1);
  assert.equal(retryPolicy('auth').retry, 0);
});

console.log('evolution');

test('məqsədə görə fayllar tapılır', () => {
  const files = locateFiles('cihaza fənər əmri əlavə et');
  assert.ok(files.some((f) => f.path === 'assets/js/tools.js'));
  assert.ok(files.some((f) => f.path.includes('MainActivity')));
});

test('plan mərhələləri var', () => {
  const plan = makePlan('səsli idarəetmə əlavə et');
  assert.ok(plan.length >= 6);
  assert.ok(plan.some((p) => /təsdiq/i.test(p.step)));
});

test('təhlükəsiz kod yoxlamadan keçir', () => {
  const code = 'export function ping() {\n  return "pong";\n}\n';
  assert.equal(verifyCode(code, { path: 'ping.js' }).ok, true);
});

test('eval və sirr yoxlamada tutulur', () => {
  const bad = 'export const x = eval("1+1");\nconst key = "sk-abcdefgh12345678";\n';
  const res = verifyCode(bad, { path: 'bad.js' });
  assert.equal(res.ok, false);
  assert.ok(res.checks.some((c) => c.name === 'Təhlükəsizlik' && !c.ok));
});

test('mötərizə balanssızlığı tutulur', () => {
  assert.equal(verifyCode('export function a() { return (1; }', { path: 'a.js' }).ok, false);
});

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('tapşırıq axını: draft → ready → approve → applied → rollback', () => {
  const dev = new DevelopmentSystem(fakeStorage());
  const task = dev.create('NOVA, özünə yeni səsli idarəetmə funksiyası əlavə et');
  assert.equal(task.status, DEV_STATUS.DRAFT);
  assert.ok(task.files.length > 0);

  const drafted = dev.attachDraft(task.id, { patch: 'export function voice(){ return true; }', summary: 'səs' });
  assert.equal(drafted.status, DEV_STATUS.READY);
  assert.equal(dev.approve(task.id).status, DEV_STATUS.APPROVED);
  assert.equal(dev.markApplied(task.id, '3.4').status, DEV_STATUS.APPLIED);
  assert.equal(dev.rollback(task.id, 'test').status, DEV_STATUS.ROLLED_BACK);
  assert.equal(dev.stats().total, 1);
});

test('uğursuz kod ready olmur və təsdiqlənmir', () => {
  const dev = new DevelopmentSystem(fakeStorage());
  const task = dev.create('kamera dəstəyi əlavə et');
  const drafted = dev.attachDraft(task.id, { patch: 'export const a = eval("2");' });
  assert.equal(drafted.status, DEV_STATUS.FAILED);
  assert.equal(dev.approve(task.id), null);
});

test('kill switch olmadan təsdiq tələb olunur', () => {
  const dev = new DevelopmentSystem(fakeStorage());
  const task = dev.create('yeni funksiya');
  dev.attachDraft(task.id, { patch: 'export const x = 1;' });
  // Təsdiqlənməmiş tapşırıq buraxılışa verilə bilməz.
  assert.equal(dev.markApplied(task.id, '9'), null);
  assert.equal(dev.get(task.id).status, DEV_STATUS.READY);
  assert.equal(dev.get(task.id).appliedVersion, null);
});

console.log('buraxılış və native körpü');

const repoFile = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('manifest, config və release.json versiyası uyğundur', () => {
  const manifest = repoFile('android/AndroidManifest.xml');
  const config = repoFile('assets/js/config.js');
  const release = JSON.parse(repoFile('release.json'));
  const code = Number(/android:versionCode="(\d+)"/.exec(manifest)[1]);
  assert.equal(config.includes(`versionCode: ${code}`), true);
  assert.equal(release.versionCode, code);
  assert.equal(release.apk, 'NOVA-release.apk');
  assert.equal(/package="az\.jarvis\.app"/.test(manifest), true);
});

test('icazə mərkəzi və ReVanced körpüsü native-də mövcuddur', () => {
  const java = repoFile('android/src/az/jarvis/app/MainActivity.java');
  for (const method of ['permissionReport', 'openPermissionSettings', 'youtubeVariants', 'setPreferredApp', 'installedAppsJson']) {
    assert.ok(java.includes(method), method);
  }
  assert.ok(java.includes('preferredYouTubePackage'));
  assert.ok(!java.includes('pkg = "com.google.android.youtube";'), 'YouTube paketi sərt kodlanmamalıdır');
});

test('sayt NOVA APK-sına yönəlir, köhnə link qorunur', () => {
  const html = repoFile('index.html');
  assert.ok(html.includes('href="NOVA-release.apk"'));
  assert.ok(!html.includes('href="jarvis-release.apk"'));
});


console.log(`\n${passed} test keçdi`);
if (process.exitCode) console.error('BƏZİ TESTLƏR UĞURSUZ');
else console.log('ALL TESTS PASSED');
