/* İnterfeys: mesajlar, vizualizator, panel, tənzimləmələr. */

import { CAPABILITIES, PROVIDERS, QUICK_ACTIONS } from './config.js';
import { DEV_STATUS_LABEL } from './evolution.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

/* ---------------- markdown (yüngül) ---------------- */

export function renderMarkdown(src) {
  const raw = String(src ?? '');
  const blocks = [];

  let text = raw.replace(/```(\w*)\n?([\s\S]*?)```/g, (_m, _lang, code) => {
    blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  text = esc(text);
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  text = text.replace(/^###\s+(.+)$/gm, '<h3>$1</h3>');

  // Siyahıları qruplaşdır (pre-wrap ilə uyğun olsun deyə sətir sonlarını saxlayırıq).
  const lines = text.split('\n');
  const out = [];
  let listType = null;
  for (const line of lines) {
    const ul = /^\s*[-•*]\s+(.+)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (ul || ol) {
      const wanted = ul ? 'ul' : 'ol';
      if (listType !== wanted) {
        if (listType) out.push(`</${listType}>`);
        out.push(`<${wanted}>`);
        listType = wanted;
      }
      out.push(`<li>${(ul || ol)[1]}</li>`);
    } else {
      if (listType) { out.push(`</${listType}>`); listType = null; }
      out.push(line);
    }
  }
  if (listType) out.push(`</${listType}>`);

  let html = out.join('\n').replace(/\u0000B(\d+)\u0000/g, (_m, i) => blocks[Number(i)]);
  return html;
}

/* ---------------- vizualizator ---------------- */

class Visualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = 'idle';
    this.t = 0;
    this.levelFn = () => 0;
    this.running = false;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const size = Math.max(rect.width, 240);
    this.canvas.width = size * this.dpr;
    this.canvas.height = size * this.dpr;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.size = size;
  }

  setState(state) { this.state = state; }

  start() {
    if (this.running) return;
    this.running = true;
    const draw = () => {
      if (!this.running) return;
      this.t += 0.016;
      this.render();
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  render() {
    const ctx = this.ctx;
    const size = this.size;
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const base = size * 0.22;
    const level = this.levelFn();

    const color = this.state === 'thinking' ? '255,181,71' : '56,232,255';
    const segments = this.state === 'idle' ? 44 : 64;
    const amp = this.state === 'listening'
      ? base * (0.14 + level * 0.5)
      : this.state === 'speaking'
        ? base * 0.2
        : base * 0.035;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.state === 'idle' ? this.t * 0.08 : this.t * (this.state === 'thinking' ? 0.35 : 0.18));
    ctx.lineCap = 'round';

    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const wobble =
        Math.sin(angle * 3 + this.t * 2.1) * 0.5 +
        Math.sin(angle * 5 - this.t * 1.4) * 0.3 +
        Math.sin(angle * 9 + this.t * 3.3) * 0.2;
      const len = amp * (0.55 + Math.abs(wobble)) + 2;
      const r1 = base + 12;
      const r2 = r1 + len;
      ctx.beginPath();
      ctx.strokeStyle = `rgba(${color},${0.14 + Math.abs(wobble) * 0.5})`;
      ctx.lineWidth = 1.7;
      ctx.moveTo(Math.cos(angle) * r1, Math.sin(angle) * r1);
      ctx.lineTo(Math.cos(angle) * r2, Math.sin(angle) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // üfüqi skan xətti
    const scanY = cy + Math.sin(this.t * 0.6) * base * 1.4;
    const grad = ctx.createLinearGradient(cx - base * 1.6, 0, cx + base * 1.6, 0);
    grad.addColorStop(0, `rgba(${color},0)`);
    grad.addColorStop(0.5, `rgba(${color},0.22)`);
    grad.addColorStop(1, `rgba(${color},0)`);
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx - base * 1.6, scanY);
    ctx.lineTo(cx + base * 1.6, scanY);
    ctx.stroke();
  }
}

/* ---------------- əsas UI ---------------- */

class UI {
  constructor() {
    this.transcript = $('#transcript');
    this.core = $('#core');
    this.quick = $('#quick');
    this.toastWrap = $('#toast-wrap');
    this.typingEl = null;
    this.viz = new Visualizer($('#viz'));
    this.viz.levelFn = () => this.levelProvider?.() ?? 0;
    this.activeTab = 'brain';
  }

  boot() {
    this.viz.start();
    this.renderQuickActions();
    this.renderCapabilities();
    this.populateProviders();
  }

  /* ---- status / core ---- */
  setStatus(text) {
    const el = $('#status-text');
    if (el) el.textContent = text;
  }

  setCoreState(state, caption) {
    this.core.dataset.state = state;
    this.viz.setState(state);
    if (caption !== undefined) $('#core-caption').textContent = caption;
  }

  /* ---- mesajlar ---- */
  clearTranscript() {
    this.transcript.innerHTML = '';
  }

  renderEmptyState() {
    this.transcript.innerHTML = `
      <div class="empty-state">
        <strong>NOVA hazırdır.</strong><br />
        Danışmaq üçün yazın, mikrofonu basın və ya aşağıdakı əmrlərdən birini seçin.
      </div>`;
  }

  addMessage({ role, content, actions = [], interim = false }) {
    const wrap = document.createElement('div');
    wrap.className = `msg ${role === 'assistant' ? 'jarvis' : role}`;
    if (interim) wrap.dataset.interim = '1';

    const head = document.createElement('div');
    head.className = 'msg-head';
    const label = role === 'user' ? 'Siz' : role === 'assistant' ? 'NOVA' : role === 'tool' ? 'Alət' : 'Sistem';
    head.innerHTML = `<span class="msg-dot"></span><span>${label}</span>`;

    const body = document.createElement('div');
    body.className = 'msg-body';
    if (role === 'user') {
      body.textContent = content;
    } else {
      body.innerHTML = renderMarkdown(content);
    }

    wrap.append(head, body);

    if (actions?.length) {
      const bar = document.createElement('div');
      bar.className = 'msg-actions';
      for (const action of actions) {
        if (!action?.href) continue;
        const a = document.createElement('a');
        a.className = 'action-btn';
        a.href = action.href;
        a.textContent = action.label || 'Aç';
        if (/^https?:/i.test(action.href)) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        bar.appendChild(a);
      }
      if (bar.children.length) wrap.appendChild(bar);
    }

    this.transcript.appendChild(wrap);
    this.scrollToBottom();
    return wrap;
  }

  addUserMessage(text) {
    this.clearEmptyState();
    return this.addMessage({ role: 'user', content: text });
  }

  addJarvisMessage(text, actions) {
    this.clearEmptyState();
    return this.addMessage({ role: 'assistant', content: text, actions });
  }

  addSystemMessage(text) {
    this.clearEmptyState();
    return this.addMessage({ role: 'system', content: text });
  }

  clearEmptyState() {
    const empty = this.transcript.querySelector('.empty-state');
    if (empty) empty.remove();
  }

  showTyping() {
    if (this.typingEl) return;
    const wrap = document.createElement('div');
    wrap.className = 'msg jarvis typing-msg';
    wrap.innerHTML = `
      <div class="msg-head"><span class="msg-dot"></span><span>NOVA</span></div>
      <div class="msg-body"><span class="typing-label">NOVA düşünür</span><span class="typing"><i></i><i></i><i></i></span></div>`;
    this.typingEl = wrap;
    this.transcript.appendChild(wrap);
    this.scrollToBottom();
  }

  hideTyping() {
    this.typingEl?.remove();
    this.typingEl = null;
  }

  showInterim(text) {
    if (!this.interimEl) {
      this.interimEl = this.addMessage({ role: 'user', content: text, interim: true });
    } else {
      this.interimEl.querySelector('.msg-body').textContent = text;
    }
    this.scrollToBottom();
  }

  clearInterim() {
    this.interimEl?.remove();
    this.interimEl = null;
  }

  scrollToBottom(force = false) {
    const el = this.transcript;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180;
    if (force || nearBottom) {
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    }
  }

  /* ---- qısa əmrlər ---- */
  renderQuickActions() {
    this.quick.innerHTML = '';
    for (const text of QUICK_ACTIONS) {
      const chip = document.createElement('button');
      chip.className = 'chip';
      chip.type = 'button';
      chip.textContent = text;
      chip.addEventListener('click', () => this.onQuickAction?.(text));
      this.quick.appendChild(chip);
    }
  }

  /* ---- cihaz imkanları ---- */
  renderCapabilities() {
    const list = $('#cap-list');
    if (!list) return;
    const native = Boolean(window.JarvisNative?.available?.());
    const supports = {
      speech: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
      tts: 'speechSynthesis' in window,
      torch: Boolean(navigator.mediaDevices?.getUserMedia) || native,
      volume: native,
      media: native,
      apps: native,
      bluetooth: Boolean(navigator.bluetooth) || native,
      share: Boolean(navigator.share),
      notify: 'Notification' in window,
      geolocation: Boolean(navigator.geolocation),
      battery: Boolean(navigator.getBattery),
      clipboard: Boolean(navigator.clipboard)
    };
    list.innerHTML = '';
    for (const cap of CAPABILITIES) {
      const li = document.createElement('li');
      const good = Boolean(supports[cap.key]);
      li.innerHTML = `<span>${cap.label}</span><span class="${good ? 'cap-yes' : 'cap-no'}">${good ? 'mövcud' : 'yoxdur'}</span>`;
      list.appendChild(li);
    }
  }

  /* ---- toast ---- */
  toast(text, type = '') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = text;
    this.toastWrap.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s ease';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 320);
    }, 3600);
  }

  /* ---- provayder seçimləri ---- */
  populateProviders() {
    const options = Object.entries(PROVIDERS)
      .map(([id, p]) => `<option value="${id}">${p.label}</option>`)
      .join('');
    for (const id of ['#st-provider', '#ob-provider']) {
      const el = $(id);
      if (el) el.innerHTML = options;
    }
  }

  /* ---- səs seçimləri ---- */
  populateVoices(voices, selected) {
    const sel = $('#st-voice');
    if (!sel) return;
    const az = voices.filter((v) => /^az/i.test(v.lang));
    const tr = voices.filter((v) => /^tr/i.test(v.lang));
    const rest = voices.filter((v) => !/^az|^tr/i.test(v.lang));

    const group = (label, arr) => {
      if (!arr.length) return '';
      return `<optgroup label="${label}">${arr
        .map((v) => `<option value="${v.voiceURI}">${esc(v.name)} (${v.lang})</option>`)
        .join('')}</optgroup>`;
    };

    sel.innerHTML =
      `<option value="">Avtomatik (Azərbaycan → Türk → digər)</option>` +
      group('Azərbaycan', az) +
      group('Türk', tr) +
      group('Digər', rest);
    sel.value = selected || '';
    this.voices = voices;
  }

  /* ---- söhbətlər ---- */
  renderChats(chats, activeId, query = '') {
    const list = $('#chat-list');
    const emptyHint = $('#chat-empty-hint');
    if (!list) return;
    const needle = String(query || '').trim().toLowerCase();
    const filtered = needle
      ? (chats || []).filter((c) => {
        if (String(c.title || '').toLowerCase().includes(needle)) return true;
        return (c.messages || []).some((m) => String(m.content || '').toLowerCase().includes(needle));
      })
      : (chats || []);

    if (emptyHint) emptyHint.hidden = !(needle && !filtered.length);
    if (!filtered.length) {
      list.innerHTML = needle ? '' : '<li class="chat-empty">Hələ söhbət yoxdur.</li>';
      return;
    }
    list.innerHTML = filtered.map((c) => {
      const active = c.id === activeId ? ' active' : '';
      const count = (c.messages || []).length;
      return `<li class="chat-item${active}" data-chat="${c.id}">
        <span class="chat-title">${esc(c.title || 'Yeni söhbət')}</span>
        <span class="chat-count">${count}</span>
        <button class="chat-del" data-chat-del="${c.id}" aria-label="Sil">×</button>
      </li>`;
    }).join('');
  }

  /* ---- yan menyu bölməläri ---- */
  showSide(name) {
    if (!name) return;
    for (const tab of $$('.side-tab')) tab.classList.toggle('active', tab.dataset.side === name);
    for (const panel of $$('.side-panel')) panel.classList.toggle('active', panel.dataset.sidePanel === name);
  }

  setDrawerVersion(version) {
    const el = $('#drawer-version');
    if (el) el.textContent = version || '';
  }

  /* ---- inkişaf sistemi paneli ---- */
  renderDevelopment({ gate = {}, stats = {}, tasks = [], version = '' } = {}) {
    const host = $('#dev-panel');
    if (!host) return;
    const kill = Boolean(gate.kill);
    const enabled = Boolean(gate.enabled);
    const stateClass = kill ? 'kill' : enabled ? 'on' : '';
    const stateText = kill ? 'kill switch aktiv' : enabled ? 'aktiv — sandbox rejimi' : 'söndürülüb';

    const gateHtml = `
      <div class="dev-gate">
        <div class="dev-state ${stateClass}"><span class="dot"></span><span>${stateText}</span></div>
        <h3>NOVA Evolution</h3>
        <p>Özünü təkmilləşdirmə defolt olaraq söndürülüb. Aktivləşdirdikdən sonra NOVA yalnız sandbox-da kod hazırlayır, statik yoxlamadan keçirir və heç vaxt təsdiqiniz olmadan buraxılışa düşmür.</p>
        <div class="btn-row">
          ${enabled && !kill
            ? '<button class="btn small ghost" data-dev-action="optout" type="button">Söndür</button>'
            : '<button class="btn small primary" data-dev-action="optin" type="button">İnkişafı aktivləşdir</button>'}
          ${kill
            ? '<button class="btn small" data-dev-action="resume" type="button">Kill switch-i sıfırla</button>'
            : '<button class="btn small danger" data-dev-action="kill" type="button">Kill switch</button>'}
        </div>
      </div>`;

    const newHtml = `
      <div class="dev-new">
        <input id="dev-goal" type="text" placeholder="Yeni funksiya: “səsli idarəetmə əlavə et”" ${enabled && !kill ? '' : 'disabled'} />
        <button class="btn small primary" data-dev-action="create" type="button" ${enabled && !kill ? '' : 'disabled'}>Göndər</button>
      </div>`;

    const card = (task, compact = false) => {
      const badgeClass = task.status === 'ready' ? 'ready' : (task.status === 'failed' || task.status === 'rolled-back') ? 'failed' : task.status === 'applied' ? 'applied' : '';
      const when = new Date(Number(task.updatedAt || task.createdAt || 0));
      const stamp = `${String(when.getDate()).padStart(2, '0')}.${String(when.getMonth() + 1).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
      const files = (task.files || []).map((f) => f.path).join(', ');
      const actions = [];
      if (task.status === 'ready') {
        actions.push('<button class="btn small primary" data-dev-action="approve" data-dev-id="' + task.id + '" type="button">Təsdiq et</button>');
        actions.push('<button class="btn small ghost" data-dev-action="reject" data-dev-id="' + task.id + '" type="button">Rədd et</button>');
      }
      if (task.status === 'approved') {
        actions.push('<button class="btn small primary" data-dev-action="apply" data-dev-id="' + task.id + '" type="button">Buraxılışa ver</button>');
      }
      if (['ready', 'approved', 'applied', 'failed'].includes(task.status)) {
        actions.push('<button class="btn small ghost" data-dev-action="rollback" data-dev-id="' + task.id + '" type="button">Geri qaytar</button>');
      }
      if (task.status === 'needs-brain' || task.status === 'failed') {
        actions.push('<button class="btn small ghost" data-dev-action="retry" data-dev-id="' + task.id + '" type="button">Yenidən cəhd et</button>');
      }
      if (task.patch) {
        actions.push('<button class="btn small ghost" data-dev-action="patch" data-dev-id="' + task.id + '" type="button">Patch</button>');
      }
      const steps = compact ? '' : `<ol class="dev-task-steps">${(task.plan || []).map((p) => `<li>${esc(p.step)} — <span class="dev-tag">${esc(p.detail)}</span></li>`).join('')}</ol>`;
      const checks = (!compact && task.checks?.length)
        ? `<ul class="dev-checks">${task.checks.map((c) => `<li><span class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'}</span><span>${esc(c.name)}: ${esc(c.detail)}</span></li>`).join('')}</ul>`
        : '';
      return `<div class="dev-task" data-dev-task="${task.id}">
        <div class="dev-task-top">
          <span class="dev-task-title">${esc(task.title || task.goal || 'Tapşırıq')}</span>
          <span class="dev-badge ${badgeClass}">${esc(DEV_STATUS_LABEL[task.status] || task.status)}</span>
        </div>
        <div class="dev-task-meta"><span>${stamp}</span>${task.appliedVersion ? `<span>v${esc(task.appliedVersion)}</span>` : ''}${task.patch ? `<span>${task.patch.length} simvol</span>` : ''}</div>
        ${files && !compact ? `<div class="dev-task-files">${esc(files)}</div>` : ''}
        ${steps}${checks}
        <div class="dev-task-actions">${actions.join('')}</div>
      </div>`;
    };

    const active = tasks.filter((t) => ['draft', 'verifying', 'ready', 'approved', 'needs-brain', 'failed'].includes(t.status));
    const prepared = tasks.filter((t) => ['ready', 'approved', 'applied'].includes(t.status));
    const history = tasks;
    const applied = tasks.filter((t) => ['applied', 'rolled-back'].includes(t.status));

    host.innerHTML = `${gateHtml}${newHtml}
      <details class="sub-card" open>
        <summary>Kodlaşdırma prosesi <span class="count">${active.length}</span></summary>
        ${active.length ? active.map((t) => card(t, t.status !== 'ready')).join('') : '<p class="dev-empty">Aktiv tapşırıq yoxdur. Söhbətdə və ya yuxarıdaki sahədə yeni funksiya istəyin.</p>'}
      </details>
      <details class="sub-card">
        <summary>Hazırlanmış funksiyalar <span class="count">${prepared.length}</span></summary>
        ${prepared.length ? prepared.map((t) => card(t, true)).join('') : '<p class="dev-empty">Hələ hazır funksiya yoxdur.</p>'}
      </details>
      <details class="sub-card">
        <summary>İnkişaf tarixçəsi <span class="count">${history.length}</span></summary>
        ${history.length ? history.map((t) => card(t, true)).join('') : '<p class="dev-empty">Tarixçə boşdur.</p>'}
      </details>
      <details class="sub-card">
        <summary>İnkişaf yaddaşı</summary>
        <p class="dev-empty">Cəmi ${stats.total || 0} tapşırıq · təsdiq gözləyən ${stats.ready || 0} · buraxılışda ${stats.applied || 0} · uğursuz/geri qaytarılmış ${stats.failed || 0}.</p>
        <p class="dev-empty">Toxunulan modullar: ${(stats.files || []).length ? (stats.files || []).map((f) => `<span class="dev-tag">${esc(f)}</span>`).join(' ') : 'hələ yoxdur'}.</p>
        <p class="dev-empty">Yaddaşda API açarı, token və şəxsi məlumat saxlanılmır.</p>
      </details>
      <details class="sub-card">
        <summary>Versiyalar və geri qaytarma <span class="count">${applied.length}</span></summary>
        ${applied.length ? applied.map((t) => card(t, true)).join('') : '<p class="dev-empty">Buraxılmış inkişaf dəyişikliyi yoxdur.</p>'}
        <p class="dev-empty">Cari versiya: ${esc(version || '—')}. Hər buraxılış öz commit-i və APK hash-i ilə qeyd olunur.</p>
      </details>`;
  }

  /* ---- yaddaş paneli ---- */
  renderMemory(state) {
    const factsList = $('#facts-list');
    const notesList = $('#notes-list');
    if (!factsList || !notesList) return;

    $('#facts-count').textContent = String(state.facts.length);
    factsList.innerHTML = state.facts.length
      ? state.facts.map((f) => `
        <li><span>${esc(f.text)}</span><button data-fact="${f.id}" aria-label="Sil">×</button></li>`).join('')
      : '<li class="mem-empty">Hələ xatirə yoxdur. NOVA söhbət zamanı özü yadda saxlayacaq.</li>';

    notesList.innerHTML = state.notes.length
      ? state.notes.map((n) => `
        <li><span>${esc(n.text)}</span><button data-note="${n.id}" aria-label="Sil">×</button></li>`).join('')
      : '<li class="mem-empty">Qeyd yoxdur.</li>';
  }

  fillProfileFields(profile) {
    const map = { '#pf-name': profile.name, '#pf-city': profile.city, '#pf-about': profile.about };
    for (const [sel, val] of Object.entries(map)) {
      const el = $(sel);
      if (el) el.value = val || '';
    }
    const interests = $('#pf-interests');
    if (interests) interests.value = (profile.interests || []).join(', ');
  }

  /* ---- status kartı ---- */
  renderStatus(info = {}) {
    const set = (sel, value) => {
      const el = $(sel);
      if (el) el.textContent = value ?? '—';
    };
    set('#status-model', info.model);
    set('#status-provider', info.provider);
    set('#status-api', info.api);
    set('#status-memory', info.memory);
    set('#status-drive', info.drive);
    set('#status-sync', info.sync);
    const strip = $('#settings-status-text');
    if (strip) {
      strip.textContent = `${info.provider || '—'} · ${info.model || 'avtomatik'} · API: ${info.api || '—'}`;
    }
  }

  /* ---- diaqnostika ---- */
  renderDiagnostics(entries = []) {
    const list = $('#diag-list');
    const count = $('#diag-count');
    if (count) count.textContent = String(entries.length);
    if (!list) return;
    if (!entries.length) {
      list.innerHTML = '<li class="diag-empty">Hələ texniki hadisə yoxdur.</li>';
      return;
    }
    const label = {
      turn_start: 'sorğu',
      model_route: 'model',
      turn_error: 'xəta',
      wait: 'limit',
      tool: 'alət',
      tool_failed: 'alət xətası',
      models_fetched: 'model siyahısı',
      models_error: 'model xətası',
      settings_saved: 'tənzimləmə',
      drive_error: 'drive xətası',
      drive_merge: 'sinxron',
      drive_sync_clean: 'sinxron',
      import: 'bərpa',
      export_native: 'ixrac',
      export_blob: 'ixrac'
    };
    list.innerHTML = entries.slice(-40).reverse().map((e) => {
      const time = new Date(Number(e.ts || 0));
      const hh = String(time.getHours()).padStart(2, '0');
      const mm = String(time.getMinutes()).padStart(2, '0');
      const meta = e.meta ? Object.entries(e.meta).map(([k, v]) => `${k}=${v}`).join(' · ') : '';
      return `<li><span class="diag-time">${hh}:${mm}</span><span class="diag-event">${esc(label[e.event] || e.event)}</span><span class="diag-meta">${esc(meta)}</span></li>`;
    }).join('');
  }

  /* ---- tənzimləmə bölmələri ---- */
  showTab(name) {
    if (!name) return;
    this.activeTab = name;
    for (const tab of $$('.tab')) tab.classList.toggle('active', tab.dataset.tab === name);
    for (const panel of $$('.tab-panel')) panel.classList.toggle('active', panel.dataset.panel === name);
  }

  /* ---- tənzimləmələr ---- */
  openSettings(settings) {
    this.showTab('brain');
    $('#st-provider').value = settings.provider;
    $('#st-key').value = settings.apiKey || '';
    $('#st-model').value = settings.model || '';
    $('#st-base').value = settings.baseUrl || '';
    $('#st-search').value = settings.searchKey || '';
    $('#st-drive-client').value = settings.driveClientId || '';
    $('#st-drive-secret').value = settings.driveClientSecret || '';
    $('#st-speak').checked = Boolean(settings.speak);
    $('#st-wake').checked = Boolean(settings.wakeWord);
    $('#st-rate').value = settings.rate;
    $('#pitch-val').textContent = Number(settings.pitch).toFixed(2);
    $('#rate-val').textContent = Number(settings.rate).toFixed(2);
    $('#st-pitch').value = settings.pitch;
    $('#st-voice').value = settings.voiceUri || '';
    $('#settings-modal').hidden = false;
  }

  closeSettings() { $('#settings-modal').hidden = true; }

  setMicState(listening) {
    $('#btn-mic').classList.toggle('listening', listening);
  }

  setWakeState(enabled) {
    $('#btn-wake').classList.toggle('active', enabled);
  }

  setMuteState(muted) {
    $('#btn-mute').classList.toggle('muted', muted);
  }

  openDrawer() {
    $('#scrim').hidden = false;
    $('#drawer').classList.add('open');
    $('#drawer').setAttribute('aria-hidden', 'false');
  }

  closeDrawer() {
    $('#scrim').hidden = true;
    $('#drawer').classList.remove('open');
    $('#drawer').setAttribute('aria-hidden', 'true');
  }
}

export const ui = new UI();
