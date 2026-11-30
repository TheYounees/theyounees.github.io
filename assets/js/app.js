/* NOVA — tətbiq axını: hadisələr, göndərmə, səs, tənzimləmələr və məlumat qorunması. */

import { store } from './store.js';
import { ui, $ } from './ui.js';
import { voice } from './voice.js';
import {
  APP,
  PROVIDERS,
  providerConfig,
  keyForProvider,
  EVOLUTION,
  EVOLUTION_STAGES,
  evolutionEnabled,
  evolutionStageEnabled
} from './config.js';
import { classifyTask } from './router.js';
import { TOOL_DEFS, executeTool, getLastApp, getLastNav } from './tools.js';
import { parseLocalCommand } from './commands.js';
import { parseIntent, confirmText, INTENT } from './intent.js';
import { development, DEV_STATUS, stageSentence } from './evolution.js';
import { buildSystemPrompt, runTurn, chatRequest, fetchModels, pickModel } from './llm.js';
import { drive } from './drive.js';

/* ---------------- giriş (parol hash-i ilə) ---------------- */
const AUTH_KEY = 'jarvis.auth';
const AUTH_TOKEN = 'jv3-ok';
const AUTH_USER = 'yunis';
const AUTH_PASS_HASH = '8188f95e28867900';

/** WebView-da crypto.subtle olmasa da işləyən sadə hash (parol açıq saxlanmır). */
function passHash(pass) {
  const text = 'jarvis|' + String(pass) + '|v3';
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a ^= c;
    a = Math.imul(a, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2654435761) >>> 0;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

function isAuthed() {
  try {
    if (localStorage.getItem(AUTH_KEY) === AUTH_TOKEN) return true;
    return Boolean(window.JarvisNative?.isAuthedNative?.());
  } catch { return false; }
}

function showAuthGate() {
  const gate = $('#auth-gate');
  gate.hidden = false;
  const user = $('#auth-user');
  const pass = $('#auth-pass');
  const err = $('#auth-error');
  const go = $('#auth-go');
  if (user.value) pass.focus(); else user.focus();
  const submit = () => {
    const name = user.value.trim();
    if (!name || !pass.value) {
      err.textContent = 'İstifadəçi adı və şifrəni yazın.';
      err.hidden = false;
      return;
    }
    go.disabled = true;
    const okUser = name.toLowerCase() === AUTH_USER;
    const okPass = passHash(pass.value) === AUTH_PASS_HASH;
    if (okUser && okPass) {
      try { localStorage.setItem(AUTH_KEY, AUTH_TOKEN); } catch { /* yoxdur */ }
      try { window.JarvisNative?.setAuth?.(true); } catch { /* yoxdur */ }
      document.documentElement.classList.add('authed');
      gate.hidden = true;
      location.reload();
      return;
    }
    err.textContent = 'İstifadəçi adı və ya şifrə yanlışdır.';
    err.hidden = false;
    pass.value = '';
    pass.focus();
    go.disabled = false;
  };
  go.addEventListener('click', submit);
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

function nativeBridge() {
  try { return window.JarvisNative?.available?.() ? window.JarvisNative : null; } catch { return null; }
}

/* ---------------- E0: evolution kill switch (defolt OFF) ---------------- */

let evolutionState = Object.freeze({ enabled: false, stages: Object.freeze([]), reason: 'not-initialized' });

function evolutionFlags() {
  try {
    return {
      kill: localStorage.getItem(EVOLUTION.killKey),
      optIn: localStorage.getItem(EVOLUTION.optInKey)
    };
  } catch {
    return { kill: '1', optIn: null };   // oxunmursa fail-closed → OFF
  }
}

/** Boot-da bir dəfə: qapı vəziyyəti + audit. Heç bir evolution modulu yüklənmir. */
function initEvolutionGate() {
  const flags = evolutionFlags();
  const enabled = evolutionEnabled(store.state.settings, flags);
  evolutionState = Object.freeze({
    enabled,
    stages: Object.freeze(EVOLUTION_STAGES.filter((s) => evolutionStageEnabled(s, store.state.settings, flags))),
    reason: enabled ? 'opt-in' : 'disabled'
  });
  document.documentElement.setAttribute('data-evolution', enabled ? 'on' : 'off');
  store.audit(enabled ? 'evolution_enabled' : 'evolution_disabled', {
    schemaVersion: EVOLUTION.schemaVersion,
    kill: flags.kill === '1' || flags.kill === 'true',
    stages: evolutionState.stages.join(',') || 'none'
  });
  return evolutionState;
}

/** Gələcək evolution giriş nöqtələri üçün yeganə qapı. OFF → heç nə işə düşmür. */
function evolutionGate(action) {
  if (evolutionState.enabled) return true;
  store.audit('evolution_blocked', { action: String(action || 'unknown').slice(0, 64) });
  return false;
}

window.__jarvisEvolution = Object.freeze({
  status: () => ({ enabled: evolutionState.enabled, stages: [...evolutionState.stages], reason: evolutionState.reason }),
  gate: evolutionGate
});

let busy = false;
let pendingImage = null;
let pendingImageData = null;
let abortCtrl = null;
let waitTimer = null;
let thinkTimer = null;
let lastRoute = null;
/* Həssas əməliyyat (zəng/SMS) üçün gözləyən təsdiq. */
let pendingConfirm = null;

/* ---------------- inkişaf sistemi qapısı ---------------- */

function evolutionFlagsNow() {
  return evolutionFlags();
}

function setEvolutionOptIn(on) {
  try {
    if (on) {
      localStorage.setItem(EVOLUTION.optInKey, '1');
      localStorage.removeItem(EVOLUTION.killKey);
    } else {
      localStorage.removeItem(EVOLUTION.optInKey);
    }
  } catch { /* yaddaş yoxdur → qapı bağlı qalır */ }
  store.setSettings({ evolution: { ...(store.state.settings.evolution || {}), enabled: Boolean(on), schemaVersion: EVOLUTION.schemaVersion } });
  initEvolutionGate();
  refreshDevelopmentPanel();
  refreshEvolutionLabel();
}

function setEvolutionKill(on) {
  try {
    if (on) localStorage.setItem(EVOLUTION.killKey, '1');
    else localStorage.removeItem(EVOLUTION.killKey);
  } catch { /* yoxdur */ }
  initEvolutionGate();
  refreshDevelopmentPanel();
  refreshEvolutionLabel();
}

function refreshEvolutionLabel() {
  const el = $('#evolution-state');
  if (!el) return;
  const kill = evolutionFlagsNow().kill === '1';
  el.textContent = kill
    ? 'kill switch ilə dayandırılıb'
    : evolutionState.enabled ? 'aktiv (istifadəçi razılığı ilə)' : 'söndürülüb';
}

function refreshDevelopmentPanel() {
  ui.renderDevelopment({
    gate: {
      enabled: evolutionState.enabled,
      kill: evolutionFlagsNow().kill === '1'
    },
    stats: development.stats(),
    tasks: development.list(),
    version: `${APP.version} (${APP.versionCode})`
  });
}

/** Mətn inkişaf tapşırığı istəyirmi? Yalnız açıq niyyət qəbul olunur.
   Üç şərt birlikdə: (1) NOVA-nın özü hədəfdir, (2) funksiya/imkan sözü var,
   (3) yaratma/əlavə etmə felidir. */
function isDevelopmentRequest(text) {
  const n = String(text || '').toLowerCase().replace(/[əıöüşçğ]/g, (c) => ({ ə: 'e', ı: 'i', ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g' }[c]));
  if (/(inkisaf|evolution)\s+sistemi/.test(n) && !/(elave|hazirla|yarat|qur)/.test(n)) return false;
  if (/nece|nəcə|izah|nedir|nədir/.test(n)) return false;
  const self = /(ozune|ozun|ozunu|oz|nova-?ya|nova ucun|sene|sənə)/.test(n);
  const capability = /(funksiya|funksional|xususiyyet|imkan|bacariq|modul|qat|sistem)/.test(n);
  const build = /(elave|yarat|hazirla|qur|duzelt|tekmillesdir|yenile|kodlasdir|yaz|et)/.test(n);
  return self && capability && build;
}

const TOOL_LABELS = {
  get_time: 'vaxt',
  get_weather: 'hava',
  web_search: 'veb axtarış',
  calculate: 'hesablama',
  set_timer: 'taymer',
  remember: 'yaddaş',
  recall_memory: 'yaddaş axtarışı',
  add_note: 'qeyd',
  update_profile: 'profil',
  device_action: 'cihaz əmri'
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function activeProvider() {
  return PROVIDERS[store.state.settings.provider] || PROVIDERS.custom;
}

function needsKey() {
  return activeProvider().needsKey;
}

/** Texniki hadisə → yalnız diaqnostika. Söhbət tarixçəsinə yazılmır. */
function diag(event, meta) {
  const entry = store.diag(event, meta);
  if (entry) ui.renderDiagnostics(store.listDiagnostics());
}

/* ---------------- ilkin qurulum ---------------- */

/* Rollback niyyəti aktivkən v2 yoxdursa: boş profil/onboarding GÖSTƏRİLMİR,
   heç nə yazılmır; yalnız açıq manual bərpa tələbi göstərilir. */
function showRecoveryRequired(recovery) {
  document.documentElement.classList.remove('authed');
  document.documentElement.setAttribute('data-recovery', recovery.status);
  const box = document.createElement('section');
  box.id = 'recovery-required';
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-modal', 'true');
  box.dataset.recoveryStatus = recovery.status;
  box.dataset.recoveryReason = recovery.reason;
  box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:#0b1020;color:#e8ecf6;font:15px/1.55 system-ui,sans-serif;';
  const card = document.createElement('div');
  card.style.cssText = 'max-width:600px;border:1px solid #3a4a78;border-radius:14px;padding:22px 24px;background:#121a33;';
  const title = document.createElement('h2');
  title.style.cssText = 'margin:0 0 12px;font-size:19px;';
  title.textContent = 'Manual bərpa tələb olunur';
  const p1 = document.createElement('p');
  p1.textContent = 'Rollback başlanıb, amma “jarvis.state.v2” tapılmadı. Buna görə yaddaş avtomatik dəyişdirilmir və boş profil açılmır.';
  const p2 = document.createElement('p');
  p2.textContent = '“jarvis.state.v3”, backup və rollback qeydləri toxunulmaz saxlanılır. “jarvis.state.v2” açarını backup-dan bərpa edin, sonra tətbiqi yenidən açın.';
  const p3 = document.createElement('p');
  p3.style.cssText = 'margin:16px 0 0;opacity:.72;font-size:13px;';
  p3.textContent = `Status: ${recovery.status} · Səbəb: ${recovery.reason}`;
  card.append(title, p1, p2, p3);
  box.append(card);
  document.body.replaceChildren(box);
  window.__jarvisRecovery = Object.freeze({ status: () => store.recoveryStatus() });
}

function init() {
  initEvolutionGate();
  if (!isAuthed()) {
    document.documentElement.classList.remove('authed');
    showAuthGate();
    return;
  }
  const recovery = store.recoveryStatus();
  if (recovery.required) {
    showRecoveryRequired(recovery);
    return;
  }
  document.documentElement.classList.add('authed');
  ui.boot();
  ui.levelProvider = () => voice.getLevel();
  ui.onQuickAction = (text) => {
    const input = $('#input');
    input.value = '';
    autoGrow(input);
    send(text);
  };

  voice.handlers = {
    language: 'az-AZ',
    onSpeakStart: () => {
      ui.setCoreState('speaking', 'Danışıram…');
      ui.setStatus('Danışıram…');
    },
    onSpeakEnd: () => {
      if (!busy) {
        ui.setCoreState('idle', 'Hazırdır');
        ui.setStatus(modeLabel());
      }
      restartWake();
    },
    onVoices: (voices) => ui.populateVoices(voices, store.state.settings.voiceUri),
    onWakeError: (msg) => ui.toast(msg, 'err')
  };

  voice.initVoices();
  // Telefon yaddaşındaki ehtiyat nüsxə: ad və açar bir dəfə soruşulsun.
  const nat = nativeBridge();
  if (nat?.loadPrefs) {
    try {
      const raw = nat.loadPrefs();
      if (raw) {
        const backup = JSON.parse(raw);
        const localTs = Number(store.state.updatedAt || 0);
        const backupTs = Number(backup?.updatedAt || 0);
        const empty = !store.hasPersistedState();
        if (empty || !store.state.onboarded || backupTs > localTs) store.replaceState(backup);
      }
    } catch { /* nüsxə yoxdur */ }
  }
  drive.setClientId(store.state.settings.driveClientId || '');
  drive.setClientSecret(store.state.settings.driveClientSecret || '');
  ui.fillProfileFields(store.state.profile);
  ui.renderMemory(store.state);
  ui.renderChats(store.listChats(), store.state.activeChatId);
  ui.setMuteState(!store.state.settings.speak);
  ui.setWakeState(Boolean(store.state.settings.wakeWord));

  restoreTranscript();
  bindEvents();
  adaptPlatformUi();
  showShellInfo();
  refreshAssistantState();
  refreshStatusPanel();
  ui.setStatus(modeLabel());
  ui.renderDiagnostics(store.listDiagnostics());
  ui.setDrawerVersion(APP.version);
  refreshDevelopmentPanel();
  refreshEvolutionLabel();
  showReleaseInfo();

  // Köhnə versiyadan qalmış provayder (məs. Gemini) artıq yoxdursa — Groq.
  if (!PROVIDERS[store.state.settings.provider]) {
    store.setSettings({ provider: 'groq', model: '' });
  }

  if (!store.state.onboarded) {
    const ob = $('#onboarding');
    if (ob) ob.hidden = false;
    $('#ob-provider').value = store.state.settings.provider;
    $('#ob-name').value = store.state.profile.name || '';
    updateProviderHints('#ob-provider', '#ob-key', '#ob-hint');
  } else {
    ui.setStatus(modeLabel());
    if (store.state.settings.wakeWord) startWake();
  }

  store.subscribe((type) => {
    if (type === 'change') {
      ui.renderMemory(store.state);
      ui.renderChats(store.listChats(), store.state.activeChatId);
      refreshStatusPanel();
      if (drive.isConnected()) drive.scheduleSync(store.state);
      const nb = nativeBridge();
      if (nb?.savePrefs) {
        try { nb.savePrefs(JSON.stringify(store.state)); } catch { /* yoxdur */ }
      }
    }
  });

  window.__jarvisWake = () => {
    try {
      if (busy) return;
      const name = store.state.profile.name || 'Yunis';
      const greeting = `Salam, ${name}. Mən NOVA-yam. Buyurun, sizi dinləyirəm.`;
      ui.setCoreState('speaking', 'Salamlayıram…');
      voice.speak(greeting);
      ui.addJarvisMessage(greeting);
      setTimeout(() => {
        const mic = document.querySelector('#btn-mic');
        if (mic && !busy) mic.click();
      }, 1500);
    } catch { /* yoxdur */ }
  };

  // Google Drive callback (OAuth redirect) yoxlanılır.
  (async () => {
    try {
      const ok = await drive.handleCallback();
      if (ok) {
        ui.toast('Google Drive bağlandı. Yaddaş birləşdirilir…');
        await syncFromDrive();
        refreshDriveStatus();
      }
    } catch (err) {
      ui.toast(err.message || 'Google Drive xətası.', 'err');
    }
  })();

  if (drive.isConnected()) {
    (async () => {
      try {
        await syncFromDrive();
        refreshDriveStatus();
      } catch (err) {
        ui.toast(err.message || 'Drive sinxronizasiyası alınmadı.', 'err');
      }
    })();
  }

  // APK: Google OAuth xarici brauzerdə tamamlanır, nəticə azjarvis:// deep link ilə qayıdır.
  window.__jarvisNative = window.__jarvisNative || {};
  window.__jarvisNative.onDriveRedirect = async (url) => {
    try {
      const ok = await drive.handleRedirect(url);
      if (ok) {
        ui.toast('Google Drive bağlandı. Yaddaş birləşdirilir…');
        await syncFromDrive();
        refreshDriveStatus();
      }
    } catch (err) {
      ui.toast(err.message || 'Google Drive xətası.', 'err');
    }
  };

  // APK: native fayl seçicisindən gələn JSON məzmunu.
  window.__jarvisImportFile = (name, text) => {
    try {
      applyImport(text);
      ui.toast(`Bərpa tamamlandı${name ? ': ' + name : ''}.`);
    } catch (err) {
      ui.toast(err.message || 'Bərpa alınmadı.', 'err');
    }
  };

  drive.onEvent((type, detail) => {
    if (type === 'opening') {
      ui.toast('Google girişi brauzerdə açıldı. Girişi tamamlayın və tətbiqə qayıdın.');
      return;
    }
    if (type === 'connected' || type === 'disconnected' || type === 'synced' || type === 'pulled' || type === 'error') {
      refreshDriveStatus();
      refreshStatusPanel();
      if (type === 'error') {
        diag('drive_error', { detail: String(detail || '').slice(0, 140) });
        ui.toast('Drive: ' + (detail || 'xəta'), 'err');
      }
    }
  });

  registerServiceWorker();
  window.addEventListener('jarvis:timer', onTimerComplete);
  exposeApkDownload();
  refreshKeyChip();
}

/** Drive ilə ikiistiqamətli birləşdirmə və nəticənin istifadəçiyə bildirilməsi. */
async function syncFromDrive() {
  const merged = await drive.pullAndMerge(store.state);
  if (merged && merged !== store.state) {
    store.replaceState(merged);
    ui.fillProfileFields(store.state.profile);
    restoreTranscript();
    ui.renderMemory(store.state);
    ui.renderChats(store.listChats(), store.state.activeChatId);
  }
  const report = drive.lastReport;
  if (report) {
    const parts = [];
    if (report.chatsAdded) parts.push(`${report.chatsAdded} yeni söhbət`);
    if (report.chatsUpdated) parts.push(`${report.chatsUpdated} söhbət birləşdirildi`);
    if (report.factsAdded) parts.push(`${report.factsAdded} xatirə`);
    if (report.notesAdded) parts.push(`${report.notesAdded} qeyd`);
    if (parts.length) {
      ui.toast(`Sinxronizasiya: ${parts.join(', ')}.`);
      diag('drive_merge', { ...report });
    } else {
      diag('drive_sync_clean', {});
    }
  }
  refreshStatusPanel();
}

function formatWhen(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts));
  try {
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch { return '—'; }
}

/** Status kartı: model, provayder, API, yaddaş və Drive — söhbətdən ayrı. */
function refreshStatusPanel() {
  const cfg = providerConfig(store.state.settings);
  const model = store.state.settings.model || cfg.model || 'avtomatik';
  const api = store.state.settings.apiKey
    ? 'bağlantı hazır'
    : (cfg.needsKey ? 'açar yoxdur' : 'açar lazım deyil');
  const driveStatus = drive.status ? drive.status() : { connected: false };
  ui.renderStatus({
    model,
    provider: cfg.label,
    api,
    memory: `${store.listChats().length} söhbət · ${store.state.facts.length} xatirə`,
    drive: driveStatus.connected
      ? (driveStatus.fresh ? 'qoşulub' : 'qoşulub · sessiya yenilənir')
      : (drive.getClientId() ? 'qoşulmayıb' : 'ayarlanmayıb'),
    sync: formatWhen(driveStatus.lastSyncAt)
  });
}

function refreshDriveStatus() {
  const redirectEl = document.querySelector('#st-drive-redirect');
  if (redirectEl) redirectEl.textContent = drive.redirectUri();
  const el = document.querySelector('#st-drive-status');
  const lastEl = document.querySelector('#st-drive-last');
  const status = drive.status ? drive.status() : {};
  if (el) {
    if (drive.isConnected()) {
      el.textContent = 'Google Drive qoşulub — yaddaş ikiistiqamətli sinxronlaşdırılır.';
    } else if (drive.getClientId()) {
      el.textContent = 'Google Drive qoşulmayıb. "Google Drive bağla" düyməsi ilə bağlayın.';
    } else {
      el.textContent = 'Google Drive qoşulmayıb.';
    }
  }
  if (lastEl) {
    const report = status.lastReport;
    const merged = report && (report.chatsAdded || report.chatsUpdated || report.factsAdded || report.notesAdded)
      ? ` · birləşdirmə: +${report.chatsAdded} söhbət, +${report.factsAdded} xatirə`
      : '';
    lastEl.textContent = `Son sinxronizasiya: ${formatWhen(status.lastSyncAt)}${merged}${status.lastError ? ' · xəta: ' + status.lastError : ''}`;
  }
}

/** Açar yoxdursa yuxarıda görünən "açarı qoş" düyməsi. */
function refreshKeyChip() {
  const quick = $('#quick');
  if (!quick) return;
  const existing = $('#key-chip');
  if (store.state.settings.apiKey) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const chip = document.createElement('button');
  chip.id = 'key-chip';
  chip.type = 'button';
  chip.className = 'chip chip-key';
  chip.textContent = '🔑 API açarını qoş';
  chip.addEventListener('click', () => openSettings());
  quick.prepend(chip);
}

function modeLabel() {
  const cfg = providerConfig(store.state.settings);
  if (cfg.needsKey && !store.state.settings.apiKey) return 'Açar lazımdır — Tənzimləmələr';
  const model = store.state.settings.model || cfg.model;
  return lastRoute?.model && lastRoute.model !== model
    ? `${lastRoute.providerLabel} · ${lastRoute.model}`
    : `${cfg.label} · ${model || 'avtomatik'}`;
}

function renderChats() {
  ui.renderChats(store.listChats(), store.state.activeChatId);
}

function openChat(id) {
  if (id === store.state.activeChatId) { ui.closeDrawer(); return; }
  if (!store.switchChat(id)) return;
  ui.clearTranscript();
  restoreTranscript();
  ui.closeDrawer();
  ui.setStatus(modeLabel());
}

function newChat() {
  store.newChat();
  ui.clearTranscript();
  ui.renderEmptyState();
  ui.closeDrawer();
  ui.toast('Yeni söhbət açıldı.');
}

function deleteChat(id) {
  if (!confirm('Bu söhbət silinsin?')) return;
  store.deleteChat(id);
  if (id === store.state.activeChatId) {
    ui.clearTranscript();
    restoreTranscript();
  }
}

function restoreTranscript() {
  const messages = store.activeMessages().slice(-60);
  if (!messages.length) {
    ui.renderEmptyState();
    return;
  }
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    ui.addMessage({ role: m.role, content: m.content, actions: m.actions || [] });
  }
  ui.scrollToBottom(true);
}

/* ---------------- göndərmə ---------------- */

async function send(text) {
  const content = String(text ?? '').trim();
  if (!content || busy) return;

  busy = true;
  abortCtrl = new AbortController();
  voice.stopSpeaking();

  const settings = store.state.settings;
  const history = store.contextMessages(settings.historyLimit || 16);
  const imageData = pendingImageData;

  ui.addUserMessage(content);
  store.addMessage({ role: 'user', content });

  if (pendingImageData) clearImage();

  ui.showTyping();
  ui.setCoreState('thinking', 'NOVA düşünür…');
  ui.setStatus('NOVA düşünür…');

  let elapsed = 0;
  clearInterval(thinkTimer);
  thinkTimer = setInterval(() => {
    elapsed += 1;
    if (!busy || waitTimer) return;
    ui.setStatus(`NOVA düşünür… ${elapsed}s`);
    ui.setCoreState('thinking', `NOVA düşünür… ${elapsed}s`);
  }, 1000);

  try {
    // 0) Gözləyən həssas əməliyyatın təsdiqi.
    const confirmed = await tryPendingConfirmation(content);
    if (confirmed) {
      await wait(100);
      deliver(confirmed.text, confirmed.actions);
      return;
    }

    // 1) İnkişaf tapşırığı (model olmadan da plan qurulur).
    const devReply = await tryDevelopmentRequest(content);
    if (devReply) {
      await wait(120);
      deliver(devReply, []);
      return;
    }

    // 2) Strukturlaşdırılmış cihaz əmrləri.
    const intentReply = await tryIntentCommand(content);
    if (intentReply) {
      await wait(120);
      deliver(intentReply.text, intentReply.actions);
      return;
    }

    // 3) Yerli qısa əmrlər (naviqasiya, tətbiq açma).
    const localReply = await tryLocalCommand(content);
    if (localReply) {
      await wait(120);
      deliver(localReply, []);
      return;
    }

    if (!settings.apiKey) {
      await wait(200);
      deliver(NO_KEY_MESSAGE, []);
      return;
    }

    const userContent = imageData
      ? [{ type: 'text', text: content }, { type: 'image_url', image_url: { url: imageData } }]
      : content;

    const messages = [
      {
        role: 'system',
        content: buildSystemPrompt({
          profile: store.state.profile,
          facts: store.state.facts,
          notes: store.state.notes,
          settings
        })
      },
      ...history,
      { role: 'user', content: userContent }
    ];

    const task = classifyTask(content, { hasImage: Boolean(imageData) });
    diag('turn_start', { complexity: task.complexity, image: task.hasImage });

    const result = await runWithFailover(settings, messages, task);

    const failures = (result.toolsUsed || []).filter((t) => t.result && t.result.ok === false);
    let output = result.text || 'Cavab formalaşmadı.';
    if (failures.length) {
      const reason = failures[0].result.error || failures[0].result.message || 'əməliyyat alınmadı';
      diag('tool_failed', { tool: failures[0].name, reason: String(reason).slice(0, 100) });
      if (!/alınmadı|mümkün deyil|icazə|quraşdırılmayıb/i.test(output)) {
        output += `\n\nQeyd: ${String(reason).slice(0, 160)}`;
      }
    }

    deliver(output, result.actions || []);
  } catch (err) {
    if (err.name === 'AbortError') {
      ui.hideTyping();
      ui.setCoreState('idle', 'Hazırdır');
      ui.setStatus(modeLabel());
      return;
    }
    ui.hideTyping();
    diag('turn_error', { kind: err.kind || 'unknown', status: err.status || 0 });
    ui.addSystemMessage(err.message || 'Gözlənilməz xəta baş verdi.');
    ui.setCoreState('error', 'Xəta');
    ui.setStatus('Xəta');
    setTimeout(() => {
      if (!voice.speaking) {
        ui.setCoreState('idle', 'Hazırdır');
        ui.setStatus(modeLabel());
      }
    }, 2800);
  } finally {
    clearInterval(waitTimer);
    clearInterval(thinkTimer);
    waitTimer = null;
    thinkTimer = null;
    pendingImageData = null;
    busy = false;
    abortCtrl = null;
  }
}

/** Açar yoxdursa dərhal izah verən mesaj — saniyələrlə gözləmək yoxdur. */
const NO_KEY_MESSAGE =
  'Beyin qoşulmayıb: API açarı yoxdur.\n\n☰ → Tənzimləmələr → Beyin → provayder seç → "API açarı" sahəsinə açarı yaz → "Gətir" (açarı yoxlayır) → "Yadda saxla".\nGroq üçün pulsuz açar: console.groq.com/keys';

/** Fənər, saat, tətbiq açma və naviqasiya kimi əmrləri modelə göndərmədən dərhal icra edir. */
async function tryLocalCommand(text) {
  const cmd = parseLocalCommand(text, { lastApp: getLastApp(), lastNav: getLastNav() });
  if (!cmd) return null;

  if (cmd.type === 'repeat_missing') {
    return 'Əvvəl hansı tətbiqi açdığımı xatırlamıram. Adını deyin — dərhal açım.';
  }

  if (cmd.type === 'torch_on' || cmd.type === 'torch_off') {
    const res = await executeTool('device_action', { action: cmd.type });
    logTool('device_action', { action: cmd.type }, res);
    if (res?.ok) return res.message || (cmd.type === 'torch_on' ? 'Fənər yandırıldı.' : 'Fənər söndürüldü.');
    return plainToolFailure(res, 'Fənəri idarə etmək alınmadı.');
  }

  if (cmd.type === 'time') {
    const res = await executeTool('get_time', {});
    logTool('get_time', {}, res);
    if (res?.ok) return `İndi saat ${res.saat}, ${res.tarix}.`;
    return null;
  }

  if (cmd.type === 'navigate') {
    const args = { action: 'navigate', target: cmd.target, message: cmd.app || '' };
    const res = await executeTool('device_action', args);
    logTool('device_action', args, res);
    if (res?.ok) return res.message || `${cmd.target} üçün yol göstərilir.`;
    return plainToolFailure(res, 'Marşrutu açmaq alınmadı.');
  }

  if (cmd.type === 'open_app') {
    const res = await executeTool('device_action', { action: 'open_app', target: cmd.target });
    logTool('device_action', { action: 'open_app', target: cmd.target }, res);
    if (res?.ok) return res.message || `${cmd.target} açıldı.`;
    return plainToolFailure(res, `${cmd.target} açıla bilmədi.`);
  }

  return null;
}

/* ---------------- strukturlaşdırılmış cihaz əmrləri ---------------- */

/** Gözləyən zəng/SMS əmrini istifadəçi təsdiqi ilə icra edir. */
async function tryPendingConfirmation(text) {
  if (!pendingConfirm) return null;
  const n = String(text || '').trim().toLowerCase();
  const intent = pendingConfirm;
  pendingConfirm = null;
  if (/^(beli|bəli|he|hə|tesdiq|təsdiq|ok|okay|yes|davam et)\b/.test(n)) {
    return runIntent(intent);
  }
  if (/^(yox|xeyr|no|legv|ləğv|cancel|dayandir)\b/.test(n)) {
    return { text: 'Əməliyyat ləğv edildi.', actions: [] };
  }
  return null;   // başqa mesaj — təsdiq gözləməyi dayandırırıq
}

/** Təbii dili strukturlaşdırılmış niyyətə çevirir və icra edir. */
async function tryIntentCommand(text) {
  let intent;
  try {
    intent = parseIntent(text, { lastApp: getLastApp(), lastNav: getLastNav() });
  } catch {
    return null;
  }
  if (!intent) return null;
  if (intent.confirm) {
    // Nömrə bilinmirsə təsdiq yox, birbaşa sual veririk.
    const needsNumber = (intent.kind === INTENT.CALL || intent.kind === INTENT.SMS) && !intent.number;
    if (needsNumber) return runIntent(intent);
    pendingConfirm = intent;
    return { text: confirmText(intent), actions: [] };
  }
  return runIntent(intent);
}

/** Alət nəticəsini mətn + düymələrə çevirir (uğursuzluq uğur kimi göstərilmir). */
function toolReply(res, fallback) {
  if (res?.ok) {
    return { text: res.message || fallback, actions: res.action ? [res.action] : [] };
  }
  return { text: plainToolFailure(res, fallback), actions: [] };
}

/** Bir niyyəti uyğun alətə çevirir. */
async function runIntent(intent) {
  if (!intent) return null;
  const run = async (name, args, fallback) => {
    const res = await executeTool(name, args);
    logTool(name, args, res);
    return toolReply(res, fallback);
  };

  switch (intent.kind) {
    case INTENT.TORCH:
      return run('device_action', { action: intent.on ? 'torch_on' : 'torch_off' },
        intent.on ? 'Fənər yandırıldı.' : 'Fənər söndürüldü.');

    case INTENT.VOLUME:
      return run('device_action', { action: 'volume', direction: intent.direction, level: intent.level },
        'Səs səviyyəsi dəyişdirildi.');

    case INTENT.MEDIA:
      return run('device_action', { action: 'media', command: intent.command }, 'Media əmri icra edildi.');

    case INTENT.CAMERA:
      return run('device_action', { action: 'camera' }, 'Kamera açıldı.');

    case INTENT.APP:
      return run('device_action', { action: 'open_app', target: intent.app }, `${intent.app} açılır.`);

    case INTENT.APP_SEARCH:
      return run('device_action', { action: 'app_search', app: intent.app, query: intent.query },
        `${intent.app} açılır.`);

    case INTENT.SETTINGS: {
      const res = await executeTool('device_action', { action: 'open_settings', target: intent.panel });
      logTool('device_action', { action: 'open_settings', target: intent.panel }, res);
      if (res?.ok) {
        return {
          text: `${intent.panel === 'bluetooth' ? 'Bluetooth' : intent.panel === 'wifi' ? 'Wi-Fi' : 'Səs'} ayarları açıldı. Android tətbiqlərə bu şəbəkələri birbaşa yandırmağa icazə vermir — açma/söndürməni bu ekranda edin.`,
          actions: []
        };
      }
      return toolReply(res, 'Ayarları açmaq alınmadı.');
    }

    case INTENT.ALARM: {
      if (!Number.isFinite(intent.hour)) return { text: 'Alarm üçün saatı deyin — məsələn: “7:30-a alarm qur”.', actions: [] };
      return run('device_action', { action: 'alarm', hour: intent.hour, minute: intent.minute || 0 },
        `Alarm quruldu: ${String(intent.hour).padStart(2, '0')}:${String(intent.minute || 0).padStart(2, '0')}`);
    }

    case INTENT.TIME: {
      const res = await executeTool('get_time', {});
      logTool('get_time', {}, res);
      return res?.ok ? { text: `İndi saat ${res.saat}, ${res.tarix}.`, actions: [] } : null;
    }

    case INTENT.CALL: {
      if (!intent.number) return { text: 'Zəng üçün nömrəni deyin (məsələn: “0501234567-yə zəng et”).', actions: [] };
      return run('device_action', { action: 'call', target: intent.number }, 'Zəng ekranı açıldı.');
    }

    case INTENT.SMS: {
      if (!intent.number) return { text: 'SMS üçün nömrəni deyin (məsələn: “0501234567-yə SMS göndər”).', actions: [] };
      return run('device_action', { action: 'sms', target: intent.number, message: intent.message || '' }, 'SMS pəncərəsi açıldı.');
    }

    default:
      return null;
  }
}

/* ---------------- inkişaf tapşırığı axını ---------------- */

async function tryDevelopmentRequest(text) {
  if (!isDevelopmentRequest(text)) return null;

  if (!evolutionState.enabled) {
    const kill = evolutionFlagsNow().kill === '1';
    return kill
      ? 'İnkişaf sistemi kill switch ilə dayandırılıb. Yan menyu → İnkişaf → «Kill switch-i sıfırla» ilə geri qaytara bilərsiniz.'
      : 'İnkişaf sistemi hazırda söndürülüb — bu, təhlükəsizlik üçün defolt vəziyyətdir.\n\nYan menyu → İnkişaf → «İnkişafı aktivləşdir» düyməsini basın. Bundan sonra kod yalnız sandbox-da hazırlanacaq və təsdiqiniz olmadan buraxılışa düşməyəcək.';
  }

  const task = development.create(text);
  if (!task) return null;
  refreshDevelopmentPanel();
  diag('evolution_task', { id: task.id, files: task.files.length });
  void draftDevelopmentTask(task.id);

  const steps = task.plan.slice(0, 4).map((p, i) => `${i + 1}. ${p.step}`).join('\n');
  return `${stageSentence(DEV_STATUS.DRAFT)}\n\n${steps}\n\nNəticə hazır olanda təsdiq üçün göstərəcəyəm. Ətraflı mərhələlər yan menyu → İnkişaf bölməsindədir.`;
}

/** Modeldən kod təklifi alır, sandbox-a yazır və statik yoxlayır. */
async function draftDevelopmentTask(id) {
  const task = development.get(id);
  if (!task) return;
  const settings = store.state.settings;

  if (settings.apiKey || keyForProvider(settings, settings.provider)) {
    try {
      const fileList = task.files.map((f) => `- ${f.path} — ${f.role}`).join('\n');
      const response = await chatRequest({
        settings,
        tools: [],
        task: { complexity: 'complex', hasImage: false, modality: 'text', needsTools: false },
        messages: [
          {
            role: 'system',
            content: 'Sən NOVA-nın kod mühərrikisən. Yalnız təhlükəsiz, işlək ES modul kodu yazırsan. Cavabında BİR markdown kod bloku (```js) və ondan önce bir sətir “XÜLASƏ: ...” qaytar. Heç bir açar, token və şəxsi məlumat yazma.'
          },
          {
            role: 'user',
            content: `Tapşırıq: ${task.goal}\n\nToxunulacaq modullar:\n${fileList}\n\nPlan:\n${task.plan.map((p, i) => `${i + 1}. ${p.step}: ${p.detail}`).join('\n')}\n\nMövcud arxitektura: təmiz ES modulları (export/import), heç bir framework yoxdur, DOM yalnız ui.js-də, şəbəkə yalnız llm.js/drive.js-də. Yeni funksiyanı ayrıca modul kimi yaz və export et. Yalnız kod bloku ver.`
          }
        ]
      });

      const content = String(response?.content || '');
      const blocks = [...content.matchAll(/```(?:js|javascript|java|css|html)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
      const patch = blocks.sort((a, b) => b.length - a.length)[0] || '';
      if (!patch.trim()) {
        development.markNeedsBrain(id, 'Model kod bloku qaytarmadı. Tapşırığı bir az daha dəqiq yazın.');
      } else {
        const summary = (content.match(/XÜLASƏ:\s*(.+)/) || [])[1] || '';
        const result = development.attachDraft(id, { patch, summary });
        refreshDevelopmentPanel();
        const failed = (result?.checks || []).filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
        postSystemNote(result?.status === DEV_STATUS.READY
          ? `${stageSentence(DEV_STATUS.READY)}\n\n${summary ? summary + '\n\n' : ''}Dəyişiklik: ${task.files[0]?.path || 'yeni modul'}. Təsdiq üçün İnkişaf panelini açın.`
          : `${stageSentence(DEV_STATUS.FAILED)}\n\n${failed.slice(0, 3).join('\n')}`);
        return;
      }
    } catch (err) {
      development.markNeedsBrain(id, err?.message || 'Kod hazırlamaq alınmadı.');
    }
  } else {
    development.markNeedsBrain(id, 'Kodu hazırlamaq üçün beyin (API açarı) lazımdır. Tənzimləmələr → Beyin.');
  }

  refreshDevelopmentPanel();
  postSystemNote(stageSentence(DEV_STATUS.NEEDS_BRAIN));
}

/** Söhbətə texniki olmayan qısa sistem qeydi əlavə edir. */
function postSystemNote(text) {
  if (!text) return;
  ui.addJarvisMessage(text);
  store.addMessage({ role: 'assistant', content: text });
  refreshDevelopmentPanel();
}

/** İnkişaf panelindəki düymələrin hadisələri. */
async function handleDevelopmentClick(event) {
  const btn = event.target.closest?.('[data-dev-action]');
  if (!btn) return;
  const action = btn.dataset.devAction;
  const id = btn.dataset.devId;

  switch (action) {
    case 'optin':
      setEvolutionOptIn(true);
      ui.toast('İnkişaf sistemi aktivləşdirildi — yalnız sandbox.');
      postSystemNote('İnkişaf sistemi aktivdir. Kod sandbox-da hazırlanır; təsdiqiniz olmadan heç nə buraxılmır.');
      break;
    case 'optout':
      setEvolutionOptIn(false);
      ui.toast('İnkişaf sistemi söndürüldü.');
      break;
    case 'kill':
      setEvolutionKill(true);
      ui.toast('Kill switch aktivdir — inkişaf tam dayandırıldı.', 'err');
      break;
    case 'resume':
      setEvolutionKill(false);
      ui.toast('Kill switch sıfırlandı.');
      break;
    case 'approve': {
      const task = development.approve(id, 'Panelden təsdiqləndi.');
      if (!task) { ui.toast('Bu tapşırıq təsdiq mərhələsində deyil.', 'err'); break; }
      diag('evolution_approved', { id });
      postSystemNote(`${stageSentence(DEV_STATUS.APPROVED)}\n\nSandbox qeydi təsdiqləndi. APK növbəti build-də hazırlanacaq.`);
      break;
    }
    case 'reject': {
      const task = development.reject(id, 'Panelden rədd edildi.');
      if (!task) { ui.toast('Tapşırıq tapılmadı.', 'err'); break; }
      postSystemNote(stageSentence(DEV_STATUS.REJECTED));
      break;
    }
    case 'apply': {
      const task = development.markApplied(id, `${APP.version}+1`);
      if (!task) { ui.toast('Əvvəlcə təsdiqləyin.', 'err'); break; }
      diag('evolution_applied', { id, version: task.appliedVersion });
      postSystemNote('Dəyişiklik buraxılışa verildi. Növbəti APK build təsdiqlənmiş kodu ehtiva edəcək.');
      break;
    }
    case 'rollback': {
      const task = development.rollback(id, 'Panelden geri qaytarıldı.');
      if (!task) { ui.toast('Bu tapşırıq geri qaytarıla bilməz.', 'err'); break; }
      diag('evolution_rollback', { id });
      postSystemNote(stageSentence(DEV_STATUS.ROLLED_BACK));
      break;
    }
    case 'retry':
      void draftDevelopmentTask(id);
      ui.toast('Kod yenidən hazırlanır…');
      break;
    case 'patch': {
      const task = development.get(id);
      if (!task?.patch) break;
      try {
        await navigator.clipboard.writeText(task.patch);
        ui.toast('Patch buferə kopyalandı.');
      } catch {
        ui.toast('Patch-i kopyalamaq alınmadı.', 'err');
      }
      break;
    }
    default:
      break;
  }
}

/** Cihaz əmri uğursuz olanda sadə səbəb + mümkün həll. */
function plainToolFailure(res, fallback) {
  const reason = String(res?.error || res?.message || '').trim();
  const text = reason || fallback;
  if (/icazə|permission/i.test(text)) return `${text} Tənzimləmələr → Cihaz → İcazələri ver.`;
  if (/quraşdırılmayıb|not.?found|tapılmadı/i.test(text)) return `${text} Tətbiqin adını dəqiq yazın və ya Play Store-dan quraşdırın.`;
  if (/brauzer|yalnız APK|native/i.test(text)) return `${text} Bu əməliyyat yalnız APK-da işləyir.`;
  return text;
}

/** Limit zamanı yalnız status/diaqnostika göstərilir — söhbət ekranı təmiz qalır. */
function handleWait(payload) {
  const ms = typeof payload === 'number' ? payload : Number(payload?.ms || 0);
  const reason = typeof payload === 'object' ? payload?.reason : '';
  clearInterval(waitTimer);
  let left = Math.max(1, Math.ceil(ms / 1000));
  diag('wait', { seconds: left, reason: reason || 'limit' });
  const paint = () => {
    ui.setStatus(`Limit — ${left} saniyə gözləyirəm…`);
    ui.setCoreState('thinking', `Gözləyirəm… ${left}s`);
  };
  paint();
  waitTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(waitTimer);
      waitTimer = null;
      ui.setStatus('NOVA düşünür…');
      ui.setCoreState('thinking', 'NOVA düşünür…');
      return;
    }
    paint();
  }, 1000);
}

function logTool(name, args, output) {
  const detail = args?.city || args?.query || args?.action || args?.target || args?.text || '';
  diag('tool', {
    tool: TOOL_LABELS[name] || name,
    detail: detail ? String(detail).slice(0, 60) : undefined,
    failed: output?.ok === false ? true : undefined
  });
}

/**
 * Model planı üzrə işləyir: mürəkkəbliyə uyğun model → limit/xəta halında
 * konteksti itirmədən ehtiyat model/provayder. Model dəyişiklikləri söhbətə yazılmır.
 */
async function runWithFailover(settings, messages, task) {
  const attempt = (s) =>
    runTurn({
      settings: s,
      messages,
      toolDefs: TOOL_DEFS,
      executeTool,
      task,
      signal: abortCtrl?.signal,
      onTool: logTool,
      onWait: handleWait,
      onRoute: (route) => {
        lastRoute = route;
        ui.setStatus(modeLabel());
      },
      onRouteChange: (route) => {
        diag('model_route', {
          provider: route.provider,
          model: route.model,
          tier: route.tier,
          fallback: route.fallback || undefined
        });
      }
    });

  try {
    return await attempt(settings);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (await recoverModel(settings, err)) return attempt(store.state.settings);
    throw err;
  }
}

/** Model tapılmadıqda (404) siyahını çəkib ən uyğun modeli təyin edir — söhbətə yazmadan. */
async function recoverModel(settings, err) {
  if (err?.kind !== 'not_found' && !/404|tapılmadı|not found/i.test(String(err?.message || ''))) return false;

  try {
    const ids = await fetchModels(store.state.settings);
    const pick = pickModel(ids, store.state.settings.provider);
    if (!pick || pick === store.state.settings.model) return false;

    store.setSettings({ model: pick });
    const input = $('#st-model');
    if (input) input.value = pick;
    diag('model_recovered', { model: pick });
    ui.toast(`Model yeniləndi: ${pick}`);
    return true;
  } catch {
    return false;
  }
}

function deliver(text, actions) {
  ui.hideTyping();
  ui.addJarvisMessage(text, actions);
  store.addMessage({ role: 'assistant', content: text, actions: actions?.length ? actions : null });
  speakReply(text);
}

function speakReply(text) {
  if (!store.state.settings.speak || !voice.supportedTTS) {
    ui.setCoreState('idle', 'Hazırdır');
    ui.setStatus(modeLabel());
    return;
  }
  voice.speak(text, { settings: store.state.settings });
}

/* ---------------- mikrofon və oyanma sözü ---------------- */

function toggleMic() {
  if (voice.listening) {
    voice.stopListening();
    ui.setMicState(false);
    ui.setCoreState('idle', 'Hazırdır');
    return;
  }

  voice.stopSpeaking();
  const started = voice.startListening({
    onInterim: (text) => {
      const input = $('#input');
      input.value = text;
      autoGrow(input);
    },
    onFinal: (text) => {
      ui.setMicState(false);
      $('#input').value = '';
      autoGrow($('#input'));
      ui.setCoreState('idle', 'Hazırdır');
      if (text.trim()) send(text);
    },
    onError: (msg) => ui.toast(msg, 'err'),
    onEnd: () => {
      ui.setMicState(false);
      if (!busy) {
        ui.setCoreState('idle', 'Hazırdır');
        ui.setStatus(modeLabel());
      }
      restartWake();
    }
  });

  if (started) {
    ui.setMicState(true);
    ui.setCoreState('listening', 'Dinləyirəm…');
    ui.setStatus('Dinləyirəm…');
  }
}

function onWake() {
  ui.toast('Buradayam.');
  voice.stopWakeWord();
  setTimeout(() => toggleMic(), 220);
}

function startWake() {
  voice.startWakeWord(onWake);
  ui.setWakeState(true);
  ui.toast('Oyanma sözü aktivdir — “Nova” deyin.');
}

function restartWake() {
  if (!store.state.settings.wakeWord) return;
  if (voice.wakeEnabled || busy || voice.listening) return;
  setTimeout(() => {
    if (store.state.settings.wakeWord && !voice.wakeEnabled && !busy && !voice.listening) {
      voice.startWakeWord(onWake);
    }
  }, 900);
}

function toggleWake() {
  const next = !store.state.settings.wakeWord;
  store.setSettings({ wakeWord: next });
  ui.setWakeState(next);
  if (next) startWake();
  else {
    voice.stopWakeWord();
    ui.toast('Oyanma sözü söndürüldü.');
  }
}

/* ---------------- şəkil ---------------- */

function clearImage() {
  pendingImage = null;
  pendingImageData = null;
  $('#attach-preview').hidden = true;
  $('#attach-img').removeAttribute('src');
  $('#file-input').value = '';
}

const IMAGE_MAX_EDGE = 1280;
const IMAGE_MAX_INPUT = 12 * 1024 * 1024;
const IMAGE_MAX_DATA = 1800000;

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Şəkil oxunmadı.')); };
    img.src = url;
  });
}

/** Şəkli API limitinə uyğun kiçildir. Orijinal fayl toxunulmur. */
async function prepareImage(file) {
  const img = await loadImageFile(file);
  const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round((img.width || 1) * scale));
  const height = Math.max(1, Math.round((img.height || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Şəkil emalı mümkün deyil.');
  ctx.drawImage(img, 0, 0, width, height);
  let quality = 0.86;
  let data = canvas.toDataURL('image/jpeg', quality);
  while (data.length > IMAGE_MAX_DATA && quality > 0.45) {
    quality -= 0.1;
    data = canvas.toDataURL('image/jpeg', quality);
  }
  return { data, width, height };
}

/** Şəkli görən ən azı bir provayder varmı (aktiv və ya ehtiyat açar). */
function hasVisionProvider(settings) {
  return Object.entries(PROVIDERS).some(([id, p]) => {
    if (!p.vision) return false;
    if (id === settings.provider) return true;
    return Boolean(keyForProvider(settings, id));
  });
}

async function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    ui.toast('Yalnız şəkil faylları əlavə olunur.', 'err');
    return;
  }
  if (file.size > IMAGE_MAX_INPUT) {
    ui.toast('Şəkil çox böyükdür (maksimum 12 MB).', 'err');
    return;
  }
  if (!hasVisionProvider(store.state.settings)) {
    ui.toast('Şəkil görməyi dəstəkləyən provayder yoxdur. Tənzimləmələrdən Groq və ya OpenAI açarı əlavə edin.', 'err');
    return;
  }

  try {
    const prepared = await prepareImage(file);
    pendingImageData = prepared.data;
    pendingImage = file;
    $('#attach-img').src = pendingImageData;
    $('#attach-preview').hidden = false;
    if (file.size > 1024 * 1024) {
      ui.toast(`Şəkil ${prepared.width}×${prepared.height} ölçüsünə kiçildildi.`);
    }
  } catch (err) {
    ui.toast(err.message || 'Şəkil hazırlanmadı.', 'err');
  }
}

/* ---------------- tənzimləmələr ---------------- */

function updateProviderHints(providerSel, keySel, hintSel) {
  const provider = PROVIDERS[$(providerSel).value] || PROVIDERS.custom;
  const keyInput = $(keySel);
  const hint = $(hintSel);
  if (keyInput) {
    keyInput.placeholder = provider.needsKey ? 'API açarı' : 'Açar lazım deyil';
    keyInput.disabled = !provider.needsKey;
  }
  if (hint) hint.textContent = provider.keyHint;
  const modelInput = $('#st-model');
  if (modelInput) modelInput.placeholder = provider.tiers?.standard || 'avtomatik';
}

function openSettings() {
  ui.openSettings(store.state.settings);
  updateProviderHints('#st-provider', '#st-key', '#st-hint');
  refreshDriveStatus();
  refreshStatusPanel();
  ui.renderDiagnostics(store.listDiagnostics());
  refreshEvolutionLabel();
  refreshDevelopmentPanel();
  refreshPermissions();
  refreshApps();
  $('#st-key-groq').value = store.state.settings.providerKeys?.groq || '';
  $('#st-key-openai').value = store.state.settings.providerKeys?.openai || '';
  $('#st-key-openrouter').value = store.state.settings.providerKeys?.openrouter || '';
}

function saveSettings() {
  const key = $('#st-key').value.trim();
  const provider = $('#st-provider').value || 'groq';

  const providerKeys = { ...(store.state.settings.providerKeys || {}) };
  for (const id of ['groq', 'openai', 'openrouter']) {
    const input = $(`#st-key-${id}`);
    if (!input) continue;
    const value = input.value.trim();
    if (value) providerKeys[id] = value;
    else delete providerKeys[id];
  }
  // Əsas provayderin açarı həm də ehtiyat xəritəsində saxlanılır.
  if (key && keyForProvider({ ...store.state.settings, providerKeys }, provider) !== key) {
    providerKeys[provider] = key;
  }

  store.setSettings({
    provider,
    apiKey: key,
    providerKeys,
    model: $('#st-model').value.trim(),
    baseUrl: $('#st-base').value.trim(),
    searchKey: $('#st-search').value.trim(),
    driveClientId: $('#st-drive-client').value.trim(),
    driveClientSecret: $('#st-drive-secret').value.trim(),
    speak: $('#st-speak').checked,
    wakeWord: $('#st-wake').checked,
    rate: Number($('#st-rate').value),
    pitch: Number($('#st-pitch').value),
    voiceUri: $('#st-voice').value
  });

  ui.setMuteState(!store.state.settings.speak);
  ui.setWakeState(Boolean(store.state.settings.wakeWord));
  drive.setClientId(store.state.settings.driveClientId);
  drive.setClientSecret(store.state.settings.driveClientSecret);
  ui.closeSettings();
  ui.setStatus(modeLabel());
  refreshKeyChip();
  refreshDriveStatus();
  refreshStatusPanel();
  diag('settings_saved', { provider, model: store.state.settings.model || 'auto' });
  ui.toast(key ? 'Tənzimləmələr yadda saxlanıldı.' : 'Açar boşdur — beyin işləməyəcək.');

  if (!store.state.settings.wakeWord) voice.stopWakeWord();
  else startWake();
}

function saveProfile() {
  store.setProfile({
    name: $('#pf-name').value.trim(),
    city: $('#pf-city').value.trim(),
    interests: $('#pf-interests').value.split(',').map((s) => s.trim()).filter(Boolean),
    about: $('#pf-about').value.trim()
  });
  ui.fillProfileFields(store.state.profile);
  ui.toast('Profil yeniləndi.');
}

/* ---------------- məlumat ---------------- */

function exportData() {
  const json = store.exportJSON();
  const name = `nova-yaddas-${new Date().toISOString().slice(0, 10)}.json`;
  const nat = nativeBridge();
  if (nat?.exportDataFile) {
    try {
      const res = JSON.parse(nat.exportDataFile(name, json) || '{}');
      if (res.ok) {
        ui.toast(`Ehtiyat nüsxə yaradıldı: ${res.path || 'Downloads'}`);
        diag('export_native', { bytes: json.length });
        return;
      }
      ui.toast(res.error || 'Fayl yazıla bilmədi.', 'err');
    } catch { /* brauzer üsuluna keçirik */ }
  }
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  diag('export_blob', { bytes: json.length });
  ui.toast('Ehtiyat nüsxə fayla yazıldı.');
}

function applyImport(text) {
  store.importJSON(text);
  ui.renderMemory(store.state);
  ui.renderChats(store.listChats(), store.state.activeChatId);
  ui.fillProfileFields(store.state.profile);
  diag('import', { bytes: String(text || '').length });
}

function importData() {
  const nat = nativeBridge();
  if (nat?.pickJsonFile) {
    try {
      const res = JSON.parse(nat.pickJsonFile() || '{}');
      if (res.ok) {
        ui.toast('Fayl seçimi açıldı — ehtiyat nüsxəni seçin.');
        return;
      }
      ui.toast(res.error || 'Fayl seçicisi açılmadı.', 'err');
      return;
    } catch { /* brauzer üsuluna keçirik */ }
  }
  $('#import-file').click();
}

function onTimerComplete(event) {
  const label = event.detail?.label || 'Taymer';
  const message = `${label} bitdi.`;
  ui.addJarvisMessage(`⏱ ${message}`);
  store.addMessage({ role: 'assistant', content: message });
  speakReply(message);
}

/* ---------------- hadisələr ---------------- */

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function refreshAssistantState() {
  const el = $('#assistant-status');
  if (!el) return;
  const nb = nativeBridge();
  if (!nb?.permissionState) {
    el.textContent = 'Asistan rejimi yalnız APK-da mövcuddur.';
    return;
  }
  try {
    const p = JSON.parse(nb.permissionState() || '{}');
    const def = nb.isDefaultAssistant?.() ? 'bəli' : 'xeyr';
    const mark = (v) => (v ? '✓' : '✗');
    el.textContent = `Varsayılan asistan: ${def} · ${mark(p.mic)} mikrofon · ${mark(p.camera)} kamera · ${mark(p.location)} konum · ${mark(p.notifications)} bildiriş · ${mark(p.overlay)} üst qat`;
  } catch {
    el.textContent = 'Vəziyyət oxunmadı.';
  }
}

function refreshPermissions() {
  if (!$('#perm-list')) return;
  const nb = nativeBridge();
  if (!nb?.permissionReport) {
    ui.renderPermissions([]);
    return;
  }
  try {
    ui.renderPermissions(JSON.parse(nb.permissionReport() || '[]'));
  } catch {
    ui.renderPermissions([]);
  }
}

function refreshApps() {
  const sel = $('#st-youtube');
  const hint = $('#st-youtube-hint');
  if (!sel) return;
  const nb = nativeBridge();
  if (!nb?.youtubeVariants) {
    sel.innerHTML = '<option value="">APK tələb olunur</option>';
    sel.disabled = true;
    if (hint) hint.textContent = 'Tətbiq aşkarlanması yalnız APK-da işləyir.';
    return;
  }
  try {
    const rows = JSON.parse(nb.youtubeVariants() || '[]');
    sel.disabled = !rows.length;
    sel.innerHTML = rows.length
      ? rows.map((r) => `<option value="${r.package}" ${r.active ? 'selected' : ''}>${r.label}${r.revanced ? ' (ReVanced)' : ''} — ${r.package}</option>`).join('')
      : '<option value="">YouTube tapılmadı</option>';
    if (hint) {
      hint.textContent = rows.length
        ? `Aşkarlandı: ${rows.length} YouTube variantı. Seçim axtarış və açılış üçün istifadə olunur.`
        : 'Cihazda YouTube/ReVanced tapılmadı.';
    }
  } catch {
    if (hint) hint.textContent = 'Tətbiq siyahısı oxunmadı.';
  }
}

function bindEvents() {
  const input = $('#input');
  input.addEventListener('input', () => autoGrow(input));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const text = input.value;
      input.value = '';
      autoGrow(input);
      send(text);
    }
  });

  $('#btn-send').addEventListener('click', () => {
    if (busy) {
      abortCtrl?.abort();
      ui.toast('Dayandırıldı.');
      return;
    }
    const text = input.value;
    input.value = '';
    autoGrow(input);
    send(text);
  });

  $('#btn-mic').addEventListener('click', toggleMic);
  $('#btn-wake').addEventListener('click', toggleWake);
  $('#btn-settings').addEventListener('click', openSettings);
  $('#status-open-settings')?.addEventListener('click', openSettings);
  $('#btn-mute').addEventListener('click', () => {
    const speak = !store.state.settings.speak;
    store.setSettings({ speak });
    ui.setMuteState(!speak);
    if (!speak) voice.stopSpeaking();
    ui.toast(speak ? 'Səsli cavab aktivdir.' : 'Səsli cavab söndürüldü.');
  });

  $('#btn-menu').addEventListener('click', () => {
    ui.fillProfileFields(store.state.profile);
    ui.renderMemory(store.state);
    refreshStatusPanel();
    refreshDevelopmentPanel();
    ui.openDrawer();
  });

  // Yan menyu bölməläri
  for (const tab of document.querySelectorAll('.side-tab')) {
    tab.addEventListener('click', () => ui.showSide(tab.dataset.side));
  }

  // Söhbət axtarışı
  $('#chat-search')?.addEventListener('input', (e) => {
    ui.renderChats(store.listChats(), store.state.activeChatId, e.target.value);
  });

  // İnkişaf sistemi paneli (panel yenidən render olunur — hadisələr delegasiya ilə)
  $('#dev-panel')?.addEventListener('click', (e) => handleDevelopmentClick(e));
  $('#btn-drawer-close').addEventListener('click', () => ui.closeDrawer());
  $('#chat-new')?.addEventListener('click', newChat);
  $('#chat-list')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-chat-del]');
    if (del) { deleteChat(del.dataset.chatDel); return; }
    const item = e.target.closest('[data-chat]');
    if (item) openChat(item.dataset.chat);
  });
  $('#scrim').addEventListener('click', () => ui.closeDrawer());

  $('#btn-attach').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => handleFile(e.target.files?.[0]));
  $('#btn-attach-clear').addEventListener('click', clearImage);

  $('#settings-close').addEventListener('click', () => ui.closeSettings());
  $('#settings-cancel').addEventListener('click', () => ui.closeSettings());
  $('#settings-save').addEventListener('click', saveSettings);

  // Tənzimləmə bölmələri — hər şey bir ekrana yığılmır.
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => ui.showTab(tab.dataset.tab));
  }

  $('#diag-clear')?.addEventListener('click', () => {
    store.state.diagnostics = [];
    store.save();
    ui.renderDiagnostics([]);
    ui.toast('Diaqnostika təmizləndi.');
  });

  $('#st-drive-connect').addEventListener('click', async () => {
    const cid = $('#st-drive-client').value.trim();
    const secret = $('#st-drive-secret').value.trim();
    if (!cid) { ui.toast('Əvvəlcə Client ID daxil edin.', 'err'); return; }
    if (!secret) { ui.toast('Client secret də lazımdır (Google PKCE-də də tələb edir).', 'err'); return; }
    drive.setClientId(cid);
    drive.setClientSecret(secret);
    store.setSettings({ driveClientId: cid, driveClientSecret: secret });
    try { await drive.connect(); } catch (err) { ui.toast(err.message || 'Bağlantı alınmadı.', 'err'); }
  });
  $('#st-drive-sync')?.addEventListener('click', async () => {
    if (!drive.isConnected()) { ui.toast('Əvvəlcə Google Drive bağlayın.', 'err'); return; }
    const btn = $('#st-drive-sync');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Sinxronlaşdırılır…';
    try {
      const before = (store.state.chats || []).length;
      await syncFromDrive();
      const after = (store.state.chats || []).length;
      if (after === before && !(drive.lastReport || {}).chatsUpdated) {
        ui.toast('Drive ilə fərq yoxdur — hər şey sinxrondur.');
      }
      refreshDriveStatus();
    } catch (err) {
      ui.toast(err.message || 'Sinxronizasiya alınmadı.', 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
  $('#st-drive-disconnect').addEventListener('click', () => {
    drive.disconnect();
    ui.toast('Google Drive bağlantısı kəsildi.');
    refreshDriveStatus();
    refreshStatusPanel();
  });

  $('#perm-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-perm]');
    if (!btn || !btn.dataset.permAction) return;
    const nb = nativeBridge();
    if (!nb) { ui.toast('İcazələr yalnız APK-da idarə olunur.', 'err'); return; }
    if (btn.dataset.permAction === 'runtime') nb.requestPermissionsNow?.();
    else nb.openPermissionSettings?.(btn.dataset.perm);
    setTimeout(() => { refreshPermissions(); refreshAssistantState(); }, 1400);
  });

  $('#st-youtube')?.addEventListener('change', (e) => {
    const pkg = e.target.value;
    const nb = nativeBridge();
    if (!pkg || !nb?.setPreferredApp) return;
    nb.setPreferredApp('youtube', pkg);
    ui.toast('YouTube seçimi yadda saxlanıldı.');
    refreshApps();
  });

  $('#btn-perms')?.addEventListener('click', () => {
    const nb = nativeBridge();
    if (!nb?.requestPermissionsNow) { ui.toast('İcazələr yalnız APK-da idarə olunur.', 'err'); return; }
    nb.requestPermissionsNow();
    ui.toast('İcazə pəncərəsi açılır…');
    setTimeout(() => {
      refreshAssistantState();
      try {
        const p = JSON.parse(nb.permissionState() || '{}');
        const missing = ['mic', 'camera', 'location', 'notifications'].filter((k) => p[k] === false);
        ui.toast(missing.length ? 'Bəzi icazələr verilmədi: ' + missing.join(', ') : 'Bütün icazələr verilib ✓');
      } catch { /* yoxdur */ }
    }, 1200);
  });
  $('#btn-assistant')?.addEventListener('click', () => {
    const nb = nativeBridge();
    if (!nb?.requestAssistantRole) { ui.toast('Asistan rejimi yalnız APK-da mövcuddur.', 'err'); return; }
    if (nb.isDefaultAssistant?.()) {
      ui.toast('NOVA artıq varsayılan asistandır ✓');
      refreshAssistantState();
      return;
    }
    nb.requestAssistantRole();
    ui.toast('Asistan seçimi açılır — NOVA-nı seçin.');
    setTimeout(refreshAssistantState, 1500);
  });
  $('#btn-assistant-settings')?.addEventListener('click', () => {
    const nb = nativeBridge();
    if (!nb?.openAssistantSettings) { ui.toast('Bu ayar yalnız APK-da mövcuddur.', 'err'); return; }
    nb.openAssistantSettings();
  });
  $('#btn-logout')?.addEventListener('click', () => {
    try { localStorage.removeItem(AUTH_KEY); } catch { /* yoxdur */ }
    try { window.JarvisNative?.setAuth?.(false); } catch { /* yoxdur */ }
    location.reload();
  });
  $('#btn-overlay')?.addEventListener('click', () => {
    const nb = nativeBridge();
    if (!nb?.openOverlaySettings) { ui.toast('Bu icazə yalnız APK-da lazımdır.', 'err'); return; }
    nb.openOverlaySettings();
    setTimeout(refreshAssistantState, 1200);
  });
  $('#st-provider').addEventListener('change', () => updateProviderHints('#st-provider', '#st-key', '#st-hint'));

  $('#st-model-fetch')?.addEventListener('click', async () => {
    const btn = $('#st-model-fetch');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '…';
    try {
      const ids = await fetchModels({
        ...store.state.settings,
        provider: $('#st-provider').value,
        apiKey: $('#st-key').value.trim(),
        baseUrl: $('#st-base').value.trim()
      });
      const list = $('#model-options');
      list.innerHTML = ids.slice(0, 300).map((id) => `<option value="${id}"></option>`).join('');
      if (!ids.length) {
        ui.toast('Model siyahısı boşdur.', 'err');
      } else {
        if (!$('#st-model').value.trim()) {
          $('#st-model').value = pickModel(ids, $('#st-provider').value);
        }
        ui.toast(`${ids.length} model tapıldı — siyahıdan seçin.`);
      }
      diag('models_fetched', { count: ids.length, provider: $('#st-provider').value });
    } catch (err) {
      ui.toast(err.message || 'Modellər alınmadı.', 'err');
      diag('models_error', { message: String(err.message || '').slice(0, 100) });
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
  $('#st-rate').addEventListener('input', (e) => { $('#rate-val').textContent = Number(e.target.value).toFixed(2); });
  $('#st-pitch').addEventListener('input', (e) => { $('#pitch-val').textContent = Number(e.target.value).toFixed(2); });

  $('#pf-save').addEventListener('click', saveProfile);
  $('#fact-add').addEventListener('click', () => {
    const el = $('#fact-input');
    if (store.addFact(el.value)) {
      el.value = '';
      ui.toast('Xatirə yadda saxlanıldı.');
    }
  });
  $('#fact-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#fact-add').click();
  });

  $('#facts-list').addEventListener('click', (e) => {
    const id = e.target?.dataset?.fact;
    if (id) store.removeFact(id);
  });
  $('#notes-list').addEventListener('click', (e) => {
    const id = e.target?.dataset?.note;
    if (id) store.removeNote(id);
  });

  $('#data-export').addEventListener('click', exportData);
  $('#data-export-2')?.addEventListener('click', exportData);
  $('#data-import').addEventListener('click', importData);
  $('#data-import-2')?.addEventListener('click', importData);
  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      applyImport(await file.text());
      ui.toast('Məlumatlar birləşdirildi.');
    } catch (err) {
      ui.toast(err.message || 'İmport alınmadı.', 'err');
    }
    e.target.value = '';
  });
  $('#data-clear').addEventListener('click', () => {
    if (!confirm('Yalnız cari söhbətin tarixçəsi silinsin? Xatirələr və digər söhbətlər qalacaq.')) return;
    store.clearConversation();
    ui.clearTranscript();
    ui.renderEmptyState();
    ui.toast('Söhbət təmizləndi.');
  });

  // İlk quraşdırma
  $('#ob-provider').addEventListener('change', () => updateProviderHints('#ob-provider', '#ob-key', '#ob-hint'));
  updateProviderHints('#ob-provider', '#ob-key', '#ob-hint');

  $('#ob-start').addEventListener('click', () => {
    const provider = $('#ob-provider').value;
    const key = $('#ob-key').value.trim();
    const name = $('#ob-name').value.trim();

    if (PROVIDERS[provider]?.needsKey && !key) {
      ui.toast('Bu provayder üçün API açarı lazımdır.', 'err');
      return;
    }

    const providerKeys = key ? { [provider]: key } : {};
    store.setSettings({ provider, apiKey: key, providerKeys, model: '' });
    if (name) store.setProfile({ name });
    store.state.onboarded = true;
    store.save();

    $('#onboarding').hidden = true;
    ui.setStatus(modeLabel());
    refreshStatusPanel();
    refreshKeyChip();
    ui.addJarvisMessage(
      `Sistem hazırdır${name ? ', ' + name : ''}. Mən NOVA-yam — sizi dinləyir, yadda saxlayır və işinizi asanlaşdırıram.\n\nDanışmaq üçün mikrofonu basın və ya yazın. İlk addım kimi mənə özünüz haqqında bir-iki cümlə deyə bilərsiniz.`
    );
  });

  $('#ob-skip').addEventListener('click', () => {
    // Açar olmadan davam: cihaz əmrləri və yaddaş yenə işləyir.
    store.setSettings({ provider: store.state.settings.provider === 'gemini' ? 'groq' : store.state.settings.provider });
    store.state.onboarded = true;
    store.save();
    $('#onboarding').hidden = true;
    ui.setStatus(modeLabel());
    refreshStatusPanel();
    ui.toast('Məhdud rejim: açar olmadan yalnız vaxt və cihaz əmrləri işləyir.');
  });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#settings-modal').hidden) ui.closeSettings();
    else if ($('#drawer').classList.contains('open')) ui.closeDrawer();
    else if (voice.speaking) voice.stopSpeaking();
  });
}

/* ---------------- service worker / buraxılış ---------------- */

function exposeApkDownload() {
  const link = $('#apk-download');
  if (!link) return;
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || /\.style\.dev$/.test(host);
  if (local) link.hidden = false;
}

function showShellInfo() {
  const el = $('#app-version');
  const bridge = window.JarvisNative;
  if (!el) return;
  if (!bridge?.deviceInfo) {
    el.textContent = `Veb versiya ${APP.version}`;
    return;
  }
  try {
    const info = JSON.parse(bridge.deviceInfo());
    el.textContent = `APK ${info.version || APP.version} · ${info.model || ''} · Android ${info.sdk || ''}`.trim();
  } catch {
    el.textContent = `APK ${APP.version}`;
  }
}

/** Saytda cari buraxılışın SHA-256-sı göstərilir (release.json). */
function showReleaseInfo() {
  const versionEl = $('#release-version');
  const dateEl = $('#release-date');
  if (versionEl) versionEl.textContent = APP.version;
  if (dateEl) dateEl.textContent = APP.buildDate;
  fetch('release.json', { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || !data.sha256) return;
      const line = $('#release-sha-line');
      const sha = $('#release-sha');
      if (sha) sha.textContent = String(data.sha256);
      if (line) line.classList.remove('hidden');
    })
    .catch(() => { /* APK daxilində release.json yoxdur — normaldır */ });
}

/** Telefon idarəetməsi yalnız APK-da göstərilir. */
function adaptPlatformUi() {
  const native = Boolean(window.JarvisNative?.available?.());
  const section = $('#native-tools');
  if (section) section.hidden = !native;
  const tab = $('#tab-device');
  if (tab) tab.hidden = !native;
  const wake = $('#st-wake');
  if (wake) wake.closest('label')?.setAttribute('title', native ? '' : 'Brauzerdə arxa plan oyanması məhduddur.');
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (window.JarvisNative) return;
  if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  navigator.serviceWorker.register('sw.js').catch(() => {
    /* oflayn keş mümkün deyil — tətbiq yenə işləyir */
  });
}

/* ---------------- start ---------------- */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
