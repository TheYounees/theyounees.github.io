/* Alətlər: vaxt, hava, axtarış, hesablama, taymer, yaddaş, qeydlər və cihaz əmrləri. */

import { store } from './store.js';
import { formatAzDate, formatAzTime } from './config.js';

const LAST_APP_KEY = 'jarvis.lastApp';
const LAST_NAV_KEY = 'jarvis.lastNav';

/** Son açılan tətbiq — "yenə aç" kimi əmrlər üçün. */
export function getLastApp() {
  try {
    const raw = localStorage.getItem(LAST_APP_KEY);
    return raw ? String(JSON.parse(raw).label || '') : '';
  } catch { return ''; }
}

export function getLastNav() {
  try {
    const raw = localStorage.getItem(LAST_NAV_KEY);
    return raw ? String(JSON.parse(raw).target || '') : '';
  } catch { return ''; }
}

function rememberNav(target, app) {
  try {
    localStorage.setItem(LAST_NAV_KEY, JSON.stringify({ target: String(target || ''), app: String(app || '') }));
  } catch { /* yaddaş yoxdur */ }
}

function rememberApp(label, query) {
  try {
    localStorage.setItem(LAST_APP_KEY, JSON.stringify({ label: String(label || query || ''), query: String(query || '') }));
  } catch { /* yaddaş yoxdur */ }
}

/* ---------------- köməkçilər ---------------- */

const WEATHER_CODES = {
  0: 'aydın', 1: 'az buludlu', 2: 'qismən buludlu', 3: 'tutqun',
  45: 'dumanlı', 48: 'qırovlu duman',
  51: 'yüngül çisənti', 53: 'çisənti', 55: 'güclü çisənti',
  56: 'donan çisənti', 57: 'güclü donan çisənti',
  61: 'yüngül yağış', 63: 'yağış', 65: 'güclü yağış',
  66: 'donan yağış', 67: 'güclü donan yağış',
  71: 'yüngül qar', 73: 'qar', 75: 'güclü qar', 77: 'qar dənələri',
  80: 'yüngül leysan', 81: 'leysan', 82: 'güclü leysan',
  85: 'qar leysanı', 86: 'güclü qar leysanı',
  95: 'tufan', 96: 'dolulu tufan', 99: 'güclü dolulu tufan'
};

function degToCompass(deg) {
  const dirs = ['şimal', 'şimal-şərq', 'şərq', 'cənub-şərq', 'cənub', 'cənub-qərb', 'qərb', 'şimal-qərb'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

function ok(data) { return { ok: true, ...data }; }
function fail(error) { return { ok: false, error }; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- fənər (torch) ---------------- */

let torchState = { stream: null, on: false };

function nativeBridge() {
  try {
    const bridge = window.JarvisNative;
    return bridge && typeof bridge.available === 'function' && bridge.available() ? bridge : null;
  } catch {
    return null;
  }
}

async function setTorch(on) {
  const bridge = nativeBridge();
  if (bridge) {
    try {
      const done = bridge.torch(Boolean(on));
      return done
        ? ok({ message: on ? 'Fənər yandırıldı.' : 'Fənər söndürüldü.' })
        : fail('Bu cihazda fənər tapılmadı.');
    } catch {
      return fail('Fənəri idarə etmək alınmadı.');
    }
  }

  if (on) {
    if (torchState.on) return ok({ message: 'Fənər artıq yanır.' });
    if (!navigator.mediaDevices?.getUserMedia) {
      return fail('Bu brauzer kameraya çıxış vermir, fənər idarə oluna bilməz.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } }
      });
      const track = stream.getVideoTracks()[0];
      // Bəzi Android Chrome versiyaları torch-u `getCapabilities`-də göstərmir,
      // ona görə dərhal imtina etmirik — tətbiq edib nəticəni yoxlayırıq.
      await track.applyConstraints({ advanced: [{ torch: true }] });
      await new Promise((r) => setTimeout(r, 350));
      const settingsNow = track.getSettings ? track.getSettings() : {};

      if (settingsNow.torch === false) {
        stream.getTracks().forEach((t) => t.stop());
        return fail('Bu cihaz/tarayıcı fənəri dəstəkləmir (Android Chrome lazımdır).');
      }

      torchState = { stream, on: true };
      return ok({ message: 'Fənər yandırıldı.' });
    } catch (err) {
      return fail(`Fənər açılmadı: ${err.message}. Kamera icazəsi verildiyini yoxlayın.`);
    }
  }

  if (!torchState.on) return ok({ message: 'Fənər onsuz da sönülüdür.' });
  try {
    torchState.stream.getTracks().forEach((t) => t.stop());
  } catch { /* artıq bağlanıb */ }
  torchState = { stream: null, on: false };
  return ok({ message: 'Fənər söndürüldü.' });
}

export function isTorchOn() { return torchState.on; }

/* ---------------- tətbiq keçidləri ---------------- */

function appLink(app, query) {
  const q = encodeURIComponent(query || '');
  const map = {
    youtube: { href: q ? `https://www.youtube.com/results?search_query=${q}` : 'https://www.youtube.com', label: 'YouTube' },
    spotify: { href: q ? `https://open.spotify.com/search/${q}` : 'https://open.spotify.com', label: 'Spotify' },
    whatsapp: { href: q ? `https://wa.me/?text=${q}` : 'https://web.whatsapp.com', label: 'WhatsApp' },
    telegram: { href: 'https://web.telegram.org', label: 'Telegram' },
    instagram: { href: 'https://www.instagram.com', label: 'Instagram' },
    maps: { href: q ? `https://www.google.com/maps/search/${q}` : 'https://www.google.com/maps', label: 'Xəritə' },
    mail: { href: q ? `mailto:?body=${q}` : 'mailto:', label: 'E-poçt' },
    camera: { href: 'https://www.google.com/search?q=camera', label: 'Kamera' },
    phone: { href: 'tel:', label: 'Zəng' },
    settings: { href: 'https://www.google.com/search?q=phone+settings', label: 'Tənzimləmələr' }
  };
  const key = String(app || '').toLowerCase().trim();
  const found = map[key] || {
    href: `https://play.google.com/store/search?q=${encodeURIComponent(app + ' ' + (query || ''))}&c=apps`,
    label: `${app} (Play Store)`
  };
  return found;
}

/** Play Store axtarışını düzgün adla aparmaq üçün kiçik xəritə. */
const PLAY_NAMES = {
  whatsapp: 'WhatsApp', vatsap: 'WhatsApp', 'whats app': 'WhatsApp',
  pubg: 'PUBG MOBILE', 'pubg mobile': 'PUBG MOBILE',
  tiktok: 'TikTok', insta: 'Instagram', instagram: 'Instagram',
  telegram: 'Telegram', waze: 'Waze', yandex: 'Yandex Navi',
  viber: 'Viber', signal: 'Signal', discord: 'Discord'
};

function playQuery(name) {
  const key = String(name || '').toLowerCase().trim();
  return PLAY_NAMES[key] || String(name || '').trim();
}

/* ---------------- hava ---------------- */

async function getWeather(city) {
  const place = String(city || store.state.settings.city || 'Bakı').trim();
  try {
      const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=az&format=json`
    );
    const geo = await geoRes.json();
    const loc = geo?.results?.[0];
    if (!loc) return fail(`"${place}" adlı yer tapılmadı.`);

    const params = new URLSearchParams({
      latitude: loc.latitude,
      longitude: loc.longitude,
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '3'
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    const data = await res.json();
    if (!data?.current) return fail('Hava məlumatı alınmadı.');

    const c = data.current;
    const days = (data.daily?.time || []).map((iso, i) => ({
      date: iso,
      code: data.daily.weather_code?.[i],
      desc: WEATHER_CODES[data.daily.weather_code?.[i]] || 'naməlum',
      max: Math.round(data.daily.temperature_2m_max?.[i] ?? 0),
      min: Math.round(data.daily.temperature_2m_min?.[i] ?? 0),
      rain: data.daily.precipitation_probability_max?.[i] ?? null
    }));

    return ok({
      yer: `${loc.name}${loc.country ? ', ' + loc.country : ''}`,
      indi: {
        temperatur: Math.round(c.temperature_2m) + '°C',
        hiss_olunan: Math.round(c.apparent_temperature) + '°C',
        veziyyet: WEATHER_CODES[c.weather_code] || 'naməlum',
        rütubət: c.relative_humidity_2m + '%',
        külək: `${Math.round(c.wind_speed_10m)} km/saat, ${degToCompass(c.wind_direction_10m || 0)}`
      },
      prognoz: days
    });
  } catch {
    return fail('Hava xidmətinə qoşulmaq alınmadı.');
  }
}

/* ---------------- veb axtarış ---------------- */

async function webSearch(query) {
  const q = String(query || '').trim();
  if (!q) return fail('Axtarış sorğusu boşdur.');
  const tavilyKey = store.state.settings.searchKey;

  if (tavilyKey) {
    try {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: tavilyKey,
          query: q,
          max_results: 5,
          search_depth: 'basic',
          include_answer: true
        })
      });
      if (res.ok) {
        const data = await res.json();
        return ok({
          mənbə: 'Tavily',
          xülasə: data.answer || null,
          nəticələr: (data.results || []).map((r) => ({
            başlıq: r.title,
            url: r.url,
            mətn: String(r.content || '').slice(0, 500)
          }))
        });
      }
    } catch { /* Vikipediyaya keçirik */ }
  }

  // Açarsız ehtiyat: Azərbaycan Vikipediyası (CORS açıqdır).
  try {
    const lang = 'az';
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=4&prop=extracts&exintro=1&explaintext=1&format=json&origin=*`;
    const res = await fetch(url);
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    if (!pages.length) {
      return ok({ mənbə: 'Vikipediya', nəticələr: [], qeyd: 'Nəticə tapılmadı. Daha dəqiq sorğu yazın.' });
    }
    return ok({
      mənbə: 'Vikipediya (az)',
      qeyd: 'Dəqiq və aktual xəbər üçün Tavily açarı əlavə edin.',
      nəticələr: pages.map((p) => ({
        başlıq: p.title,
        url: `https://az.wikipedia.org/?curid=${p.pageid}`,
        mətn: String(p.extract || '').slice(0, 420)
      }))
    });
  } catch {
    return fail('Axtarış alınmadı — şəbəkə və ya CORS maneəsi.');
  }
}

/* ---------------- kalkulyator ---------------- */

export function calculate(expression) {
  const raw = String(expression || '').replace(/,/g, '.').trim();
  if (!raw) return fail('İfadə boşdur.');
  if (raw.length > 200) return fail('İfadə çox uzundur.');

  const normalized = raw
    .replace(/π/gi, 'PI')
    .replace(/\bpi\b/gi, 'PI')
    .replace(/√/g, 'sqrt')
    .replace(/\^/g, '**')
    .replace(/\bmod\b/gi, '%')
    .replace(/\bx\b/gi, '*');

  if (!/^[\d\s+\-*/().%PI*Ee_]*$|^[\d\s+\-*/().%\w*]*$/.test(normalized) || /[;:{}[\]"'`=<>]/.test(normalized)) {
    return fail('Yalnız riyazi ifadələr qəbul olunur.');
  }
  if (!/^[\d\s+\-*/().%*A-Za-z_]*$/.test(normalized)) {
    return fail('İfadədə icazəsiz simvol var.');
  }

  try {
    // Yalnız məhdud riyazi kontekst — global obyektlər əlçatan deyil.
    const fn = new Function(
      'PI', 'E', 'sqrt', 'sin', 'cos', 'tan', 'abs', 'log', 'round', 'floor', 'ceil', 'pow',
      `"use strict"; return (${normalized});`
    );
    const value = fn(
      Math.PI, Math.E, Math.sqrt, Math.sin, Math.cos, Math.tan, Math.abs,
      Math.log, Math.round, Math.floor, Math.ceil, Math.pow
    );
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail('Nəticə hesablanmadı (sıfıra bölmə və ya yanlış ifadə).');
    }
    return ok({ ifadə: raw, nəticə: Number(value.toFixed(10)) });
  } catch {
    return fail('İfadəni başa düşmədim.');
  }
}

/* ---------------- taymerlər ---------------- */

const timers = new Map();

function setTimer({ minutes, seconds, label }) {
  const total = Number(minutes || 0) * 60 + Number(seconds || 0);
  if (!Number.isFinite(total) || total <= 0) return fail('Vaxt düzgün göstərilməyib.');
  if (total > 60 * 60 * 12) return fail('Maksimum 12 saatlıq taymer mümkündür.');

  const id = 'tim_' + Math.random().toString(36).slice(2, 7);
  const name = label || 'Taymer';
  const timeout = setTimeout(() => {
    timers.delete(id);
    const body = `${name} bitdi.`;
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('NOVA', { body, icon: 'assets/icon.svg' });
      }
    } catch { /* bildiriş dəstəklənmir */ }
    navigator.vibrate?.([180, 90, 180]);
    window.dispatchEvent(new CustomEvent('jarvis:timer', { detail: { id, label: name } }));
  }, total * 1000);

  timers.set(id, { id, label: name, endsAt: Date.now() + total * 1000, timeout });
  return ok({
    taymer_id: id,
    mesaj: `${name} ${total >= 60 ? Math.round(total / 60) + ' dəqiqə' : total + ' saniyə'} sonra işə düşəcək.`
  });
}

export function listTimers() {
  return [...timers.values()].map(({ id, label, endsAt }) => ({ id, label, endsAt }));
}

/* ---------------- alət sxemləri ---------------- */

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'get_time',
      description: 'Cari tarix, saat və həftənin günü. Vaxtla bağlı suallarda istifadə et.',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Verilən şəhər üçün cari hava və 3 günlük proqnoz.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'Şəhər adı, məsələn Bakı' } },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'İnternetdə axtarış. Aktual xəbər, fakt, qiymət, hadisə üçün.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Axtarış sorğusu' } },
        required: ['query'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: 'Riyazi ifadəni hesabla. Məsələn "1250*0.18" və ya "sqrt(144)".',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string' } },
        required: ['expression'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'set_timer',
      description: 'Taymer qur. İstifadəçi "10 dəqiqə sonra xatırlat" deyəndə çağır.',
      parameters: {
        type: 'object',
        properties: {
          minutes: { type: 'number', description: 'Dəqiqə' },
          seconds: { type: 'number', description: 'Saniyə' },
          label: { type: 'string', description: 'Taymerin adı' }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: 'İstifadəçi haqqında uzunmüddətli vacib məlumatı yadda saxla.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Qısa, birmənalı fakta. Məs. "Hər səhər 7-də qalxır".' }
        },
        required: ['text'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'recall_memory',
      description: 'Keçmiş söhbətlərdə və xatirələrdə axtarış et.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_note',
      description: 'Qeyd yarat (alış-veriş siyahısı, ideya, tapşırıq).',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_profile',
      description: 'İstifadəçinin adını, şəhərini və ya maraqlarını yenilə.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          city: { type: 'string' },
          interests: { type: 'array', items: { type: 'string' } },
          about: { type: 'string' }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'device_action',
      description:
        'Telefon/cihaz əməliyyatı. action dəyərləri: torch_on, torch_off, bluetooth, call, sms, open_app, music, notify, vibrate, clipboard_copy, location, battery, share.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['torch_on', 'torch_off', 'volume', 'media', 'bluetooth', 'call', 'sms', 'open_app', 'app_search', 'music', 'camera', 'notify', 'vibrate', 'clipboard_copy', 'location', 'battery', 'share', 'open_settings', 'alarm', 'navigate']
          },
          direction: { type: 'string', description: 'volume üçün: up, down, set, mute, unmute' },
          command: { type: 'string', description: 'media üçün: play, pause, next, previous' },
          level: { type: 'number', description: 'volume üçün 0–100 səviyyə' },
          target: { type: 'string', description: 'Nömrə, tətbiq adı, mətn, ayar adı (bluetooth, wifi, sound) və ya axtarış sözü' },
          message: { type: 'string', description: 'SMS mətni və ya bildiriş mətni' },
          app: { type: 'string', description: 'Naviqasiya tətbiqi: waze, yandex, google (istəyə bağlı)' },
          hour: { type: 'number', description: 'Alarm saatı (0–23)' },
          minute: { type: 'number', description: 'Alarm dəqiqəsi (0–59)' }
        },
        required: ['action'],
        additionalProperties: false
      }
    }
  }
];

/* ---------------- icra ---------------- */

async function deviceAction(args) {
  const action = String(args.action || '').toLowerCase();
  const target = args.target ? String(args.target) : '';
  const message = args.message ? String(args.message) : '';
  const bridge = nativeBridge();
  const has = (m) => Boolean(bridge && typeof bridge[m] === 'function');

  switch (action) {
    case 'torch_on': return setTorch(true);
    case 'torch_off': return setTorch(false);

    case 'volume': {
      const direction = String(args.direction || 'up').toLowerCase();
      const level = Number.isFinite(Number(args.level)) ? Number(args.level) : null;
      if (has('volume')) {
        try {
          const info = JSON.parse(bridge.volume(direction, level === null ? -1 : level) || '{}');
          if (info.ok) {
            return ok({ message: `${direction === 'mute' ? 'Səs söndürüldü' : direction === 'unmute' ? 'Səs açıldı' : 'Səs səviyyəsi dəyişdi'} — indi ${info.level}%.`, səviyyə: info.level });
          }
          return fail(info.error || 'Səs səviyyəsini dəyişmək alınmadı.');
        } catch { /* brauzerə keç */ }
      }
      return fail('Səs səviyyəsi yalnız APK-da idarə olunur (brauzer bunu məhdudlaşdırır).');
    }

    case 'media': {
      const command = String(args.command || 'play').toLowerCase();
      if (has('media')) {
        try {
          const info = JSON.parse(bridge.media(command) || '{}');
          if (info.ok) {
            const label = { play: 'Oxutma davam edir', pause: 'Musiqi dayandırıldı', next: 'Növbəti trek', previous: 'Əvvəlki trek' }[command] || 'Media əmri göndərildi';
            return ok({ message: `${label}.` });
          }
          return fail(info.error || 'Media əmri icra olunmadı.');
        } catch { /* brauzerə keç */ }
      }
      return fail('Media idarəetməsi yalnız APK-da işləyir.');
    }

    case 'camera': {
      if (has('camera')) {
        try {
          const res = JSON.parse(bridge.camera() || '{}');
          if (res.ok) return ok({ message: 'Kamera açıldı.' });
          return fail(res.error || 'Kamera açılmadı.');
        } catch { /* brauzerə keç */ }
      }
      return fail('Kamera yalnız APK-da birbaşa açılır.');
    }

    case 'app_search': {
      const appName = String(args.app || args.target || '').trim();
      const query = String(args.query || args.message || '').trim();
      if (!appName) return fail('Hansı tətbiqdə axtarım?');
      if (has('searchInApp')) {
        try {
          const res = JSON.parse(bridge.searchInApp(appName, query) || '{}');
          if (res.ok) {
            rememberApp(res.label || appName, query);
            const unsupported = res.note === 'in-app-search-unsupported';
            return ok({
              message: unsupported
                ? `${res.label || appName} açıldı — bu versiya xarici axtarışı qəbul etmir, axtarışı tətbiqin içində edin.`
                : `${res.label || appName} açıldı${query ? ` — “${query}” axtarışı göstərilir` : ''}.`,
              tətbiq: res.label || appName,
              sorğu: query || null
            });
          }
          return fail(res.error || `«${appName}» içində axtarış açılmadı.`);
        } catch { /* brauzerə keç */ }
      }
      const link = appLink(appName, query);
      return ok({
        message: `${link.label} açılır — “${query}”.`,
        action: { href: link.href, label: `${link.label}: ${query}` }
      });
    }

    case 'bluetooth': {
      if (!navigator.bluetooth) {
        return fail('Bu brauzer Web Bluetooth dəstəkləmir (Android Chrome və ya kompüter Chrome/Edge lazımdır).');
      }
      try {
        const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        return ok({ message: `Bluetooth cihazı seçildi: ${device.name || 'adsız cihaz'}.` });
      } catch (err) {
        return fail(err.name === 'NotFoundError' ? 'Cihaz seçilmədi.' : `Bluetooth xətası: ${err.message}`);
      }
    }

    case 'call': {
      const number = target.replace(/[^\d+]/g, '');
      if (!number) return fail('Zəng üçün nömrə lazımdır.');
      if (has('dial')) {
        try { bridge.dial(number); return ok({ message: `Zəng ekranı açıldı: ${number}` }); }
        catch { /* brauzerə keç */ }
      }
      return ok({
        message: 'Zəngi başlatmaq üçün düyməyə basın.',
        action: { href: `tel:${number}`, label: `Zəng et: ${number}` }
      });
    }

    case 'sms': {
      const number = target.replace(/[^\d+]/g, '');
      if (has('sendSms')) {
        try { bridge.sendSms(number, message); return ok({ message: number ? `SMS pəncərəsi açıldı: ${number}` : 'SMS pəncərəsi açıldı.' }); }
        catch { /* brauzerə keç */ }
      }
      const href = `sms:${number}${message ? `?&body=${encodeURIComponent(message)}` : ''}`;
      return ok({
        message: 'SMS pəncərəsini açmaq üçün düyməyə basın.',
        action: { href, label: number ? `SMS: ${number}` : 'SMS yaz' }
      });
    }

    case 'open_app': {
      if (has('openAppSmart')) {
        try {
          const raw = bridge.openAppSmart(target);
          const res = raw ? JSON.parse(raw) : {};
          if (res.ok) {
            rememberApp(res.label || target, target);
            return ok({ message: `${res.label || target} açıldı.` });
          }
          if (res.reason === 'empty') return fail('Hansı tətbiqi açım?');
        } catch { /* köhnə körpü — aşağıdakı üsula keç */ }
      }
      if (has('openApp')) {
        try {
          if (bridge.openApp(target)) {
            rememberApp(target, target);
            return ok({ message: `${target} açıldı.` });
          }
        } catch { /* brauzerə keç */ }
        // Native mühitdə tətbiq tapılmadı — Google axtarışı yox, Play Store.
        const query = playQuery(target);
        const play = `https://play.google.com/store/search?q=${encodeURIComponent(query)}&c=apps`;
        return ok({
          message: `«${target}» quraşdırılmış tətbiqlər arasında tapılmadı. Play Store-da «${query}» axtarılır.`,
          action: { href: play, label: `${query} — Play Store` }
        });
      }
      const link = appLink(target, message);
      return ok({
        message: `${link.label} açmaq üçün düyməyə basın.`,
        action: { href: link.href, label: `${link.label} aç` }
      });
    }

    case 'music': {
      const query = target || message || '';
      if (query && has('searchInApp')) {
        try {
          const res = JSON.parse(bridge.searchInApp('youtube', query) || '{}');
          if (res.ok) return ok({ message: `YouTube açıldı — “${query}” axtarışı hazırdır.` });
        } catch { /* aşağıdakı üsula keç */ }
      }
      if (has('openApp') && !query) {
        try { if (bridge.openApp('spotify')) return ok({ message: 'Spotify açıldı.' }); } catch { /* keç */ }
      }
      const link = appLink(query ? 'spotify' : 'youtube', query);
      return ok({
        message: query ? `"${query}" üçün musiqi axtarışı hazırdır.` : 'Musiqi tətbiqi üçün keçid hazırdır.',
        action: { href: link.href, label: query ? `Musiqi: ${query}` : 'Musiqi aç' }
      });
    }

    case 'notify': {
      if (has('notify')) {
        try { bridge.notify('NOVA', message || target || 'Bildiriş'); return ok({ message: 'Bildiriş göndərildi.' }); }
        catch { /* brauzerə keç */ }
      }
      if (!('Notification' in window)) return fail('Bu brauzer bildirişləri dəstəkləmir.');
      let perm = Notification.permission;
      if (perm === 'default') perm = await Notification.requestPermission();
      if (perm !== 'granted') return fail('Bildiriş icazəsi verilmədi.');
      new Notification('NOVA', { body: message || target || 'Bildiriş', icon: 'assets/icon.svg' });
      return ok({ message: 'Bildiriş göndərildi.' });
    }

    case 'vibrate': {
      const bridge = nativeBridge();
      if (bridge) {
        try {
          bridge.vibrate(180);
          return ok({ message: 'Cihaz titrədi.' });
        } catch {
          return fail('Vibrasiya işə düşmədi.');
        }
      }
      if (!navigator.vibrate) return fail('Vibrasiya dəstəklənmir.');
      navigator.vibrate([120, 80, 120]);
      return ok({ message: 'Cihaz titrədi.' });
    }

    case 'clipboard_copy': {
      const text = message || target;
      if (!text) return fail('Kopyalamaq üçün mətn lazımdır.');
      if (has('clipboard')) {
        try { bridge.clipboard(text); return ok({ message: 'Mətn buferə kopyalandı.' }); }
        catch { /* brauzerə keç */ }
      }
      try {
        await navigator.clipboard.writeText(text);
        return ok({ message: 'Mətn buferə kopyalandı.' });
      } catch {
        return fail('Buferə yazmaq alınmadı (brauzer icazəsi).');
      }
    }

    case 'location': {
      if (has('getLocation')) {
        try {
          let info = JSON.parse(bridge.getLocation());
          if (!info?.ok && has('requestLocation')) {
            bridge.requestLocation();
            await wait(1800);
            info = JSON.parse(bridge.getLocation());
          }
          if (info?.ok) {
            const coords = `${Number(info.lat).toFixed(5)}, ${Number(info.lng).toFixed(5)}`;
            return ok({
              koordinatlar: coords,
              dəqiqlik: info.acc ? `${info.acc} m` : null,
              mesaj: 'Məkan təyin edildi.',
              action: { href: `https://www.google.com/maps?q=${coords}`, label: 'Xəritədə aç' }
            });
          }
        } catch { /* brauzerə keç */ }
      }
      if (!navigator.geolocation) return fail('Məkan xidməti dəstəklənmir.');
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const { latitude, longitude } = pos.coords;
            const coords = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
            resolve(ok({
              koordinatlar: coords,
              mesaj: 'Məkan təyin edildi.',
              action: { href: `https://www.google.com/maps?q=${coords}`, label: 'Xəritədə aç' }
            }));
          },
          (err) => resolve(fail(`Məkan alınmadı: ${err.message}`)),
          { enableHighAccuracy: true, timeout: 12000 }
        );
      });
    }

    case 'battery': {
      if (has('battery')) {
        try {
          const info = JSON.parse(bridge.battery());
          return ok({ səviyyə: info.level + '%', doldurulur: info.charging ? 'bəli' : 'xeyr' });
        } catch { /* brauzerə keç */ }
      }
      if (!navigator.getBattery) return fail('Batareya məlumatı bu brauzerdə əlçatan deyil.');
      const b = await navigator.getBattery();
      return ok({
        səviyyə: Math.round(b.level * 100) + '%',
        doldurulur: b.charging ? 'bəli' : 'xeyr'
      });
    }

    case 'share': {
      if (has('share')) {
        try { bridge.share(message || target || 'NOVA'); return ok({ message: 'Paylaşma pəncərəsi açıldı.' }); }
        catch { /* brauzerə keç */ }
      }
      if (!navigator.share) return fail('Paylaşma bu brauzerdə dəstəklənmir.');
      try {
        await navigator.share({ title: 'NOVA', text: message || target || 'NOVA' });
        return ok({ message: 'Paylaşma pəncərəsi açıldı.' });
      } catch {
        return fail('Paylaşma ləğv edildi.');
      }
    }

    case 'navigate': {
      const destination = String(target || message || '').trim();
      const junk = ['ne', 'nə', 'ha', 'hə', 'yox', 'bunu', 'onu', 'nese', 'nəsə', 'bu', 'o', '?...'];
      if (!destination || destination.length < 2 || junk.includes(destination.toLowerCase())) {
        return fail('Hansı ünvana yol göstərim? Mənzili deyin.');
      }
      const navApp = target && message ? message : (args.app || '');
      if (has('navigate')) {
        try {
          if (bridge.navigate(destination, navApp)) {
            rememberNav(destination, navApp);
            return ok({ message: `${navApp || 'Xəritə'} açıldı — ${destination} istiqamətində yol göstərilir.` });
          }
        } catch { /* brauzerə keç */ }
      }
      return ok({
        message: `${destination} üçün yol göstərilir.`,
        action: { href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`, label: 'Yol göstər' }
      });
    }

    case 'open_settings': {
      if (has('openSettings')) {
        try { bridge.openSettings(target); return ok({ message: 'Ayarlar açıldı.' }); }
        catch { /* keç */ }
      }
      return fail('Ayarları açmaq bu mühitdə mümkün deyil.');
    }

    case 'alarm': {
      const hour = Number(args.hour);
      const minute = Number(args.minute || 0);
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) return fail('Saat düzgün deyil (0–23).');
      if (has('setAlarm')) {
        try { bridge.setAlarm(hour, minute); return ok({ message: `Alarm quruldu: ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }); }
        catch { /* keç */ }
      }
      return fail('Alarm qurmaq bu mühitdə mümkün deyil.');
    }

    default:
      return fail(`Naməlum cihaz əməliyyatı: ${action}`);
  }
}

export async function executeTool(name, args = {}) {
  switch (name) {
    case 'get_time': {
      const now = new Date();
      return ok({
        tarix: formatAzDate(now),
        saat: formatAzTime(now),
        iso: now.toISOString()
      });
    }

    case 'get_weather': return getWeather(args.city);
    case 'web_search': return webSearch(args.query);
    case 'calculate': return calculate(args.expression);
    case 'set_timer': return setTimer(args);

    case 'remember': {
      const fact = store.addFact(args.text || args.fact || '');
      return fact
        ? ok({ message: 'Yadda saxladım.', xatirə: fact.text })
        : fail('Yadda saxlanacaq mətn boşdur.');
    }

    case 'recall_memory': {
      const q = args.query || '';
      const facts = store.state.facts
        .filter((f) => f.text.toLowerCase().includes(String(q).toLowerCase()))
        .slice(0, 8)
        .map((f) => f.text);
      const messages = store.searchArchive(q, 6).map((m) => ({
        kim: m.role === 'user' ? 'istifadəçi' : 'NOVA',
        mətn: m.content.slice(0, 400)
      }));
      return ok({ xatirələr: facts, keçmiş_söhbətlər: messages });
    }

    case 'add_note': {
      const note = store.addNote(args.text || '');
      return note ? ok({ message: 'Qeyd yaradıldı.', qeyd: note.text }) : fail('Qeyd mətni boşdur.');
    }

    case 'update_profile': {
      const patch = {};
      if (args.name) patch.name = String(args.name).slice(0, 60);
      if (args.city) patch.city = String(args.city).slice(0, 60);
      if (Array.isArray(args.interests)) patch.interests = args.interests.slice(0, 20);
      if (args.about) patch.about = String(args.about).slice(0, 400);
      store.setProfile(patch);
      return ok({ message: 'Profil yeniləndi.', profil: store.state.profile });
    }

    case 'device_action': return deviceAction(args);

    default:
      return fail(`Naməlum alət: ${name}`);
  }
}
