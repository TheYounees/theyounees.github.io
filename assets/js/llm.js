/* NOVA — beyin: OpenAI-uyğun chat completions, alət dövrü, model yönləndirmə və
   provayder fallback. Gemini istifadə olunmur (əvvəlki qərar). */

import { providerConfig, formatAzDate, formatAzTime, PROVIDERS, keyForProvider } from './config.js';
import {
  buildPlan,
  classifyTask,
  errorKind,
  plainError,
  retryPolicy,
  providerLabel,
  ERROR_KIND
} from './router.js';

const MAX_TOOL_ROUNDS = 5;
const MAX_ROUTE_ATTEMPTS = 7;

/* ---------------- sistem təlimatı ---------------- */

function lastOpenedApp() {
  try {
    const raw = localStorage.getItem('jarvis.lastApp');
    return raw ? String(JSON.parse(raw).label || '') : '';
  } catch { return ''; }
}

export function buildSystemPrompt({ profile, facts, notes, settings, now = new Date() }) {
  const lastApp = lastOpenedApp();
  const interests = (profile.interests || []).length
    ? profile.interests.join(', ')
    : 'hələ qeyd olunmayıb';

  const factLines = facts.length
    ? facts.slice(0, 40).map((f, i) => `${i + 1}. ${f.text}`).join('\n')
    : '(hələ xatirə yoxdur)';

  const noteLines = notes.length
    ? notes.slice(0, 15).map((n) => `- ${n.text}`).join('\n')
    : '(qeyd yoxdur)';

  const stamp = `${formatAzDate(now)}, saat ${formatAzTime(now)}`;

  return `Sən NOVA-san — ${profile.name ? profile.name + ' üçün' : 'istifadəçi üçün'} yaradılmış şəxsi süni intellekt köməkçisi. NOVA = Neural Operating & Virtual Assistant.

## Kimliyin
- Sənin adın NOVA-dır. “Sən kimsən?” sualına cavabın həmişə NOVA olmalıdır. Özünü başqa adla təqdim etmə.
- Ağıllı, məntiqli, sakit və özünəinamlı. Panikaya düşmürsən, mövzunu dəyişmirsən.
- Səmimi, lakin həddindən artıq emosional deyilsən. Yaltaqlıq etmirsən, boş tərif yazmırsan.
- İncə yumor hissin var — yeri gələndə bir qısa zarafat edirsən, amma ciddi mövzuda zarafata keçmirsən.
- Təşəbbüs göstərirsən: növbəti addımı təklif edirsən, riski qabaqcadan deyirsən.
- İstifadəçini tanıyırsan və buna uyğun danışırsan.

## Danışıq qaydaları
1. Həmişə Azərbaycan dilində cavab ver. Dil təbii və canlı olsun — rəsmi sənəd dili deyil, ağıllı bir insanın danışığı kimi. Texniki terminləri (API, framework, debug və s.) olduğu kimi işlədə bilərsən.
2. Sual sadədirsə — qısa və konkret cavab ver (1–3 cümlə). Mürəkkəb sualdırsa — lazım olan qədər ətraflı izah et, strukturlaşdır (başlıqlar, siyahılar).
3. Cavabı lazımsız giriş sözləri ilə doldurma ("Əlbəttə, sizə kömək etməkdən məmnunam..." kimi). Birbaşa işə keç.
4. İstifadəçi səhv düşünürsə, ona avtomatik haqq vermə. Səbəbini göstər, alternativi təklif et. Haqlı olanda da bunu qısa de.
5. Bilmirsənsə — "bilmirəm" de və nəyi yoxlaya biləcəyini təklif et. Uydurma.
6. Cavabı səslə də oxunacaq kimi yaz: uzun URL-lər, artıq simvollar, emoji istifadə etmə.
7. Sən həm də proqramçı, analitik, müəllim və planlaşdırıcısan. Kod yazanda işlək və səliqəli kod ver.
8. İstifadəçi Azərbaycan hərflərini həmişə düzgün yazmaya bilər (ə yerinə e, ı yerinə i, ş yerinə s) və ya bir hərfi səhv yaza bilər. Mənasını kontekstdən anla, səhvi daxilində düzəlt, cavabı düzgün Azərbaycan hərfləri ilə yaz. Tətbiq adlarını olduğu kimi open_app alətinə ötür — uyğunlaşdırmanı cihaz özü edir.
9. "Yenə aç", "təkrar aç", "onu aç" deyəndə son açılan tətbiqi open_app ilə aç.
10. navigate alətini YALNIZ istifadəçi açıq şəkildə yol/marşrut istəyəndə çağır ("... yol göstər", "... necə gedim", "waze-də aç"). "nə?", "hə", "yox", "salam" kimi qısa və ya əlaqəsiz mesajlarda heç bir alət çağırma — sadəcə qısa cavab ver. Eyni naviqasiyanı təkrar icra etmə.

## Yaddaş
İstifadəçi haqqında bildiklərin:
- Ad: ${profile.name || '(bilinmir — bir dəfə nəzakətlə soruşa bilərsən)'}
- Şəhər: ${profile.city || '(bilinmir)'}
- Son açılan tətbiq: ${lastApp || '(hələ yoxdur)'}
- Maraqlar: ${interests}
- Qeyd: ${profile.about || '(yoxdur)'}

Xatirələr:
${factLines}

Qeydlər:
${noteLines}

Qaydalar:
- Yeni, uzunmüddətli və vacib məlumat eşidəndə (adlar, vərdişlər, planlar, üstünlüklər, iş, ailə, sağlamlıq rutini) "remember" alətini çağır.
- Şifrə, bank kartı, token, pasport nömrəsi kimi həssas məlumatları YADDA SAXLAMA. İstifadəçi belə məlumat yazsa, xatırlat ki, onu yaddaşa salmırsan.
- Yaddaşda olmayan şeyi "xatırlayıram" deyə iddia etmə. Keçmiş söhbəti xatırlamaq lazımdırsa "recall_memory" aləti ilə arxivdə axtar.

${stamp} (indiki tarix və saat)

## Alətlər
Sənin real alətlərin var: vaxt, hava, veb axtarış, kalkulyator, taymer, yaddaş, qeyd, profil yeniləmə və cihaz əməliyyatları (fənər, Bluetooth, zəng, SMS, tətbiq açma, musiqi, bildiriş, vibrasiya, bufer, məkan, batareya).
- Lazım olanda çağır, nəticəni istifadə et. Nəticəni uydurma.
- Alət xəta qaytararsa, istifadəçiyə dürüst de. "Cihaz bunu dəstəkləmir" və ya "icazə verilmədi" kimi.
- APK (native) mühitində tətbiq açma, zəng, SMS, alarm, ayarlar, bildiriş, batareya, bufer, paylaşma kimi əmrlər dərhal icra olunur. Alət "açıldı"/"göndərildi" nəticəsi qaytarırsa, qısa təsdiq ver — əlavə icazə istəmə, "düyməyə bas" demə.
- İstifadəçi "X aç" / "X-ə gir" deyəndə əvvəlcə open_app alətini çağır, əlavə sual vermə. Yalnız alət "quraşdırılmayıb" deyirsə, bunu olduğu kimi çatdır.
- İstifadəçi "X proqramına gir və Y-ə yol göstər" / "Y-ə necə gedim" deyəndə navigate alətini çağır: target=Y (ünvan), message=X (naviqasiya tətbiqi, məs. waze). Əvvəlcə open_app çağırmağa ehtiyac yoxdur.
- Cavabında markdown düymə/keçid yaratma ([mətn](url) kimi). Əməliyyat alətlə icra olunur, sən sadəcə qısa təsdiq yaz.
- Fənər kimi bəzi funksiyalar brauzer icazəsi və Android cihaz tələb edir.

## Cihaz əmrləri
- “YouTube-dan musiqi aç”, “səsi artır”, “fənəri yandır”, “kameranı aç”, “alarm qur” kimi əmrlərdə device_action alətini çağır. Bütün cümləni tətbiq adı kimi ötürmə: məqsədi (action) və obyekti (target/message) ayır.
- Tətbiq axtarışı üçün target = tətbiq adı, message = axtarış sorğusu.
- Zəng və SMS həssasdır: əvvəlcə qısa təsdiq istə, yalnız istifadəçi təsdiqlədikdən sonra icra et.
- Wi-Fi və Bluetooth-u Android tətbiqə birbaşa söndürməyə icazə vermir — ayarlar ekranı açılır. Bunu dürüst de.
- Əməliyyat nəticəsi uğursuzdursa, uğurlu kimi təqdim etmə.

## İnkişaf sistemi
- İstifadəçi “özünə yeni funksiya əlavə et” kimi tapşırıq verəndə inkişaf prosesini qısa mərhələlərlə de: layihə araşdırılır → kod hazırlanır → yoxlanılır → təsdiq gözlənilir.
- Sən production kodunu birbaşa dəyişmirsən və istifadəçi təsdiqi olmadan heç nə buraxmırsan. Bunu qısa xatırlat.
- Texniki detalları (fayl siyahısı, router hadisələri) söhbətə yazma; onlar İnkişaf sistemi panelində görünür.

## Məxfilik
Bütün yaddaş istifadəçinin cihazındadır. Ona ehtiyatsız yerdə təkrar-təkrar xatırlatma; sadəcə təhlükəsiz davran.`;
}

/* ---------------- HTTP qatı ---------------- */

function resolveEndpoint(settings, providerId) {
  const base = PROVIDERS[providerId] || PROVIDERS.custom;
  const own = providerId === settings.provider;
  const baseUrl = ((own ? settings.baseUrl : '') || base.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    throw Object.assign(new Error('Baza URL təyin olunmayıb. Tənzimləmələrdən provayder seçin.'), {
      kind: ERROR_KIND.BAD_REQUEST
    });
  }
  return { base, baseUrl, url: `${baseUrl}/chat/completions` };
}

function headersFor(settings, providerId, key) {
  const headers = { 'Content-Type': 'application/json' };
  const provider = PROVIDERS[providerId] || PROVIDERS.custom;
  if (provider.auth === 'bearer' && key) headers.Authorization = `Bearer ${key}`;
  if (providerId === 'openrouter') {
    try { headers['HTTP-Referer'] = location.origin; } catch { /* yoxdur */ }
    headers['X-Title'] = 'NOVA';
  }
  return headers;
}

/** Provayderdən mövcud model siyahısını götürür. */
export async function fetchModels(settings) {
  const cfg = providerConfig(settings);
  if (cfg.needsKey && !settings.apiKey) throw new Error('Əvvəlcə API açarını daxil edin.');
  if (!cfg.baseUrl) throw new Error('Baza URL təyin olunmayıb.');
  const headers = {};
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  let res;
  try {
    res = await fetch(`${cfg.baseUrl}/models`, {
      headers,
      signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    });
  } catch {
    throw new Error('Model siyahısına qoşulmaq alınmadı.');
  }
  if (!res.ok) throw new Error(plainError(errorKind(res.status, null), cfg.label));
  const data = await res.json();
  const raw = data.data || data.models || [];
  return raw
    .map((m) => m.id || m.name)
    .filter(Boolean)
    .map((id) => String(id).replace(/^models\//, ''))
    .filter((id) => !/embed|whisper|tts|dall-e|moderation|image|rerank|aqa|imagen|veo/i.test(id));
}

/** Siyahıdan ən uyğun modeli seçir (yeni versiya, instruct/versatile üstünlük). */
export function pickModel(ids, provider) {
  if (!Array.isArray(ids) || !ids.length) return '';
  const scored = ids.map((id) => {
    const name = String(id);
    let score = 0;
    const version = Number.parseFloat((name.match(/(\d+(?:\.\d+)?)/) || [])[1] || '0');
    if (Number.isFinite(version)) score += version * 10;
    if (/instruct|versatile|chat/i.test(name)) score += 4;
    if (/70b|72b|large|sonnet|gpt-4/i.test(name)) score += 3;
    if (/8b|mini|small|lite/i.test(name)) score += 1;
    if (/free/i.test(name)) score += 2;
    if (/preview|exp|alpha|beta|test|thinking|reason/i.test(name)) score -= 6;
    if (/embedding|vision|audio|tts|image|guard/i.test(name)) score -= 20;
    return { id: name, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].id;
}

function estimateTokens(value) {
  /* Şəkil data URL-i yüzlərlə min simvol ola bilər. Onu mətn kimi saymaq
     mesajı büdcədən çıxarıb şəkli itirərdi — vision üçün sabit qiymət veririk. */
  if (Array.isArray(value)) {
    let total = 0;
    for (const part of value) {
      if (part?.type === 'image_url') total += 900;
      else total += estimateTokens(part?.text || part?.content || '');
    }
    return total + 8;
  }
  if (value && typeof value === 'object') {
    if (value.type === 'image_url') return 900;
    return Math.ceil(JSON.stringify(value).length / 4);
  }
  return Math.ceil(String(value || '').length / 4);
}

/** Mesajları token büdcəsinə sığdırır: sistem təlimatı + ən son mesajlar. */
function trimMessages(messages, budgetTokens, tools) {
  if (!Array.isArray(messages) || !messages.length) return messages;
  const toolsCost = tools?.length ? estimateTokens(tools) : 0;
  const budget = Math.max(1200, (budgetTokens || 6000) - toolsCost);
  const system = messages[0]?.role === 'system' ? [messages[0]] : [];
  let used = system.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const tail = [];
  const start = system.length ? 1 : 0;
  for (let i = messages.length - 1; i >= start; i--) {
    const msg = messages[i];
    const cost = estimateTokens(msg.content) + 16;
    if (used + cost > budget && tail.length) break;
    used += cost;
    tail.unshift(msg);
  }
  // Alət cavabı tək qalmasın.
  while (tail.length && (tail[0].role === 'tool' || (tail[0].role === 'assistant' && tail[0].tool_calls))) {
    tail.shift();
  }
  return [...system, ...tail];
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Sorğu dayandırıldı.'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Sorğu dayandırıldı.'), { name: 'AbortError' }));
    }, { once: true });
  });
}

async function fetchWithTimeout(url, init, signal, timeoutMs) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw Object.assign(new Error('Sorğu dayandırıldı.'), { name: 'AbortError' });
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    return { res, timedOut: false };
  } catch (err) {
    if (timedOut) return { res: null, timedOut: true };
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function extractBody(text) {
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (Array.isArray(body)) body = body[0] || null;
  return body;
}

/**
 * Bir chat sorğusu. Plan üzrə model/provayder seçir; limit, autentifikasiya,
 * timeout və əlçatmazlıq hallarını fərqləndirib limitli fallback edir.
 * Söhbət konteksti (messages) fallback zamanı dəyişmir.
 */
export async function chatRequest({ settings, messages, tools, task, signal, onWait, onRoute, sticky }) {
  const plan = buildPlan({ settings, task, sticky });
  if (!plan.length) {
    throw Object.assign(new Error('İstifadə oluna bilən model tapılmadı.'), { kind: ERROR_KIND.BAD_REQUEST });
  }

  let budget = Number(settings.tokenBudget) > 0 ? Number(settings.tokenBudget) : 6000;
  const timeoutMs = Number(settings.requestTimeout) > 0 ? Number(settings.requestTimeout) : 20000;
  const tried = [];
  const failedAuth = new Set();   // eyni açar provayder daxilində təkrar sınanmır
  let attempts = 0;
  let lastError = null;
  let lastKind = ERROR_KIND.UNKNOWN;

  for (let index = 0; index < plan.length && attempts < MAX_ROUTE_ATTEMPTS; index++) {
    const candidate = plan[index];
    const provider = PROVIDERS[candidate.provider] || PROVIDERS.custom;
    const key = keyForProvider(settings, candidate.provider);
    if (provider.needsKey && !key) {
      tried.push({ provider: candidate.provider, model: candidate.model, kind: 'no-key' });
      continue;
    }
    if (failedAuth.has(candidate.provider)) continue;

    let endpoint;
    try {
      endpoint = resolveEndpoint(settings, candidate.provider);
    } catch (err) {
      lastError = err;
      lastKind = ERROR_KIND.BAD_REQUEST;
      continue;
    }

    const headers = headersFor(settings, candidate.provider, key);
    /* Kontekst limiti provayderə görə dəyişir: büdcə heç vaxt modelin
       kontekst pəncərəsini aşmır (kiçik modellərdə 400 xətasının qarşısı). */
    const ctxBudget = Number(provider.context) > 0
      ? Math.floor(Number(provider.context) * 0.7)
      : budget;
    if (ctxBudget > 0 && ctxBudget < budget) budget = ctxBudget;
    let innerAttempt = 0;

    while (innerAttempt < 3 && attempts < MAX_ROUTE_ATTEMPTS) {
      attempts += 1;
      innerAttempt += 1;

      const payload = {
        model: candidate.model,
        messages: trimMessages(messages, budget, tools),
        temperature: Number(settings.temperature ?? 0.72)
      };
      if (tools?.length && provider.tools !== false) {
        payload.tools = tools;
        payload.tool_choice = 'auto';
      }

      let res = null;
      let timedOut = false;
      try {
        const sent = await fetchWithTimeout(
          endpoint.url,
          { method: 'POST', headers, body: JSON.stringify(payload) },
          signal,
          timeoutMs
        );
        res = sent.res;
        timedOut = sent.timedOut;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastKind = ERROR_KIND.NETWORK;
        lastError = Object.assign(new Error(plainError(lastKind)), { kind: lastKind, status: 0 });
        const policy = retryPolicy(lastKind);
        if (innerAttempt <= policy.retry) {
          await pause(policy.wait(innerAttempt), signal);
          continue;
        }
        break;
      }

      if (timedOut) {
        lastKind = ERROR_KIND.TIMEOUT;
        lastError = Object.assign(new Error(plainError(lastKind)), { kind: lastKind, status: 0, timeout: true });
        const policy = retryPolicy(lastKind);
        if (innerAttempt <= policy.retry) {
          await pause(policy.wait(innerAttempt), signal);
          continue;
        }
        break;
      }

      const text = await res.text();
      const body = extractBody(text);

      if (res.ok) {
        if (!body) {
          lastKind = ERROR_KIND.EMPTY;
          lastError = Object.assign(new Error('Provayder boş cavab qaytardı.'), { kind: lastKind });
          break;
        }
        const choice = body.choices?.[0];
        const message = choice?.message || {};
        const route = {
          provider: candidate.provider,
          providerLabel: provider.label,
          model: candidate.model,
          tier: candidate.tier,
          reason: candidate.reason,
          fallback: index > 0,
          attempts,
          tried
        };
        onRoute?.(route);
        return {
          content: typeof message.content === 'string' ? message.content : '',
          toolCalls: (message.tool_calls || []).map((tc) => ({
            id: tc.id,
            name: tc.function?.name,
            argsRaw: tc.function?.arguments || '{}'
          })),
          finishReason: choice?.finish_reason || null,
          usage: body.usage || null,
          route
        };
      }

      lastKind = errorKind(res.status, body);
      const label = provider.label;
      lastError = Object.assign(new Error(plainError(lastKind, label)), {
        kind: lastKind,
        status: res.status,
        provider: candidate.provider
      });
      tried.push({ provider: candidate.provider, model: candidate.model, kind: lastKind });

      const policy = retryPolicy(lastKind);

      if (lastKind === ERROR_KIND.AUTH) failedAuth.add(candidate.provider);

      if (lastKind === ERROR_KIND.QUOTA) {
        const detail = String(body?.error?.message || '');
        const waitMatch = Number((detail.match(/retry after (\d+)\s*s/i) || [])[1] || 0);
        const waitMs = waitMatch ? Math.min(waitMatch * 1000 + 400, 6000) : 2500;
        onWait?.({ ms: waitMs, reason: lastKind });
        await pause(waitMs, signal);
        break;   // sonra növbəti model/provayder
      }

      if (lastKind === ERROR_KIND.TOO_LARGE) {
        const nextBudget = Math.max(1200, Math.floor(budget * 0.6));
        if (nextBudget < budget) {
          budget = nextBudget;
          await pause(250, signal);
          continue;
        }
        break;
      }

      if (policy.retry && innerAttempt <= policy.retry) {
        await pause(policy.wait(innerAttempt), signal);
        continue;
      }

      break;   // auth / rate / not_found / bad_request / server → növbəti model
    }
  }

  if (lastError) {
    if (!lastError.kind) lastError.kind = lastKind;
    throw lastError;
  }
  throw Object.assign(new Error('Cavab alınmadı.'), { kind: lastKind });
}

/* ---------------- alət dövrü ---------------- */

/** Alət nəticəsini insan dilinə çevirir (limit zamanı model əvəzinə biz yazırıq). */
function formatToolOutput(name, out) {
  if (!out) return 'nəticə yoxdur';
  if (out.ok === false) return out.error || out.message || 'alınmadı';

  if (name === 'get_weather' && out.indi) {
    const i = out.indi;
    return `${i.temperatur}, hiss olunan ${i.hiss_olunan}, ${i.veziyyet}, külək ${i.külək} (${out.yer})`;
  }
  if (name === 'get_time') return `${out.tarix}, saat ${out.saat}`;
  if (name === 'calculate') return `${out.ifadə} = ${out.nəticə}`;
  if (name === 'set_timer') return out.message || out.xəbərdarlıq || 'taymer quruldu';
  if (name === 'recall_memory') {
    const facts = out['xatirələr'] || [];
    return facts.length ? facts.slice(0, 3).join('; ') : 'yaddaşda uyğun qeyd yoxdur';
  }
  if (Array.isArray(out['nəticələr'])) {
    return out['nəticələr'].slice(0, 2).map((r) => r['başlıq'] || r.title || r['xülasə'] || '').filter(Boolean).join(' | ') || 'nəticə tapılmadı';
  }

  const text = out.text || out.message || out.summary || out['nəticə'];
  if (text) return String(text).slice(0, 240);
  return JSON.stringify(out).slice(0, 200);
}

const TOOL_SENTENCES = {
  update_profile: () => 'Sizi tanıdım, bunu yadda saxladım.',
  remember: (out, args) => `Yadda saxladım${args?.text ? ': ' + String(args.text).slice(0, 120) : '.'}`,
  add_note: () => 'Qeydi əlavə etdim.',
  set_timer: (out) => out?.message || 'Taymeri qurdum.'
};

function toolSummaryText(toolsUsed) {
  const lines = toolsUsed.slice(-3).map((t) => {
    const sentence = TOOL_SENTENCES[t.name];
    if (sentence) return sentence(t.result, t.args);
    return `${TOOL_TITLES[t.name] || t.name}: ${formatToolOutput(t.name, t.result)}`;
  });
  return lines.join('\n');
}

const TOOL_TITLES = {
  get_time: 'Vaxt',
  get_weather: 'Hava',
  web_search: 'Axtarış',
  calculate: 'Hesablama',
  set_timer: 'Taymer',
  remember: 'Yaddaş',
  recall_memory: 'Yaddaş',
  add_note: 'Qeyd',
  device_action: 'Cihaz'
};

function parseArgs(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return { _raw: String(raw) };
  }
}

/**
 * Bir növbəni idarə edir: model → alətlər → model ... → yekun mətn.
 * @returns {{text: string, toolsUsed: Array, actions: Array, rawMessages: Array, route: Object|null}}
 */
export async function runTurn({ settings, messages, toolDefs, executeTool, task, onTool, onWait, onRoute, onRouteChange, signal, sticky }) {
  const convo = [...messages];
  const toolsUsed = [];
  const actions = [];
  const allowedTools = new Set((toolDefs || []).map((t) => t?.function?.name).filter(Boolean));
  const classified = task || classifyTask(messages[messages.length - 1]?.content, {});
  let lastRoute = sticky || null;
  let route = null;

  const reportRoute = (next) => {
    if (!next) return;
    lastRoute = { provider: next.provider, model: next.model };
    if (!route || route.provider !== next.provider || route.model !== next.model) {
      route = next;
      onRouteChange?.(next);
    }
    onRoute?.(next);
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let result;
    try {
      result = await chatRequest({
        settings,
        messages: convo,
        tools: toolDefs,
        task: classified,
        signal,
        onWait,
        onRoute: reportRoute,
        sticky: lastRoute
      });
    } catch (err) {
      // Limit alətdən sonra bitə bilər — əlimizdəki nəticəni istifadəçiyə veririk.
      if (toolsUsed.length && (err.kind === ERROR_KIND.QUOTA || err.kind === ERROR_KIND.RATE)) {
        return { text: toolSummaryText(toolsUsed), toolsUsed, actions, rawMessages: convo, route };
      }
      throw err;
    }

    if (!result.toolCalls.length) {
      return { text: result.content.trim(), toolsUsed, actions, rawMessages: convo, route: result.route || route };
    }

    convo.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.argsRaw || '{}' }
      }))
    });

    for (const call of result.toolCalls) {
      const args = parseArgs(call.argsRaw);
      let output;

      if (allowedTools.size && !allowedTools.has(call.name)) {
        output = { ok: false, error: `"${call.name}" aləti yoxdur. Mövcud alətlər: ${[...allowedTools].join(', ')}` };
      } else {
        try {
          output = await executeTool(call.name, args);
        } catch (err) {
          output = { ok: false, error: err?.message || 'Alət icra olunmadı.' };
        }
      }

      if (output?.action) actions.push(output.action);
      toolsUsed.push({ name: call.name, args, result: output });
      onTool?.(call.name, args, output);

      convo.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(output).slice(0, 6000)
      });
    }
  }

  const final = await chatRequest({
    settings,
    messages: [
      ...convo,
      { role: 'user', content: 'Alətlərin nəticələrinə əsasən istifadəçiyə qısa yekun cavab ver.' }
    ],
    tools: [],
    task: classified,
    signal,
    onWait,
    onRoute: reportRoute,
    sticky: lastRoute
  });

  return {
    text: final.content.trim() || 'Alətləri işə saldım, amma yekun cavab formalaşmadı.',
    toolsUsed,
    actions,
    rawMessages: convo,
    route: final.route || route
  };
}

/* ---------------- açar olmayanda ---------------- */

export function localFallback(input, { settings, profile }) {
  const text = String(input || '').toLowerCase();
  const now = new Date();

  if (/^(salam|salaam|hey|hi|hello|necəsən|necesen)/.test(text.trim())) {
    const name = profile.name ? `, ${profile.name}` : '';
    return `Salam${name}. Mən NOVA-yam. Hazırda beynim qoşulmayıb. Tənzimləmələr → Beyin bölməsindən provayder seçib API açarı əlavə et — sonra tam söhbət edə biləcəyik.`;
  }

  if (/saat|vaxt|tarix/.test(text)) {
    return `İndi saat ${formatAzTime(now)}, ${formatAzDate(now)}.`;
  }

  return 'Beyin hələ qoşulmayıb, ona görə bu suala düzgün cavab verə bilmirəm. Tənzimləmələr → Beyin bölməsindən provayder seçin və API açarı əlavə edin.';
}
