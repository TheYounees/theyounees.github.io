/* NOVA — provayderlər, model səviyyələri və standart tənzimləmələr. */

export const APP = Object.freeze({
  name: 'NOVA',
  fullName: 'NOVA — Neural Operating & Virtual Assistant',
  version: '3.3',
  versionCode: 27,
  buildDate: '2026-11-29',
  /* Dəyişməz: yeniləmə uyğunluğu və istifadəçi məlumatlarının qorunması üçün. */
  packageId: 'az.jarvis.app'
});

/* Hər provayderin öz endpoint-i, autentifikasiyası və model səviyyələri var.
   Model adındakı "openai/" prefiksi provayderi göstərmir — OpenRouter üzərindən
   gedən sorğu yenə OpenRouter endpoint-inə və OpenRouter açarına gedir. */
export const PROVIDERS = {
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyHint: 'console.groq.com/keys — pulsuz açar. Sürətli və qənaətcil; limitdə NOVA ehtiyat modelə keçir.',
    needsKey: true,
    auth: 'bearer',
    tools: true,
    context: 131072,
    tiers: {
      fast: 'llama-3.1-8b-instant',
      standard: 'llama-3.3-70b-versatile',
      strong: 'llama-3.3-70b-versatile'
    },
    vision: true,
    visionModels: [
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-4-maverick-17b-128e-instruct'
    ]
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyHint: 'platform.openai.com/api-keys — ödənişli açar. Keyfiyyət üstündür, xərc daha yüksəkdir.',
    needsKey: true,
    auth: 'bearer',
    tools: true,
    context: 128000,
    tiers: {
      fast: 'gpt-4o-mini',
      standard: 'gpt-4o-mini',
      strong: 'gpt-4o'
    },
    vision: true,
    visionModels: ['gpt-4o-mini', 'gpt-4o']
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: 'openrouter.ai/keys — bir açarla onlarla model. Model siyahısı provayderdən asılıdır.',
    needsKey: true,
    auth: 'bearer',
    tools: true,
    context: 128000,
    tiers: {
      fast: 'meta-llama/llama-3.1-8b-instruct',
      standard: 'meta-llama/llama-3.3-70b-instruct',
      strong: 'openai/gpt-4o'
    },
    vision: true,
    visionModels: ['openai/gpt-4o-mini']
  },
  ollama: {
    label: 'Ollama (lokal)',
    baseUrl: 'http://localhost:11434/v1',
    keyHint: 'Açar lazım deyil — kompüterinizdə Ollama işləməlidir.',
    needsKey: false,
    auth: 'none',
    tools: false,
    context: 8192,
    tiers: {
      fast: 'llama3.2',
      standard: 'llama3.2',
      strong: 'qwen2.5-coder:7b'
    },
    vision: false,
    visionModels: []
  },
  custom: {
    label: 'Digər (OpenAI uyğun)',
    baseUrl: '',
    keyHint: 'OpenAI formatını dəstəkləyən istənilən endpoint.',
    needsKey: true,
    auth: 'bearer',
    tools: true,
    context: 32000,
    tiers: { fast: '', standard: '', strong: '' },
    vision: true,
    visionModels: []
  }
};

export const DEFAULT_SETTINGS = {
  provider: 'groq',
  apiKey: '',
  /* Ehtiyat provayder açarları — fallback yalnız açarı olan provayderə keçir. */
  providerKeys: {},
  baseUrl: '',
  model: '',
  temperature: 0.72,
  speak: true,
  voiceUri: '',
  rate: 1.05,
  pitch: 1.0,
  wakeWord: false,
  searchKey: '',
  city: 'Bakı',
  historyLimit: 16,
  tokenBudget: 6000,
  requestTimeout: 20000,
  driveClientId: '',
  driveClientSecret: '',
  driveSync: false,
  evolution: { enabled: false, schemaVersion: 3 },
  /* İnkişaf sistemi: kod təklifi avtomatik yoxlanılır, lakin heç vaxt
     istifadəçi təsdiqi olmadan buraxılışa düşmür. */
  development: { autoVerify: true, keepPatch: true }
};

export function keyForProvider(settings, providerId) {
  if (!settings) return '';
  const id = String(providerId || settings.provider || '');
  if (id === settings.provider && settings.apiKey) return String(settings.apiKey);
  const map = settings.providerKeys || {};
  return map[id] ? String(map[id]) : '';
}

export function providerConfig(settings) {
  const base = PROVIDERS[settings.provider] || PROVIDERS.custom;
  const baseUrl = (settings.baseUrl || base.baseUrl || '').replace(/\/+$/, '');
  const model = settings.model || base.tiers?.standard || '';
  return { ...base, baseUrl, model, id: settings.provider, apiKey: keyForProvider(settings, settings.provider) };
}

/* E0 — evolution sxemi: DEFOLT SÖNDÜRÜLMÜŞ (kill switch OFF).
   Özünü təkmilləşdirmə yalnız açıq istifadəçi razılığı ilə; E0-da heç bir mərhələ aktiv deyil. */
export const EVOLUTION = Object.freeze({
  schemaVersion: 3,
  enabled: false,
  killKey: 'jarvis.evolution.kill',
  optInKey: 'jarvis.evolution.optin',
  /* Kill switch OFF olduqca heç bir mərhələ işləmir. Açıq razılıqdan sonra
     yalnız kod mühərriki (sandbox) aktivləşir — production dəyişikliyi yenə
     istifadəçi təsdiqi tələb edir. */
  enabledStages: Object.freeze(['codeengine']),
  audit: Object.freeze({ enabled: true, maxEntries: 200, includeContent: false })
});

export const EVOLUTION_STAGES = Object.freeze(['self', 'telemetry', 'codeengine', 'modelrouter']);

/** Fail-closed qapı: yalnız boolean `true` + açıq opt-in + düzgün sxem versiyası.
   Kill switch ('1') hər şeyi üstələyir. İstənilən qeyri-müəyyən hal → false. */
export function evolutionEnabled(settings = {}, flags = {}) {
  try {
    const flag = (v) => v === true || v === 1 || v === '1' || v === 'true';
    if (flag(flags.kill)) return false;
    const evo = (settings && settings.evolution) || {};
    if (Number(evo.schemaVersion) !== EVOLUTION.schemaVersion) return false;
    if (evo.enabled !== true) return false;
    return flag(flags.optIn);
  } catch {
    return false;
  }
}

export function evolutionStageEnabled(stage, settings = {}, flags = {}) {
  if (!EVOLUTION_STAGES.includes(stage)) return false;
  if (!EVOLUTION.enabledStages.includes(stage)) return false;
  return evolutionEnabled(settings, flags);
}

export const QUICK_ACTIONS = [
  'Sabah üçün plan qur',
  'Bugünkü hava necədir?',
  'YouTube-dan təsadüfi musiqi aç',
  'Səsi artır',
  'Məni xatırla: hər səhər idman edirəm',
  'Fənəri yandır'
];

export const CAPABILITIES = [
  { key: 'speech', label: 'Nitqin tanınması' },
  { key: 'tts', label: 'Səsli cavab' },
  { key: 'torch', label: 'Fənər' },
  { key: 'volume', label: 'Səs səviyyəsi' },
  { key: 'media', label: 'Media idarəetməsi' },
  { key: 'apps', label: 'Tətbiq açma' },
  { key: 'bluetooth', label: 'Bluetooth' },
  { key: 'share', label: 'Paylaşma' },
  { key: 'notify', label: 'Bildirişlər' },
  { key: 'geolocation', label: 'Məkan' },
  { key: 'battery', label: 'Batareya' },
  { key: 'clipboard', label: 'Bufer' }
];

export const AZ_WEEKDAYS = ['bazar günü', 'bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə'];

export const AZ_MONTHS = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'
];

/** Brauzerin locale dəstəyindən asılı olmayan Azərbaycan dili tarixi. */
export function formatAzDate(date = new Date()) {
  return `${date.getDate()} ${AZ_MONTHS[date.getMonth()]} ${date.getFullYear()}, ${AZ_WEEKDAYS[date.getDay()]}`;
}

export function formatAzTime(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
