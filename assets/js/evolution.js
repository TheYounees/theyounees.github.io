/* NOVA Evolution — təhlükəsiz inkişaf sistemi.
   Prinsiplər:
   - Aktiv production kodu birbaşa dəyişmir: hər tapşırıq ayrı "sandbox" qeydidir.
   - Kill switch defolt OFF; açılma yalnız istifadəçinin açıq razılığı ilə.
   - Kod təklifi model tərəfindən hazırlanır, statik yoxlamadan keçir, sonra
     istifadəçi təsdiqi tələb olunur. Təsdiqsiz heç bir mərhələ "tətbiq edildi"
     statusuna keçmir.
   - Bütün addımlar strukturlaşdırılmış yaddaşda saxlanılır (sirrsiz). */

const DEV_KEY = 'jarvis.dev.v1';
const MAX_TASKS = 40;
const MAX_EVENTS = 40;
const MAX_PATCH = 60000;

export const DEV_STATUS = Object.freeze({
  DRAFT: 'draft',
  VERIFYING: 'verifying',
  READY: 'ready',
  APPROVED: 'approved',
  APPLIED: 'applied',
  REJECTED: 'rejected',
  FAILED: 'failed',
  ROLLED_BACK: 'rolled-back',
  NEEDS_BRAIN: 'needs-brain'
});

export const DEV_STATUS_LABEL = Object.freeze({
  draft: 'layihə hazırlanır',
  verifying: 'yoxlanılır',
  ready: 'təsdiq gözləyir',
  approved: 'təsdiqləndi',
  applied: 'buraxılışa hazır',
  rejected: 'rədd edildi',
  failed: 'yoxlama uğursuz',
  'rolled-back': 'geri qaytarıldı',
  'needs-brain': 'beyin tələb olunur'
});

/* Layihənin real xəritəsi — hansı modul nəyə cavabdehdir. */
export const PROJECT_MAP = Object.freeze([
  { path: 'assets/js/app.js', role: 'axın, hadisələr, göndərmə', keys: ['axin', 'hadise', 'gonderme', 'ui', 'söhbət', 'sohbet', 'panel'] },
  { path: 'assets/js/ui.js', role: 'interfeys render', keys: ['interfeys', 'ui', 'panel', 'gorunus', 'dizayn', 'sidebar', 'menyu'] },
  { path: 'assets/js/tools.js', role: 'alətlər və cihaz əmrləri', keys: ['cihaz', 'alet', 'fener', 'zeng', 'sms', 'kamera', 'tətbiq', 'tetbiq'] },
  { path: 'assets/js/intent.js', role: 'təbii dil → əmr', keys: ['emr', 'niyyet', 'dil', 'anlama', 'sesli'] },
  { path: 'assets/js/llm.js', role: 'model sorğusu və alət dövrü', keys: ['model', 'llm', 'cavab', 'prompt', 'multimodal'] },
  { path: 'assets/js/router.js', role: 'model router və fallback', keys: ['router', 'fallback', 'model secimi', 'kompleks'] },
  { path: 'assets/js/config.js', role: 'provayderlər və sabitlər', keys: ['provider', 'provayder', 'ayar', 'konfiq'] },
  { path: 'assets/js/drive.js', role: 'Drive sinxronizasiyası', keys: ['drive', 'sinxron', 'oauth', 'token', 'backup'] },
  { path: 'assets/js/store.js', role: 'yaddaş sxemi', keys: ['yaddas', 'sxem', 'store', 'merge', 'tombstone'] },
  { path: 'assets/js/evolution.js', role: 'evolution mühərriki', keys: ['evolution', 'inkisaf', 'sandbox', 'rollback'] },
  { path: 'index.html', role: 'HTML quruluşu', keys: ['html', 'sebeke', 'duyme', 'form'] },
  { path: 'assets/styles.css', role: 'stil', keys: ['css', 'stil', 'reng', 'dizayn'] },
  { path: 'android/src/az/jarvis/app/MainActivity.java', role: 'native körpü', keys: ['android', 'native', 'java', 'bridge', 'icaze', 'cihaz', 'telefon'] },
  { path: 'android/build.sh', role: 'APK build', keys: ['apk', 'build', 'imza', 'versiya'] },
  { path: '.github/workflows/android-release.yml', role: 'CI release', keys: ['ci', 'github', 'action', 'release'] }
]);

const AZ_LETTERS = { ə: 'e', ı: 'i', ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g' };

function fold(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[əıöüşçğ]/g, (c) => AZ_LETTERS[c])
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tapşırığın məqsədinə görə toxunulacaq faylları müəyyən edir. */
export function locateFiles(goal) {
  const n = fold(goal);
  const hits = [];
  for (const entry of PROJECT_MAP) {
    const matched = entry.keys.filter((key) => n.includes(key));
    if (matched.length) hits.push({ path: entry.path, role: entry.role, matched });
  }
  if (!hits.length) {
    hits.push({ path: 'assets/js/app.js', role: 'axın, hadisələr, göndərmə', matched: ['umumi'] });
    hits.push({ path: 'assets/js/ui.js', role: 'interfeys render', matched: ['umumi'] });
  }
  return hits;
}

/** Tapşırığın növünə uyğun inkişaf planı (hər addım real mərhələdir). */
export function makePlan(goal) {
  const n = fold(goal);
  const plan = [
    { step: 'Məqsədi dəqiqləşdir', detail: `“${String(goal).slice(0, 120)}” tələbinin nəticəsi müəyyən edilir.` },
    { step: 'Layihəni araşdır', detail: 'Mövcud modullar, asılılıqlar və məlumat sxemi yoxlanılır.' }
  ];
  if (/ses|voice|danis|mikrofon|tts/.test(n)) {
    plan.push({ step: 'Səs qatını genişləndir', detail: 'voice.js və intent.js arasında yeni əmr axını qurulur.', file: 'assets/js/voice.js' });
  }
  if (/fener|cihaz|tetbiq|zeng|sms|kamera|hacm|ses seviyye|wifi|bluetooth/.test(n)) {
    plan.push({ step: 'Native körpünü genişləndir', detail: 'MainActivity-də yeni @JavascriptInterface metodu və icazə yoxlaması.', file: 'android/src/az/jarvis/app/MainActivity.java' });
  }
  if (/model|router|vision|sekil|multimodal/.test(n)) {
    plan.push({ step: 'Model router-i yenilə', detail: 'router.js planına yeni tapşırıq növü və fallback qaydası əlavə olunur.', file: 'assets/js/router.js' });
  }
  if (/drive|sinxron|backup/.test(n)) {
    plan.push({ step: 'Sinxronizasiya qorunur', detail: 'mergeStates və tombstone davranışı dəyişməz qalır, yalnız yeni sahə əlavə olunur.', file: 'assets/js/drive.js' });
  }
  plan.push(
    { step: 'Kodu hazırla', detail: 'Dəyişiklik sandbox qeydi kimi yazılır — production faylları toxunulmaz qalır.' },
    { step: 'Statik yoxlama', detail: 'Sintaksis balansı, təhlükəli API, sirr və ölçü yoxlanılır.' },
    { step: 'İstifadəçi təsdiqi', detail: 'Nəticə göstərilir; təsdiq olmadan heç nə buraxılmır.' },
    { step: 'Buraxılış', detail: 'Təsdiqdən sonra patch release axınına verilir və APK yenidən yığılır.' }
  );
  return plan;
}

/* ---------------- statik yoxlama ---------------- */

const FORBIDDEN = [
  { re: /\beval\s*\(/, reason: 'eval() istifadəsi qadağandır' },
  { re: /new\s+Function\s*\(\s*[^)]*[a-zA-Z]/, reason: 'dinamik Function konstruktoru' },
  { re: /document\.cookie/, reason: 'cookie oxumaq/yazmaq qadağandır' },
  { re: /localStorage\.setItem\(\s*['"](?:[^'"]*key|token|secret)/i, reason: 'sirrin localStorage-a yazılması' },
  { re: /(sk-|gsk_|AIza|ghp_)[A-Za-z0-9_-]{8,}/, reason: 'açıq API açarı görünür' },
  { re: /fetch\(\s*['"]https?:\/\/(?!api\.groq\.com|api\.openai\.com|openrouter\.ai|www\.googleapis\.com|oauth2\.googleapis\.com)/, reason: 'naməlum xarici endpoint' },
  { re: /innerHTML\s*=\s*[a-zA-Z_$][\w$]*\s*\+/, reason: 'sanitizasiyasız innerHTML' }
];

function balance(code) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const stack = [];
  let inString = null;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];
    if (inLineComment) { if (ch === '\n') inLineComment = false; continue; }
    if (inBlockComment) { if (ch === '*' && next === '/') { inBlockComment = false; i++; } continue; }
    if (inString) {
      if (ch === '\\') { i++; continue; }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inString = ch; continue; }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === '}' || ch === ')' || ch === ']') {
      if (stack.pop() !== ch) return false;
    }
  }
  return stack.length === 0 && !inString && !inBlockComment;
}

/**
 * Kod təklifini statik yoxlayır. Bu, REAL yoxlamadır — sintaksis balansı,
 * təhlükəli API, sirr axtarışı və ölçü limiti. Runtime testi deyil.
 * @returns {{ok:boolean, checks:Array<{name:string, ok:boolean, detail:string}>}}
 */
export function verifyCode(code, { path = 'patch.js' } = {}) {
  const text = String(code || '');
  const checks = [];
  const push = (name, ok, detail) => checks.push({ name, ok, detail });

  push('Boş deyil', text.trim().length > 0, text.trim() ? 'kod var' : 'kod boşdur');
  push('Ölçü limiti', text.length <= MAX_PATCH, `${text.length} / ${MAX_PATCH} simvol`);
  push('Mötərizə balansı', balance(text), balance(text) ? 'balanslıdır' : 'açıq/qapalı mötərizə uyğunsuzdur');

  const forbidden = FORBIDDEN.filter((rule) => rule.re.test(text)).map((r) => r.reason);
  push('Təhlükəsizlik', forbidden.length === 0, forbidden.length ? forbidden.join('; ') : 'qadağan olunmuş API yoxdur');

  if (/\.js$/.test(path)) {
    push('ES modul ixracı', /export\s+(function|const|class|default)|export\s*\{/.test(text), /export\s/.test(text) ? 'export var' : 'export tapılmadı');
  }
  if (/\.java$/.test(path)) {
    push('Java sinfi', /\b(class|interface|enum)\b/.test(text), /\bclass\b/.test(text) ? 'sinif var' : 'sinif yoxdur');
  }

  const ok = checks.every((c) => c.ok);
  return { ok, checks };
}

/* ---------------- sandbox ---------------- */

function uid() {
  return 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function scrub(text) {
  return String(text || '')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,})\b/g, '[açar gizlədildi]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[gizli]');
}

function emptyStore() {
  return { schema: 1, tasks: [], updatedAt: Date.now() };
}

export class DevelopmentSystem {
  constructor(storage) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.data = this.load();
  }

  load() {
    if (!this.storage) return emptyStore();
    try {
      const raw = this.storage.getItem(DEV_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || !Array.isArray(parsed.tasks)) return emptyStore();
      return { schema: 1, tasks: parsed.tasks.slice(0, MAX_TASKS), updatedAt: Number(parsed.updatedAt) || Date.now() };
    } catch {
      return emptyStore();
    }
  }

  save() {
    this.data.updatedAt = Date.now();
    this.data.tasks = this.data.tasks.slice(0, MAX_TASKS);
    if (!this.storage) return false;
    try {
      this.storage.setItem(DEV_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  list() { return this.data.tasks.map((t) => ({ ...t })); }
  get(id) { return this.data.tasks.find((t) => t.id === id) || null; }

  /** Yeni inkişaf tapşırığı yaradır (yalnız plan; kod hələ yoxdur). */
  create(goal) {
    const text = String(goal || '').trim();
    if (!text) return null;
    const task = {
      id: uid(),
      goal: scrub(text).slice(0, 400),
      title: scrub(text).slice(0, 80),
      status: DEV_STATUS.DRAFT,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      files: locateFiles(text),
      plan: makePlan(text),
      patch: '',
      patchSummary: '',
      checks: [],
      approval: null,
      appliedVersion: null,
      rollback: null,
      events: [{ at: Date.now(), stage: 'created', message: 'Tapşırıq yaradıldı, layihə araşdırıldı.' }]
    };
    this.data.tasks.unshift(task);
    this.save();
    return { ...task };
  }

  event(id, stage, message) {
    const task = this.get(id);
    if (!task) return null;
    task.events = [...(task.events || []), { at: Date.now(), stage, message: scrub(message).slice(0, 240) }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  /** Model tərəfindən hazırlanmış kodu sandbox qeydinə yazır və yoxlayır. */
  attachDraft(id, { patch, summary = '' } = {}) {
    const task = this.get(id);
    if (!task) return null;
    task.patch = scrub(patch).slice(0, MAX_PATCH);
    task.patchSummary = scrub(summary).slice(0, 300);
    task.status = DEV_STATUS.VERIFYING;
    task.events = [...(task.events || []), { at: Date.now(), stage: 'draft', message: 'Kod hazırlandı, statik yoxlama başladı.' }].slice(-MAX_EVENTS);

    const target = task.files?.[0]?.path || 'patch.js';
    const primary = /\.(js|java|css|html)$/.test(target) ? target : 'patch.js';
    const result = verifyCode(task.patch, { path: primary });
    task.checks = result.checks;
    task.status = result.ok ? DEV_STATUS.READY : DEV_STATUS.FAILED;
    task.events.push({
      at: Date.now(),
      stage: 'verify',
      message: result.ok ? 'Statik yoxlama keçdi — təsdiq gözlənilir.' : 'Statik yoxlama uğursuz oldu.'
    });
    task.updatedAt = Date.now();
    this.save();
    return { ...task, verified: result.ok };
  }

  /** Beyin (API açarı) olmadıqda tapşırıq dürüst şəkildə gözləməyə keçir. */
  markNeedsBrain(id, reason) {
    const task = this.get(id);
    if (!task) return null;
    task.status = DEV_STATUS.NEEDS_BRAIN;
    task.events = [...(task.events || []), { at: Date.now(), stage: 'brain', message: scrub(reason || 'Kod hazırlamaq üçün model lazımdır.') }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  approve(id, note = '') {
    const task = this.get(id);
    if (!task || task.status !== DEV_STATUS.READY) return null;
    task.status = DEV_STATUS.APPROVED;
    task.approval = { at: Date.now(), verdict: 'approved', note: scrub(note).slice(0, 200) };
    task.events = [...(task.events || []), { at: Date.now(), stage: 'approval', message: 'İstifadəçi təsdiqlədi.' }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  reject(id, note = '') {
    const task = this.get(id);
    if (!task) return null;
    task.status = DEV_STATUS.REJECTED;
    task.approval = { at: Date.now(), verdict: 'rejected', note: scrub(note).slice(0, 200) };
    task.events = [...(task.events || []), { at: Date.now(), stage: 'approval', message: 'İstifadəçi rədd etdi.' }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  /** Təsdiqlənmiş tapşırığı buraxılışa hazır kimi qeyd edir (APK yenidən yığılmalıdır). */
  markApplied(id, version) {
    const task = this.get(id);
    if (!task || task.status !== DEV_STATUS.APPROVED) return null;
    task.status = DEV_STATUS.APPLIED;
    task.appliedVersion = String(version || '');
    task.events = [...(task.events || []), { at: Date.now(), stage: 'release', message: `Buraxılışa verildi: ${version || 'növbəti versiya'}.` }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  rollback(id, reason = '') {
    const task = this.get(id);
    if (!task) return null;
    if (![DEV_STATUS.APPLIED, DEV_STATUS.APPROVED, DEV_STATUS.READY, DEV_STATUS.FAILED].includes(task.status)) return null;
    task.status = DEV_STATUS.ROLLED_BACK;
    task.rollback = { at: Date.now(), reason: scrub(reason || 'İstifadəçi geri qaytardı.').slice(0, 200) };
    task.events = [...(task.events || []), { at: Date.now(), stage: 'rollback', message: 'Dəyişiklik geri qaytarıldı.' }].slice(-MAX_EVENTS);
    task.updatedAt = Date.now();
    this.save();
    return { ...task };
  }

  clear() {
    this.data = emptyStore();
    this.save();
  }

  stats() {
    const tasks = this.data.tasks;
    const by = (status) => tasks.filter((t) => t.status === status).length;
    return {
      total: tasks.length,
      ready: by(DEV_STATUS.READY),
      approved: by(DEV_STATUS.APPROVED),
      applied: by(DEV_STATUS.APPLIED),
      failed: by(DEV_STATUS.FAILED) + by(DEV_STATUS.ROLLED_BACK),
      waiting: by(DEV_STATUS.DRAFT) + by(DEV_STATUS.VERIFYING) + by(DEV_STATUS.NEEDS_BRAIN),
      files: [...new Set(tasks.flatMap((t) => (t.files || []).map((f) => f.path)))].slice(0, 12)
    };
  }
}

export const development = new DevelopmentSystem();

/** Söhbətdə göstərilən qısa mərhələ mətni. */
export function stageSentence(status) {
  switch (status) {
    case DEV_STATUS.DRAFT: return 'Yeni funksiya hazırlanır… Layihə araşdırılır.';
    case DEV_STATUS.VERIFYING: return 'Kodlaşdırma başladı — kod yoxlanılır.';
    case DEV_STATUS.READY: return 'Funksiya hazırlandı və testlərdən keçdi. Təsdiqinizi gözləyirəm.';
    case DEV_STATUS.NEEDS_BRAIN: return 'Kodu hazırlamaq üçün beyin (API açarı) lazımdır.';
    case DEV_STATUS.FAILED: return 'Yoxlama uğursuz oldu — dəyişiklik tətbiq edilmədi.';
    case DEV_STATUS.APPROVED: return 'Təsdiqləndi. Növbəti buraxılışa daxil ediləcək.';
    case DEV_STATUS.APPLIED: return 'Buraxılışa verildi.';
    case DEV_STATUS.ROLLED_BACK: return 'Dəyişiklik geri qaytarıldı.';
    case DEV_STATUS.REJECTED: return 'Tapşırıq rədd edildi.';
    default: return '';
  }
}
