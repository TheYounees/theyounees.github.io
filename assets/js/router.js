/* NOVA — model/router: tapşırığın mürəkkəbliyinə görə provayder və model seçimi,
   xəta növlərinin fərqləndirilməsi və limitli retry/fallback siyasəti. */

import { PROVIDERS, keyForProvider } from './config.js';

export const COMPLEXITY = Object.freeze({ SIMPLE: 'simple', STANDARD: 'standard', COMPLEX: 'complex' });

const COMPLEX_HINTS = [
  'kod', 'kodla', 'proqram', 'debug', 'xəta', 'refaktor', 'arxitektura', 'alqoritm',
  'analiz', 'təhlil', 'müqayisə', 'səbəb', 'niyə', 'izah et', 'sübut', 'riyazi',
  'inteqral', 'törəmə', 'hesabat', 'plan qur', 'layihə', 'strategiya', 'optimizasiya',
  'uzun', 'ətraflı', 'addım-addım', 'ssenari', 'test', 'sql', 'api'
];

const SIMPLE_HINTS = [
  'salam', 'necəsən', 'saat neçədir', 'hava', 'təşəkkür', 'salamlar', 'nə var', 'yaxşı'
];

/** Tapşırığın mürəkkəbliyini və modal növünü qiymətləndirir.
   şəkil → vision model, audio → audio model (gələcək), mətn → mətn modeli. */
export function classifyTask(text, { hasImage = false, hasAudio = false, needsTools = true } = {}) {
  const value = String(text || '').trim();
  const lower = value.toLowerCase();
  const words = lower.split(/\s+/).filter(Boolean).length;

  if (hasImage) return { complexity: COMPLEXITY.STANDARD, hasImage, modality: 'image', needsTools };
  if (hasAudio) return { complexity: COMPLEXITY.STANDARD, hasImage: false, hasAudio, modality: 'audio', needsTools };

  let score = 0;
  for (const hint of COMPLEX_HINTS) if (lower.includes(hint)) score += 2;
  if (/\?\s*$/.test(value) && words <= 6) score -= 1;
  if (words > 45 || value.length > 320) score += 2;
  const simpleHint = SIMPLE_HINTS.some((h) => lower.includes(h));
  const greeting = /^(salam|salamlar|hey|hi|hello|necəsən|sag ol|təşəkkür)/.test(lower);
  if (simpleHint) score -= 3;
  if (greeting) score -= 2;
  if (/```|\n\s*(function|class|def |const |import )/.test(value)) score += 3;

  let complexity;
  if (score >= 3) complexity = COMPLEXITY.COMPLEX;
  else if (score <= 0 && (simpleHint || greeting || (words <= 6 && /\?\s*$/.test(value)))) complexity = COMPLEXITY.SIMPLE;
  else complexity = COMPLEXITY.STANDARD;
  return { complexity, hasImage, modality: 'text', needsTools };
}

/* ---------------- xəta növləri ---------------- */

export const ERROR_KIND = Object.freeze({
  ABORT: 'abort',
  NETWORK: 'network',
  TIMEOUT: 'timeout',
  AUTH: 'auth',
  QUOTA: 'quota',
  RATE: 'rate',
  NOT_FOUND: 'not_found',
  TOO_LARGE: 'too_large',
  BAD_REQUEST: 'bad_request',
  SERVER: 'server',
  EMPTY: 'empty',
  UNKNOWN: 'unknown'
});

export function errorKind(status, body, flags = {}) {
  if (flags.timeout) return ERROR_KIND.TIMEOUT;
  if (flags.network) return ERROR_KIND.NETWORK;
  const detail = String(body?.error?.message || body?.message || (typeof body === 'string' ? body : ''));
  if (!status) return ERROR_KIND.UNKNOWN;
  if (status === 401 || status === 403) {
    if (/quota|billing|credit|insufficient/i.test(detail)) return ERROR_KIND.QUOTA;
    return ERROR_KIND.AUTH;
  }
  if (status === 402) return ERROR_KIND.QUOTA;
  if (status === 429) return ERROR_KIND.RATE;
  if (status === 404) return ERROR_KIND.NOT_FOUND;
  if (status === 413) return ERROR_KIND.TOO_LARGE;
  if (status === 400 || status === 422) return ERROR_KIND.BAD_REQUEST;
  if (status >= 500) return ERROR_KIND.SERVER;
  return ERROR_KIND.UNKNOWN;
}

/** Xəta növünə uyğun limitli siyasət — sonsuz təkrar yoxdur. */
export function retryPolicy(kind) {
  switch (kind) {
    case ERROR_KIND.NETWORK: return { retry: 2, wait: (n) => 700 * n, switchModel: false };
    case ERROR_KIND.TIMEOUT: return { retry: 1, wait: () => 1200, switchModel: true };
    case ERROR_KIND.QUOTA: return { retry: 0, wait: () => 0, switchModel: true };
    case ERROR_KIND.RATE: return { retry: 1, wait: () => 2400, switchModel: true };
    case ERROR_KIND.NOT_FOUND: return { retry: 0, wait: () => 0, switchModel: true };
    case ERROR_KIND.TOO_LARGE: return { retry: 0, wait: () => 0, switchModel: true, shrink: true };
    case ERROR_KIND.SERVER: return { retry: 2, wait: (n) => 900 * n, switchModel: false };
    case ERROR_KIND.AUTH: return { retry: 0, wait: () => 0, switchModel: true };
    case ERROR_KIND.BAD_REQUEST: return { retry: 0, wait: () => 0, switchModel: false };
    default: return { retry: 0, wait: () => 0, switchModel: false };
  }
}

/** İstifadəçiyə göstərilən sadə izah (texniki ad olmadan). */
export function plainError(kind, providerLabel) {
  const source = providerLabel ? `${providerLabel} bağlantısı` : 'AI bağlantısı';
  switch (kind) {
    case ERROR_KIND.AUTH:
      return `${source} açarı qəbul etmədi. Tənzimləmələr → Beyin bölməsində açarı yoxlayın.`;
    case ERROR_KIND.QUOTA:
      return `${source} limiti doldu. Tənzimləmələrdən başqa provayder seçin və ya bir az sonra yenidən yazın.`;
    case ERROR_KIND.RATE:
      return `${source} hazırda çox sorğu aldığı üçün cavab vermədi. Bir neçə saniyə sonra yenidən yazın.`;
    case ERROR_KIND.TIMEOUT:
      return `${source} vaxtında cavab vermədi. İnterneti yoxlayın və ya mesajı bir dəfə də göndərin.`;
    case ERROR_KIND.NETWORK:
      return 'İnternetə qoşulmaq alınmadı. Şəbəkəni yoxlayıb yenidən yazın.';
    case ERROR_KIND.NOT_FOUND:
      return 'Seçilmiş model artıq mövcud deyil. Tənzimləmələrdə “Gətir” düyməsi ilə modeli yeniləyin.';
    case ERROR_KIND.TOO_LARGE:
      return 'Sorğu seçilmiş model üçün çox böyükdür. Söhbəti qısaldın və ya daha geniş limitli model seçin.';
    case ERROR_KIND.SERVER:
      return `${source} tərəfində müvəqqəti xəta var. Bir az sonra yenidən cəhd edin.`;
    default:
      return 'Cavab alınmadı. Yenidən cəhd edin və ya Tənzimləmələrdən başqa model seçin.';
  }
}

/* ---------------- model planı ---------------- */

function tierFor(provider, complexity) {
  if (complexity === COMPLEXITY.SIMPLE) return ['fast', 'standard'];
  if (complexity === COMPLEXITY.COMPLEX) return ['strong', 'standard', 'fast'];
  return ['standard', 'fast', 'strong'];
}

function pushCandidate(list, seen, candidate) {
  if (!candidate || !candidate.model) return;
  const key = `${candidate.provider}::${candidate.model}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push(candidate);
}

/**
 * Provayderə uyğun namizəd model siyahısı qurur.
 * - İstifadəçi modeli açıq seçibsə, o birinci sınanır.
 * - Sonra həmin provayderin tapşırığa uyğun səviyyəsi.
 * - Sonra ehtiyat açarı olan digər provayderlər (kontekst itmədən).
 * @returns {Array<{provider:string, model:string, tier:string, reason:string}>}
 */
export function buildPlan({ settings, task, sticky = null, tried = [] } = {}) {
  const plan = [];
  const seen = new Set(tried.map((t) => `${t.provider}::${t.model}`).filter(Boolean));
  const complexity = task?.complexity || COMPLEXITY.STANDARD;
  const hasImage = Boolean(task?.hasImage);
  const needsVision = hasImage;   // şəkil yalnız vision qabiliyyətli modelə gedir

  if (sticky?.provider && sticky?.model) {
    pushCandidate(plan, seen, { ...sticky, tier: 'sticky', reason: 'cari model' });
  }

  const activeId = settings.provider;
  const active = PROVIDERS[activeId] || PROVIDERS.custom;

  if (settings.model) {
    pushCandidate(plan, seen, {
      provider: activeId,
      model: settings.model,
      tier: 'manual',
      reason: 'seçilmiş model'
    });
  }

  if (hasImage && active.vision) {
    for (const model of active.visionModels || []) {
      pushCandidate(plan, seen, { provider: activeId, model, tier: 'vision', reason: 'şəkil' });
    }
  }

  if (!needsVision) {
    // Şəkil yoxdursa — mürəkkəbliyə uyğun mətn modelləri.
    for (const tier of tierFor(active, complexity)) {
      pushCandidate(plan, seen, {
        provider: activeId,
        model: active.tiers?.[tier],
        tier,
        reason: `mürəkkəblik: ${complexity}`
      });
    }
  }
  /* Şəkil varsa yuxarıdaki vision siyahısı kifayətdir: mətn modelinə şəkil
     göndərmək 400 xətası verərdi. */

  // Digər provayderlər — yalnız həqiqətən açarı varsa.
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    if (id === activeId || id === 'custom') continue;
    if (!keyForProvider(settings, id)) continue;
    if (needsVision && !provider.vision) continue;
    const tiers = needsVision ? ['vision'] : tierFor(provider, complexity);
    for (const tier of tiers) {
      const models = hasImage ? provider.visionModels || [] : [provider.tiers?.[tier]];
      for (const model of models) {
        pushCandidate(plan, seen, { provider: id, model, tier, reason: 'ehtiyat provayder' });
      }
    }
  }

  return plan;
}

export function providerLabel(id) {
  return (PROVIDERS[id] || PROVIDERS.custom).label;
}
