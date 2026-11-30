/* NOVA — təbii dil → strukturlaşdırılmış cihaz əməliyyatı.
   Bu modul YALNIZ niyyəti müəyyən edir; icra native körpüdə və ya tools.js-də olur.
   Beləliklə dil anlama və icra bir-birindən asılı deyil. */

const AZ = { ə: 'e', ı: 'i', ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g' };

/** Azərbaycan hərflərini və durğu işarələrini normallaşdırır. */
export function fold(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[əıöüşçğ]/g, (c) => AZ[c])
    .replace(/['’`"]/g, '')
    .replace(/[^a-z0-9:.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const INTENT = Object.freeze({
  TORCH: 'torch',
  VOLUME: 'volume',
  MEDIA: 'media',
  APP: 'app',
  APP_SEARCH: 'app_search',
  CAMERA: 'camera',
  SETTINGS: 'settings',
  CALL: 'call',
  SMS: 'sms',
  ALARM: 'alarm',
  TIME: 'time'
});

/* Tətbiq adları və danışıq variantları. */
export const APP_ALIASES = Object.freeze({
  youtube: ['youtube', 'yutub', 'yuutub', 'youtube-dan', 'youtubeda'],
  spotify: ['spotify', 'spotifay'],
  camera: ['kamera', 'camera'],
  whatsapp: ['whatsapp', 'vatsap', 'whats app'],
  telegram: ['telegram'],
  instagram: ['instagram', 'insta'],
  maps: ['xerite', 'google maps', 'maps', 'xeberite'],
  settings: ['ayarlar', 'parametrler', 'settings']
});

/** Musiqi niyyətində axtarış sorğusunu insan dilinə uyğunlaşdırır. */
const MUSIC_QUERY_MAP = [
  [/tesadufi musiqi|random musiqi|her hansi musiqi|qarisiq musiqi/, 'random music playlist'],
  [/sevdiyim musiqi|kohne musiqi|retro musiqi/, 'retro music playlist'],
  [/dinc musiqi|sakit musiqi|relax/, 'relaxing music'],
  [/enerjili musiqi|oyun musiqisi|party/, 'party music mix']
];

function musicQuery(text) {
  const n = fold(text);
  for (const [re, value] of MUSIC_QUERY_MAP) if (re.test(n)) return value;
  return '';
}

function detectApp(n) {
  for (const [app, aliases] of Object.entries(APP_ALIASES)) {
    if (aliases.some((a) => new RegExp(`(^|\\s)${a.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}($|\\s)`).test(n))) {
      return app;
    }
  }
  return '';
}

/** İstifadəçi mətnindən məqsəd/obyekt sözlərini çıxarır (axtarış sorğusu). */
const NOISE = new Set([
  'ac', 'ach', 'gir', 'baslat', 'qur', 'et', 'ele', 'goster', 'tap', 'oynat', 'cal', 'qos',
  'men', 'mene', 'zehmət', 'zehmet', 'olmasa', 'xahis', 'edirem', 'lutfen', 'bir', 've', 'ile',
  'da', 'de', 'dan', 'den', 'e', 'a', 'ki', 'ucun', 'haqqinda', 'novaya', 'nova', 'youtube', 'yutub',
  'spotify', 'proqraminda', 'tetbiqinde', 'tetbiq', 'proqram', 'musiqi', 'mahni', 'mahnisi',
  'sekil', 'video', 'klip', 'kanal'
]);

function searchPhrase(raw, app) {
  const words = fold(raw)
    .replace(/\b(youtube\w*|yutub\w*|spotify\w*|kamera\w*|telegram\w*|instagram\w*|whatsapp\w*)\b/g, ' ')
    .replace(/\b(musiqi|mahni|mahnisi|video|klip|sekil)\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !NOISE.has(w));
  return words.join(' ').trim();
}

function parseNumber(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  return digits.length >= 3 ? digits : '';
}

function parseVolumeLevel(n) {
  const pct = n.match(/(\d{1,3})\s*(?:%|faiz|percent)/) || n.match(/(?:seviyyesini|seviyye|səsi)\s*(\d{1,3})/);
  if (pct) {
    const value = Number(pct[1]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) return value;
  }
  return null;
}

function parseAlarm(n) {
  const clock = n.match(/\b(\d{1,2})[:.](\d{2})\b/);
  if (clock) {
    const hour = Number(clock[1]);
    const minute = Number(clock[2]);
    if (hour <= 23 && minute <= 59) return { hour, minute };
  }
  const hourOnly = n.match(/\b(?:saat\s*)?(\d{1,2})(?:\s*(?:a|e|ya|ye|da|de))?\s*(?:alarm|oyat)/);
  if (hourOnly) {
    const hour = Number(hourOnly[1]);
    if (hour <= 23) return { hour, minute: 0 };
  }
  return null;
}

/**
 * Mətni strukturlaşdırılmış əmrə çevirir.
 * @returns {null | {kind:string, confidence:number, confirm?:boolean, ...}}
 */
export function parseIntent(text, ctx = {}) {
  const raw = String(text || '').trim();
  const n = fold(raw);
  if (!n) return null;

  // 1) Fənər — inkar forması ("söndürmə", "yandırma") nəzərə alınır.
  if (/(fener|fanar|isig|flash)/.test(n)) {
    if (/(sondurm|yandirm|elem|etme|dayandirma)/.test(n)) return null;
    if (/(sondur|bagla|off)/.test(n)) return { kind: INTENT.TORCH, on: false, confidence: 0.95 };
    if (/(yandir|ac|yan|on)/.test(n)) return { kind: INTENT.TORCH, on: true, confidence: 0.95 };
  }

  // 2) Səs səviyyəsi
  if (/(ses|volume|səsi)/.test(n) && /(artir|azalt|qaldir|endir|seviyye|faiz|sondur|bagla|mute|ac)/.test(n)) {
    if (/(sondur|bagla|mute|susdur)/.test(n) && !/(artir|azalt|qaldir|endir)/.test(n)) {
      return { kind: INTENT.VOLUME, direction: 'mute', confidence: 0.9 };
    }
    if (/(artir|qaldir|coxalt|yukari)/.test(n)) return { kind: INTENT.VOLUME, direction: 'up', step: 1, confidence: 0.92 };
    if (/(azalt|endir|asal|asagi)/.test(n)) return { kind: INTENT.VOLUME, direction: 'down', step: 1, confidence: 0.92 };
    const level = parseVolumeLevel(n);
    if (level !== null) return { kind: INTENT.VOLUME, direction: 'set', level, confidence: 0.9 };
    if (/^(sesi|səs)\s*(ac|qos)/.test(n)) return { kind: INTENT.VOLUME, direction: 'unmute', confidence: 0.85 };
  }

  // 3) Tətbiq + axtarış (media-dan əvvəl: “YouTube-dan musiqi aç”): "YouTube-dan təsadüfi musiqi aç"
  const app = detectApp(n);
  const hasOpenVerb = /(^|\s)(ac|ach|gir|baslat|qur|oynat|cal|qos|goster|tap)(\s|$)/.test(n);
  if (app && hasOpenVerb) {
    const query = musicQuery(raw) || searchPhrase(raw, app);
    const wantsSearch = /(musiqi|mahni|video|sekil|axtar|tap|goster|klip)/.test(n) || query.length > 0;
    if (app === 'camera') return { kind: INTENT.CAMERA, confidence: 0.9 };
    if (wantsSearch && query) {
      return { kind: INTENT.APP_SEARCH, app, query, confidence: 0.9 };
    }
    return { kind: INTENT.APP, app, confidence: 0.9 };
  }

  // 4) Media idarəetməsi
  if (/(musiqi|mahni|trek|media|pleyer|player)/.test(n)) {
    if (/(dayandir|pauza|saxla|pause|stop)/.test(n)) return { kind: INTENT.MEDIA, command: 'pause', confidence: 0.9 };
    if (/(novbeti|sonraki|next|kes)/.test(n)) return { kind: INTENT.MEDIA, command: 'next', confidence: 0.88 };
    if (/(evvelki|onceki|previous|geri)/.test(n)) return { kind: INTENT.MEDIA, command: 'previous', confidence: 0.88 };
    if (/(davam|oynat|cal|qos|play)/.test(n) || /(^|\s)ac(\s|$)/.test(n)) {
      return { kind: INTENT.MEDIA, command: 'play', confidence: 0.86 };
    }
  }

  // 5) Kamera
  if (/(kamera|sekil cek|selfi|foto cek)/.test(n)) return { kind: INTENT.CAMERA, confidence: 0.86 };

  // 6) Sistem ayarları (Wi-Fi / Bluetooth / səs)
  if (/(wifi|wi fi|internet|bluetooth|bt)\b/.test(n) && /(ac|sondur|bagla|ayar|konfigurasiya|yandir)/.test(n)) {
    const panel = /(bluetooth|bt)\b/.test(n) ? 'bluetooth' : /(wifi|wi fi|internet)/.test(n) ? 'wifi' : 'sound';
    return { kind: INTENT.SETTINGS, panel, confidence: 0.8, note: 'settings-only' };
  }

  // 7) Zəng və SMS — həssas: təsdiq tələb olunur
  if (/(zeng|call)/.test(n) && /(et|vur|gonder|zeng)/.test(n)) {
    const number = parseNumber(raw);
    if (number) return { kind: INTENT.CALL, number, confirm: true, confidence: 0.9 };
    return { kind: INTENT.CALL, number: '', confirm: true, confidence: 0.6 };
  }
  if (/(sms|mesaj)/.test(n) && /(gonder|yaz)/.test(n)) {
    const number = parseNumber(raw);
    const body = raw.split(/\b(?:ki|de|söylə|soyle|yaz)\b/i).slice(1).join(' ').trim();
    return { kind: INTENT.SMS, number, message: body, confirm: true, confidence: number ? 0.85 : 0.55 };
  }

  // 8) Alarm
  if (/(alarm|oyat|oyandir)/.test(n)) {
    const at = parseAlarm(n);
    if (at) return { kind: INTENT.ALARM, ...at, confidence: 0.9 };
    return { kind: INTENT.ALARM, hour: null, minute: null, confidence: 0.5 };
  }

  // 9) Vaxt
  if (/^(saat nece|nece saat|saat necedir|vaxt necedir)/.test(n)) return { kind: INTENT.TIME, confidence: 0.9 };

  return null;
}

/** Həssas əməliyyatlar üçün istifadəçiyə göstərilən təsdiq mətni. */
export function confirmText(intent) {
  if (intent?.kind === INTENT.CALL) {
    return `${intent.number || 'bilmədiyim nömrə'} nömrəsinə zəng edilsin? «Bəli» yazın, sonra zəng ekranı açılacaq.`;
  }
  if (intent?.kind === INTENT.SMS) {
    const to = intent.number ? `${intent.number} nömrəsinə` : 'seçilmiş nömrəyə';
    return `${to} SMS yazılsın${intent.message ? `: “${intent.message}”` : ''}? «Bəli» yazın.`;
  }
  return '';
}
