/* Yaddaş qatı: profil, xatirələr, qeydlər və ayrı-ayrı söhbətlər.
   Hər şey bu brauzerin localStorage-ında saxlanılır; Google Drive qoşulubsa
   əlavə olaraq orada avtomatik ehtiyat nüsxəsi yaradılır. */

import { DEFAULT_SETTINGS, EVOLUTION, PROVIDERS } from './config.js';

const PROVIDER_IDS = Object.keys(PROVIDERS);

/* v2 → v3: köhnə açar OXUNUR və SİLİNMİR; v3 ayrı açarda saxlanılır.
   Rollback = v3 açarını silmək — v2 baytları yerində qalır. */
const LEGACY_STORAGE_KEY = 'jarvis.state.v2';
const STORAGE_KEY = 'jarvis.state.v3';
const BACKUP_KEY = 'jarvis.state.v3.backup';
/* Qəza-təhlükəsizliyi: v3 yazısı TAMAMLANDIQDAN sonra qoyulan marker.
   Marker yoxdursa v3 yarımçıq sayılır; karantin açarı isə üzərinə yazılan
   etibarsız v3-ü saxlayır (heç nə silinmir).
   Rollback niyyəti ayrıca davamlı markerdir: rollback başladıqdan sonra
   köhnə committed markeri v3-ü təsdiqləmir və növbəti açılış v2-dən bərpa edir. */
const COMMIT_KEY = 'jarvis.state.v3.committed';
const INCOMPLETE_KEY = 'jarvis.state.v3.incomplete';
const ROLLBACK_KEY = 'jarvis.state.v3.rolledback';
const STATE_VERSION = 3;
const MAX_MESSAGES = 400;
const DEFAULT_TITLE = 'Yeni söhbət';

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function defaultState() {
  return {
    version: STATE_VERSION,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    onboarded: false,
    profile: { name: '', city: 'Bakı', interests: [], about: '' },
    settings: { ...DEFAULT_SETTINGS },
    facts: [],
    notes: [],
    chats: [],
    activeChatId: null,
    audit: [],
    /* Diaqnostika: texniki hadisələr söhbət ekranına deyil, bura yazılır. */
    diagnostics: [],
    /* Silinmə qeydləri: silinmiş söhbət/qeyd başqa cihazdan geri qayıtmasın. */
    tombstones: { chats: {}, facts: {}, notes: {} }
  };
}

const MAX_DIAGNOSTICS = 120;
const MAX_TOMBSTONES = 300;

function safeParse(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/* Audit üçün: məxfi açar/məzmun daşıyan sahələr HƏMİŞƏ atılır. */
const AUDIT_SECRET_KEY_RE = /(pass|secret|token|api[-_]?key|authorization|credential|jks|keystore|pem)/i;
const AUDIT_CONTENT_KEY_RE = /^(content|text|message|messages|prompt|reply|body|html|title)$/i;
const AUDIT_SECRET_VALUE_RE = /(sk-|AIza|ghp_|Bearer\s|-----BEGIN)/i;

function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function sanitizeMeta(meta, depth = 0) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || depth > 1) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(meta)) {
    if (AUDIT_SECRET_KEY_RE.test(key) || AUDIT_CONTENT_KEY_RE.test(key)) continue;
    if (value == null || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'string') {
      out[key] = AUDIT_SECRET_VALUE_RE.test(value) ? '[redacted]' : value.slice(0, 160);
    } else if (typeof value === 'object') {
      const nested = sanitizeMeta(value, depth + 1);
      if (nested && Object.keys(nested).length) out[key] = nested;
    }
  }
  return out;
}

class Store {
  constructor() {
    this.state = defaultState();
    this.listeners = new Set();
    /* manual-recovery kilidi: rollback niyyəti aktivkən v2 yoxdursa,
       heç bir yazı edilmir və tətbiq boş profil kimi açılmır. */
    this.recovery = null;
    this.load();
  }

  load() {
    const saved = safeParse(localStorage.getItem(STORAGE_KEY));
    if (saved && this.isCompleteV3(saved)) {
      this.state = this.normalize(saved);
      this.recovery = null;
      return;
    }
    const rollback = this.rollbackInfo();
    /* Rollback niyyəti aktivkən v2 ya yoxdursa, ya da niyyətdəki
       sourceChecksum ilə bayt-bayt uyğun deyilsə, avtomatik miqrasiya
       MÜMKÜN DEYİL: fərqli məzmun əsas götürülmür, heç nə yazılmır və
       vəziyyət açıq şəkildə manual bərpa tələb edir (fail-closed). */
    if (rollback) {
      const source = this.rollbackSourceMatches(rollback);
      if (!source.ok) {
        this.lockManualRecovery(rollback, {
          v3Present: Boolean(saved),
          reason: source.actual ? 'rollback-source-mismatch' : 'rollback-source-missing',
          actualChecksum: source.actual
        });
        return;
      }
    }
    // v3 yoxdur, oxunmur və ya yarımçıqdır → v2-dən itkisiz miqrasiya (v2 toxunulmaz qalır).
    this.migrateFromV2();
  }

  /* Bərpa kilidi: heç nə yazılmır, silinmir; yalnız status qaytarılır. */
  lockManualRecovery(rollback, extra) {
    let backup = null;
    try { backup = localStorage.getItem(BACKUP_KEY); } catch { backup = null; }
    this.recovery = Object.freeze({
      status: 'manual-recovery-required',
      reason: (extra && extra.reason) || 'rollback-source-missing',
      required: true,
      rolledbackAt: rollback && Number.isInteger(rollback.at) ? rollback.at : null,
      sourceChecksum: rollback && rollback.sourceChecksum ? rollback.sourceChecksum : null,
      actualChecksum: extra && extra.actualChecksum ? extra.actualChecksum : null,
      v3Present: Boolean(extra && extra.v3Present),
      backupPresent: Boolean(backup),
      writesBlocked: true
    });
    this.state = defaultState();
    this.state.recoveryRequired = true;
  }

  recoveryStatus() {
    if (!this.recovery) return { status: 'ok', reason: null, required: false, writesBlocked: false };
    return { ...this.recovery };
  }

  /* Rollback niyyətindəki sourceChecksum cari v2 baytları ilə uyğundurmu?
     Niyyətdə hash yoxdursa və ya v2 oxunmursa → uyğunsuz (fail-closed). */
  rollbackSourceMatches(rollback) {
    if (!rollback || typeof rollback.sourceChecksum !== 'string' || !rollback.sourceChecksum) {
      return { ok: false, actual: null };
    }
    let raw = null;
    try { raw = localStorage.getItem(LEGACY_STORAGE_KEY); } catch { raw = null; }
    if (!raw) return { ok: false, actual: null };
    const actual = checksum(raw);
    return { ok: actual === rollback.sourceChecksum, actual };
  }

  /* v2 bərpa edildikdən sonra eyni instansda təhlükəsiz davam (yeni açılış kimidir). */
  resumeRecovery() {
    if (!this.recovery) return this.recoveryStatus();
    this.recovery = null;
    this.load();
    return this.recoveryStatus();
  }

  /* Tamamlanma markeri — yalnız v3 uğurla yazıldıqdan sonra qoyulur. */
  committedInfo() {
    try {
      const info = safeParse(localStorage.getItem(COMMIT_KEY));
      return info && Number(info.version) === STATE_VERSION ? info : null;
    } catch { return null; }
  }

  /* Davamlı rollback niyyəti: rollback-in ilk yazısı. Bir dəfə yazıldıqdan
     sonra həmin nəslin köhnə committed markeri v3-ü təsdiqləmir. */
  rollbackInfo() {
    try {
      const info = safeParse(localStorage.getItem(ROLLBACK_KEY));
      return info && Number(info.version) === STATE_VERSION ? info : null;
    } catch { return null; }
  }

  clearRollbackIntent() {
    try { localStorage.removeItem(ROLLBACK_KEY); } catch { /* marker qalır — commit.rolledbackAt uyğunluğu kifayətdir */ }
  }

  /* v3 yalnız yazının tamamlandığına dair sübut olduqda etibarlıdır:
     marker var (və varsa miqrasiya mənbəyi ilə uyğundur), ya da heç v2 yoxdur.
     Marker yoxdursa və v2 varsa → yarımçıq yazı sayılır, v2-dən bərpa edilir.
     Rollback niyyəti varsa, yalnız HƏMİN rollback-dan sonra yazılmış marker
     (rolledbackAt uyğunluğu) v3-ü təsdiqləyir — köhnə marker heç vaxt. */
  isCompleteV3(saved) {
    if (!saved || Number(saved.version) !== STATE_VERSION) return false;
    const commit = this.committedInfo();
    const rollback = this.rollbackInfo();
    if (rollback) return Boolean(commit && commit.rolledbackAt === rollback.at);
    if (commit) return saved.migration ? commit.sourceChecksum === saved.migration.sourceChecksum : true;
    try { return !localStorage.getItem(LEGACY_STORAGE_KEY); } catch { return false; }
  }

  /** v2 → v3: bütün sahələr saxlanılır; v2 və onun surəti rollback üçün yerində qalır. */
  migrateFromV2() {
    let raw = null;
    try { raw = localStorage.getItem(LEGACY_STORAGE_KEY); } catch { raw = null; }
    const saved = safeParse(raw);
    if (!saved) return false;            // yoxdur/pozulub — heç nə yazılmır, silinmir
    /* İkinci müdafiə (load-dan asılı olmayaraq): rollback niyyəti aktivkən
       yalnız niyyətdəki hasha bayt-bayt uyğun v2 miqrasiya olunur. */
    const rollback = this.rollbackInfo();
    if (rollback) {
      const source = this.rollbackSourceMatches(rollback);
      if (!source.ok) {
        let v3Present = false;
        try { v3Present = Boolean(localStorage.getItem(STORAGE_KEY)); } catch { v3Present = false; }
        this.lockManualRecovery(rollback, {
          v3Present,
          reason: source.actual ? 'rollback-source-mismatch' : 'rollback-source-missing',
          actualChecksum: source.actual
        });
        return false;
      }
    }
    this.quarantineIncompleteV3();       // etibarsız v3 üzərinə yazılmazdan əvvəl saxlanılır
    const migrated = this.normalize(saved);
    migrated.version = STATE_VERSION;
    migrated.migratedAt = Date.now();
    migrated.migration = {
      from: 2,
      to: STATE_VERSION,
      at: migrated.migratedAt,
      sourceKey: LEGACY_STORAGE_KEY,
      sourceLength: raw.length,
      sourceChecksum: checksum(raw),
      backupKey: BACKUP_KEY
    };
    try {
      if (!localStorage.getItem(BACKUP_KEY)) localStorage.setItem(BACKUP_KEY, raw);
    } catch { /* yer yoxdur — v2 açarı onsuz da toxunulmazdır */ }
    this.state = migrated;
    this.audit('store_migrated', {
      from: 2,
      to: STATE_VERSION,
      bytes: raw.length,
      checksum: migrated.migration.sourceChecksum
    });
    // v3 yazısı (save) uğurludursa tamamlanma markerini qoy; deyilsə marker YAZILMIR.
    // Rollback-dən sonrakı bərpada marker rollback nəslinə bağlanır; köhnə marker
    // etibarsız qalır və niyyət yalnız uğurlu commit-dən sonra təmizlənir.
    const committed = this.markCommitted(
      migrated.migration.sourceChecksum,
      rollback ? { rolledbackAt: rollback.at } : null
    );
    if (committed && rollback) this.clearRollbackIntent();
    return true;
  }

  /* Tamamlanma markeri yalnız v3 geri oxunub təsdiqləndikdən sonra qoyulur.
     Marker yazılmazsa növbəti açılış v3-ü yarımçıq sayıb v2-dən təhlükəsiz bərpa edir. */
  markCommitted(sourceChecksum, extra) {
    try {
      const persisted = safeParse(localStorage.getItem(STORAGE_KEY));
      if (!persisted || Number(persisted.version) !== STATE_VERSION) return false;
      const info = { version: STATE_VERSION, at: Date.now(), sourceChecksum: sourceChecksum || null };
      if (extra && Number.isInteger(extra.rolledbackAt)) info.rolledbackAt = extra.rolledbackAt;
      localStorage.setItem(COMMIT_KEY, JSON.stringify(info));
      return true;
    } catch { return false; }
  }

  /* Etibarsız/yarımçıq v3-ü üzərinə yazmazdan əvvəl karantinə saxla — heç nə itmir. */
  quarantineIncompleteV3() {
    try {
      const currentRaw = localStorage.getItem(STORAGE_KEY);
      if (!currentRaw || localStorage.getItem(INCOMPLETE_KEY)) return;
      if (this.isCompleteV3(safeParse(currentRaw))) return;
      localStorage.setItem(INCOMPLETE_KEY, currentRaw);
    } catch { /* oxunmur/yazılmır — v2 açarı onsuz da toxunulmazdır */ }
  }

  hasPersistedState() {
    try {
      return Boolean(
        localStorage.getItem(STORAGE_KEY) ||
        localStorage.getItem(LEGACY_STORAGE_KEY) ||
        localStorage.getItem(BACKUP_KEY) ||
        localStorage.getItem(ROLLBACK_KEY)
      );
    } catch { return false; }
  }

  /** Miqrasiyanın rollback üçün bütövlüyü (v2 və surəti dəyişməyib?). */
  migrationStatus() {
    const info = (this.state && this.state.migration) || null;
    let sourceIntact = null;
    let backupIntact = null;
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      const backup = localStorage.getItem(BACKUP_KEY);
      if (info && raw) sourceIntact = raw.length === info.sourceLength && checksum(raw) === info.sourceChecksum;
      if (info && backup) backupIntact = backup.length === info.sourceLength && checksum(backup) === info.sourceChecksum;
    } catch { /* oxunmur → null (fail-closed) */ }
    return {
      migrated: Boolean(info),
      from: info ? info.from : null,
      to: this.state ? this.state.version : null,
      sourceChecksum: info ? info.sourceChecksum : null,
      sourceIntact,
      backupIntact,
      committed: Boolean(this.committedInfo()),
      rolledBack: Boolean(this.rollbackInfo()),
      recovery: this.recovery ? this.recovery.status : 'ok'
    };
  }

  /** v3-ü silir, v2-ni bayt-bayt geri qaytarır. Bütövlük təsdiqlənməsə heç nə etmir.
      Rollback əvvəlcə DAVAMLI niyyət markeri yazır: proses istənilən addımda
      dayansa belə, növbəti açılış köhnə v3-ü diriltmir, v2-dən bərpa edir. */
  rollbackMigration() {
    if (this.recovery) return { ok: false, reason: 'manual-recovery-required' };
    const status = this.migrationStatus();
    if (!status.migrated) return { ok: false, reason: 'no-migration' };
    if (status.sourceIntact !== true || status.backupIntact !== true) {
      return { ok: false, reason: 'source-changed' };
    }
    // 1) Niyyət: bundan sonra köhnə committed markeri v3-ü təsdiqləmir.
    if (!this.rollbackInfo()) {
      try {
        localStorage.setItem(ROLLBACK_KEY, JSON.stringify({
          version: STATE_VERSION,
          at: Date.now(),
          sourceChecksum: status.sourceChecksum
        }));
      } catch {
        return { ok: false, reason: 'storage-error' };
      }
    }
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      // 2) v2-ni bayt-bayt qaytar, 3) v3-ü və köhnə tamamlanma markerini sil.
      localStorage.setItem(LEGACY_STORAGE_KEY, raw);
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(COMMIT_KEY);
    } catch {
      return { ok: false, reason: 'storage-error', pending: true };
    }
    const saved = safeParse(localStorage.getItem(LEGACY_STORAGE_KEY));
    this.state = saved ? this.normalize(saved) : defaultState();
    this.state.version = 2;
    return { ok: true, version: 2 };
  }

  /** Audit qeydi — yalnız metadatalar; sirr və söhbət məzmunu heç vaxt yazılmır. */
  audit(event, meta) {
    const name = String(event || '').trim().slice(0, 64);
    if (!name) return null;
    if (!Array.isArray(this.state.audit)) this.state.audit = [];
    const entry = { id: uid(), ts: Date.now(), event: name };
    const clean = sanitizeMeta(meta);
    if (clean && Object.keys(clean).length) entry.meta = clean;
    this.state.audit.push(entry);
    const cap = EVOLUTION.audit.maxEntries;
    if (this.state.audit.length > cap) this.state.audit.splice(0, this.state.audit.length - cap);
    this.save();
    return entry;
  }

  listAudit() { return (this.state.audit || []).map((e) => ({ ...e })); }

  /** Texniki hadisə — yalnız diaqnostika üçün; söhbət tarixçəsinə yazılmır. */
  diag(event, meta) {
    const name = String(event || '').trim().slice(0, 48);
    if (!name) return null;
    if (!Array.isArray(this.state.diagnostics)) this.state.diagnostics = [];
    const entry = { ts: Date.now(), event: name };
    const clean = sanitizeMeta(meta);
    if (clean && Object.keys(clean).length) entry.meta = clean;
    this.state.diagnostics.push(entry);
    if (this.state.diagnostics.length > MAX_DIAGNOSTICS) {
      this.state.diagnostics.splice(0, this.state.diagnostics.length - MAX_DIAGNOSTICS);
    }
    this.save();
    return entry;
  }

  listDiagnostics() { return (this.state.diagnostics || []).slice(); }

  /* ---------- silinmə qeydləri (tombstone) ---------- */
  tombstone(kind, id) {
    if (!id) return;
    if (!this.state.tombstones || typeof this.state.tombstones !== 'object') {
      this.state.tombstones = { chats: {}, facts: {}, notes: {} };
    }
    const bucket = this.state.tombstones[kind];
    if (!bucket || typeof bucket !== 'object') return;
    bucket[id] = Date.now();
    const ids = Object.keys(bucket);
    if (ids.length > MAX_TOMBSTONES) {
      ids.sort((a, b) => Number(bucket[a]) - Number(bucket[b]));
      for (const old of ids.slice(MAX_TOMBSTONES)) delete bucket[old];
    }
  }

  clearTombstone(kind, id) {
    const bucket = this.state.tombstones?.[kind];
    if (bucket && id && bucket[id]) delete bucket[id];
  }

  isTombstoned(kind, id) {
    const bucket = this.state.tombstones?.[kind];
    return Boolean(bucket && id && bucket[id]);
  }

  normalize(saved) {
    const base = defaultState();
    const state = {
      ...base,
      ...saved,
      updatedAt: Number(saved.updatedAt || saved.createdAt || base.updatedAt),
      profile: { ...base.profile, ...(saved.profile || {}) },
      settings: { ...base.settings, ...(saved.settings || {}) },
      facts: Array.isArray(saved.facts) ? saved.facts : [],
      notes: Array.isArray(saved.notes) ? saved.notes : [],
      chats: Array.isArray(saved.chats) ? saved.chats : [],
      diagnostics: Array.isArray(saved.diagnostics) ? saved.diagnostics.slice(-MAX_DIAGNOSTICS) : [],
      tombstones: {
        chats: { ...(saved.tombstones?.chats || {}) },
        facts: { ...(saved.tombstones?.facts || {}) },
        notes: { ...(saved.tombstones?.notes || {}) }
      },
      audit: Array.isArray(saved.audit)
        ? saved.audit.filter((e) => e && typeof e === 'object' && e.event).slice(-EVOLUTION.audit.maxEntries)
        : []
    };

    if (Number(saved.version || 2) !== STATE_VERSION) state.upgradedFrom = Number(saved.version) || 2;
    state.version = STATE_VERSION;

    // Köhnə versiyada tək `messages` massivi var idi — onu bir söhbətə köçürürük.
    if (!state.chats.length && Array.isArray(saved.messages) && saved.messages.length) {
      state.chats = [{
        id: uid(),
        title: this.titleFor(saved.messages),
        messages: saved.messages,
        createdAt: Number(saved.createdAt || Date.now()),
        updatedAt: Number(saved.updatedAt || Date.now())
      }];
      state.activeChatId = state.chats[0].id;
    }

    state.chats = state.chats
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({
        id: c.id || uid(),
        title: c.title || DEFAULT_TITLE,
        messages: Array.isArray(c.messages) ? c.messages : [],
        createdAt: Number(c.createdAt || Date.now()),
        updatedAt: Number(c.updatedAt || c.createdAt || Date.now())
      }));

    // NOVA: Gemini artıq istifadə olunmur — köhnə seçim itkisiz Groq-a keçir.
    if (state.settings.provider === 'gemini' || !PROVIDER_IDS.includes(state.settings.provider)) {
      state.settings.provider = 'groq';
      state.settings.model = '';
    }
    // Köhnə Groq model adı (413/TPM limiti verirdi) uyğun olanla əvəz olunur.
    if (state.settings.provider === 'groq' && /gpt-oss-120b/i.test(String(state.settings.model || ''))) {
      state.settings.model = 'llama-3.3-70b-versatile';
    }
    if (!state.settings.providerKeys || typeof state.settings.providerKeys !== 'object') {
      state.settings.providerKeys = {};
    }

    if (!state.chats.length) {
      const chat = { id: uid(), title: DEFAULT_TITLE, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
      state.chats = [chat];
      state.activeChatId = chat.id;
    }
    if (!state.chats.some((c) => c.id === state.activeChatId)) {
      state.activeChatId = state.chats[0].id;
    }
    return state;
  }

  save() {
    /* Manual bərpa kilidi: heç bir vəziyyət diskə yazılmır (v3 üzərinə yazılmaz). */
    if (this.recovery) {
      this.emit('recovery-locked');
      return false;
    }
    this.state.updatedAt = Date.now();
    let ok = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      ok = true;
    } catch (err) {
      console.warn('Yaddaş diskə yazıla bilmədi', err);
      this.emit('storage-error', err);
    }
    this.emit('change');
    return ok;
  }

  /* Google Drive-dan gələn vəziyyəti əvəz edir (sinxronizasiya üçün). */
  replaceState(saved) {
    if (this.recovery) return false;
    if (!saved || typeof saved !== 'object') return false;
    this.state = this.normalize(saved);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state)); } catch { /* yoxdur */ }
    this.emit('change');
    return true;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(type, detail) {
    this.listeners.forEach((fn) => fn(type, detail));
  }

  titleFor(messages) {
    const first = (messages || []).find((m) => m && m.role === 'user' && m.content);
    return first ? String(first.content).slice(0, 48) : DEFAULT_TITLE;
  }

  /* ---------- söhbətlər ---------- */
  createChat(title) {
    const chat = {
      id: uid(),
      title: title || DEFAULT_TITLE,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.chats.unshift(chat);
    this.state.activeChatId = chat.id;
    return chat;
  }

  ensureActive() {
    if (!Array.isArray(this.state.chats)) this.state.chats = [];
    let chat = this.state.chats.find((c) => c.id === this.state.activeChatId);
    if (!chat) {
      chat = this.createChat();
    }
    return chat;
  }

  activeChat() { return this.ensureActive(); }

  activeMessages() { return this.ensureActive().messages || []; }

  listChats() {
    return [...this.state.chats].sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  }

  newChat() {
    this.createChat();
    this.save();
    return this.activeChat();
  }

  switchChat(id) {
    if (!this.state.chats.some((c) => c.id === id)) return false;
    this.state.activeChatId = id;
    this.save();
    return true;
  }

  deleteChat(id) {
    const before = this.state.chats.length;
    this.tombstone('chats', id);
    this.state.chats = this.state.chats.filter((c) => c.id !== id);
    if (!this.state.chats.length) {
      this.createChat();
    } else if (!this.state.chats.some((c) => c.id === this.state.activeChatId)) {
      this.state.activeChatId = this.state.chats[0].id;
    }
    if (this.state.chats.length !== before) this.save();
    return true;
  }

  /* ---------- profil ---------- */
  setProfile(patch) {
    this.state.profile = { ...this.state.profile, ...patch };
    this.state.profile.interests = (this.state.profile.interests || [])
      .map((x) => String(x).trim())
      .filter(Boolean)
      .slice(0, 24);
    this.save();
  }

  /* ---------- tənzimləmələr ---------- */
  setSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.save();
  }

  /* ---------- xatirələr ---------- */
  addFact(text, tags = []) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const existing = this.state.facts.find(
      (f) => f.text.toLowerCase() === clean.toLowerCase()
    );
    if (existing) return existing;

    const fact = { id: uid(), text: clean.slice(0, 600), tags, ts: Date.now() };
    this.clearTombstone('facts', fact.id);
    this.state.facts.unshift(fact);
    if (this.state.facts.length > 200) this.state.facts.length = 200;
    this.save();
    return fact;
  }

  removeFact(id) {
    this.tombstone('facts', id);
    this.state.facts = this.state.facts.filter((f) => f.id !== id);
    this.save();
  }

  /* ---------- qeydlər ---------- */
  addNote(text) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const note = { id: uid(), text: clean.slice(0, 1200), ts: Date.now() };
    this.clearTombstone('notes', note.id);
    this.state.notes.unshift(note);
    this.save();
    return note;
  }

  removeNote(id) {
    this.tombstone('notes', id);
    this.state.notes = this.state.notes.filter((n) => n.id !== id);
    this.save();
  }

  /* ---------- söhbət ---------- */
  addMessage({ role, content, actions = null, tool = null, id = null }) {
    const chat = this.ensureActive();
    const msg = {
      id: id || uid(),
      role,
      content: String(content ?? ''),
      actions: actions || undefined,
      tool: tool || undefined,
      ts: Date.now()
    };
    chat.messages.push(msg);
    if (chat.messages.length > MAX_MESSAGES) {
      chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
    }
    chat.updatedAt = Date.now();
    if (!chat.title || chat.title === DEFAULT_TITLE) {
      if (role === 'user' && content) chat.title = String(content).slice(0, 48);
    }
    this.save();
    return msg;
  }

  clearConversation() {
    const chat = this.ensureActive();
    chat.messages = [];
    chat.updatedAt = Date.now();
    this.save();
  }

  /* Model üçün son mesajlar (şəkillər tarixçəyə yazılmır). */
  contextMessages(limit = 16) {
    const trimmed = this.activeMessages()
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-limit);
    return trimmed.map((m) => ({ role: m.role, content: m.content }));
  }

  /* Arxivdə axtarış — bütün söhbətlər üzrə. */
  searchArchive(query, limit = 6) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return [];
    const terms = q.split(/\s+/).filter((t) => t.length > 2);
    if (!terms.length) return [];

    const scored = [];
    for (const chat of this.state.chats) {
      for (const m of chat.messages || []) {
        if (m.role !== 'user' && m.role !== 'assistant') continue;
        const text = String(m.content || '').toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (text.includes(t)) score += 1;
        }
        if (score > 0) scored.push({ ...m, score });
      }
    }
    return scored
      .sort((a, b) => b.score - a.score || b.ts - a.ts)
      .slice(0, limit)
      .map((m) => ({ role: m.role, content: m.content, ts: m.ts }));
  }

  /* ---------- ixrac / import ---------- */
  exportJSON() {
    return JSON.stringify(
      {
        app: 'NOVA',
        version: this.state.version,
        exportedAt: new Date().toISOString(),
        profile: this.state.profile,
        facts: this.state.facts,
        notes: this.state.notes,
        chats: this.state.chats,
        activeChatId: this.state.activeChatId,
        tombstones: this.state.tombstones,
        settings: (() => {
          const safe = { ...this.state.settings };
          delete safe.apiKey;
          delete safe.providerKeys;
          delete safe.driveClientSecret;
          delete safe.searchKey;
          return safe;
        })()
        // API açarları bilərəkdən ixrac olunmur.
      },
      null,
      2
    );
  }

  importJSON(text) {
    const data = safeParse(text);
    if (!data) throw new Error('Fayl oxuna bilmədi — düzgün JSON deyil.');
    if (data.profile) this.state.profile = { ...this.state.profile, ...data.profile };
    if (Array.isArray(data.facts)) {
      const seen = new Set(this.state.facts.map((f) => f.text.toLowerCase()));
      for (const f of data.facts) {
        const clean = String(f.text || '').trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        this.state.facts.push({ id: uid(), text: clean, tags: [], ts: f.ts || Date.now() });
      }
    }
    if (Array.isArray(data.notes)) {
      for (const n of data.notes) {
        const clean = String(n.text || '').trim();
        if (clean) this.state.notes.push({ id: uid(), text: clean, ts: n.ts || Date.now() });
      }
    }
    if (data.tombstones && typeof data.tombstones === 'object') {
      for (const kind of ['chats', 'facts', 'notes']) {
        for (const [id, ts] of Object.entries(data.tombstones[kind] || {})) {
          this.tombstone(kind, id);
          if (Number(ts) > Number(this.state.tombstones[kind][id] || 0)) this.state.tombstones[kind][id] = Number(ts);
        }
      }
    }
    if (Array.isArray(data.chats) && data.chats.length) {
      for (const c of data.chats) {
        const messages = Array.isArray(c.messages) ? c.messages : [];
        if (!messages.length) continue;
        this.state.chats.push({
          id: uid(),
          title: c.title || this.titleFor(messages),
          messages: messages
            .filter((m) => m && ['user', 'assistant'].includes(m.role))
            .map((m) => ({ id: uid(), role: m.role, content: String(m.content || '').slice(0, 12000), ts: m.ts || Date.now() })),
          createdAt: Number(c.createdAt || Date.now()),
          updatedAt: Number(c.updatedAt || Date.now())
        });
      }
    }
    if (Array.isArray(data.messages) && data.messages.length) {
      const chat = this.createChat(this.titleFor(data.messages));
      for (const m of data.messages) {
        if (!m || !['user', 'assistant'].includes(m.role)) continue;
        chat.messages.push({
          id: uid(),
          role: m.role,
          content: String(m.content || '').slice(0, 12000),
          ts: m.ts || Date.now()
        });
      }
    }
    this.save();
  }

  resetAll() {
    this.state = defaultState();
    this.save();
  }
}

/* ---------------- birləşdirmə (Drive / import) ---------------- */

function mergeTombstones(a, b) {
  const out = { chats: {}, facts: {}, notes: {} };
  for (const kind of ['chats', 'facts', 'notes']) {
    for (const src of [a?.[kind] || {}, b?.[kind] || {}]) {
      for (const [id, ts] of Object.entries(src)) {
        out[kind][id] = Math.max(Number(out[kind][id] || 0), Number(ts || 0));
      }
    }
  }
  return out;
}

function newer(a, b) {
  return Number(a?.updatedAt || a?.ts || 0) >= Number(b?.updatedAt || b?.ts || 0) ? a : b;
}

function mergeChats(localChats, remoteChats, tombstones) {
  const byId = new Map();
  let added = 0;
  let updated = 0;
  for (const chat of [...(localChats || []), ...(remoteChats || [])]) {
    if (!chat || !chat.id) continue;
    if (tombstones.chats[chat.id]) continue;
    const existing = byId.get(chat.id);
    if (!existing) {
      byId.set(chat.id, {
        ...chat,
        messages: Array.isArray(chat.messages) ? [...chat.messages] : []
      });
      continue;
    }
    const seen = new Set(existing.messages.map((m) => m.id || `${m.role}:${m.ts}:${String(m.content).slice(0, 40)}`));
    let changed = false;
    for (const msg of chat.messages || []) {
      if (!msg) continue;
      const key = msg.id || `${msg.role}:${msg.ts}:${String(msg.content).slice(0, 40)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      existing.messages.push(msg);
      changed = true;
    }
    if (changed) updated += 1;
    existing.messages.sort((x, y) => Number(x.ts || 0) - Number(y.ts || 0));
    const winner = newer(existing, chat);
    existing.title = winner.title || existing.title;
    existing.updatedAt = Math.max(Number(existing.updatedAt || 0), Number(chat.updatedAt || 0));
    existing.createdAt = Math.min(Number(existing.createdAt || Date.now()), Number(chat.createdAt || Date.now()));
  }
  added = Math.max(0, byId.size - (localChats || []).filter((c) => byId.has(c?.id)).length);
  return { chats: [...byId.values()], added, updated };
}

function mergeList(localList, remoteList, tombstones) {
  const out = [];
  const seenIds = new Set();
  const seenText = new Set();
  let added = 0;
  for (const item of [...(localList || []), ...(remoteList || [])]) {
    if (!item) continue;
    const id = item.id || '';
    if (id && tombstones[id]) continue;
    const text = String(item.text || '').trim().toLowerCase();
    if (!text) continue;
    if (id && seenIds.has(id)) continue;
    if (seenText.has(text)) continue;
    if (id) seenIds.add(id);
    seenText.add(text);
    if (!(localList || []).some((x) => (id && x?.id === id) || String(x?.text || '').trim().toLowerCase() === text)) added += 1;
    out.push(item);
  }
  return { list: out, added };
}

/**
 * Lokal və uzaq yaddaşı ikiistiqamətli birləşdirir: heç bir tərəf kor-koranə
 * digərini əvəz etmir. Silinmiş qeydlər tombstone səbəbiylə geri qayıtmır.
 * Xəta halında lokal vəziyyət toxunulmaz qalır.
 * @returns {{state: Object, report: {chatsAdded:number, chatsUpdated:number, factsAdded:number, notesAdded:number, conflicts:number}}}
 */
export function mergeStates(local, remote) {
  if (!remote || typeof remote !== 'object') {
    return { state: local, report: { chatsAdded: 0, chatsUpdated: 0, factsAdded: 0, notesAdded: 0, conflicts: 0 } };
  }
  const base = local && typeof local === 'object' ? local : defaultState();
  const tombstones = mergeTombstones(base.tombstones, remote.tombstones);
  const chatMerge = mergeChats(base.chats, remote.chats, tombstones);
  const factMerge = mergeList(base.facts, remote.facts, tombstones.facts);
  const noteMerge = mergeList(base.notes, remote.notes, tombstones.notes);

  const localProfile = base.profile || {};
  const remoteProfile = remote.profile || {};
  const profile = { ...remoteProfile, ...localProfile };
  for (const key of ['name', 'city', 'about']) {
    if (!String(profile[key] || '').trim()) profile[key] = remoteProfile[key] || localProfile[key] || '';
  }
  profile.interests = [...new Set([
    ...(Array.isArray(localProfile.interests) ? localProfile.interests : []),
    ...(Array.isArray(remoteProfile.interests) ? remoteProfile.interests : [])
  ].map((x) => String(x).trim()).filter(Boolean))];

  /* Tənzimləmələr: lokal üstündür (provayder, səs, açar). Yalnız lokalda boş
     olan ümumi sahələr uzaqdan götürülür. Sirr heç vaxt uzaqdan yazılmır. */
  const settings = { ...(base.settings || {}) };
  const remoteSettings = remote.settings || {};
  for (const [key, value] of Object.entries(remoteSettings)) {
    if (/(key|secret|token)/i.test(key)) continue;
    if (settings[key] === undefined || settings[key] === '' || settings[key] === null) settings[key] = value;
  }

  const activeChatId = chatMerge.chats.some((c) => c.id === base.activeChatId)
    ? base.activeChatId
    : (chatMerge.chats[0]?.id || null);

  const conflicts = (chatMerge.updated > 0 ? 1 : 0) +
    (factMerge.added > 0 && (remote.facts || []).length && (base.facts || []).length ? 1 : 0);

  return {
    state: {
      ...base,
      profile,
      settings,
      facts: factMerge.list,
      notes: noteMerge.list,
      chats: chatMerge.chats.length ? chatMerge.chats : base.chats,
      activeChatId,
      tombstones,
      updatedAt: Date.now()
    },
    report: {
      chatsAdded: chatMerge.added,
      chatsUpdated: chatMerge.updated,
      factsAdded: factMerge.added,
      notesAdded: noteMerge.added,
      conflicts
    }
  };
}

export const store = new Store();
export { uid };
