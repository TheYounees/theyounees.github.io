# NOVA — Neural Operating & Virtual Assistant

**Canlı sayt:** <https://theyounees.github.io/>
**APK:** <https://theyounees.github.io/NOVA-release.apk> (köhnə `jarvis-release.apk` linki də işləyir)

Azərbaycan dilində danışan, sizi tanıyan, yadda saxlayan və cihazınızı idarə edən şəxsi köməkçi.
Veb tətbiq saf HTML/CSS/JavaScript-dir və GitHub Pages-də işləyir; bütün yaddaş cihazda qalır.

> **Ad və uyğunluq:** istifadəçiyə görünən hər yerdə ad **NOVA**-dır. `az.jarvis.app` package ID,
> `jarvis.*` yaddaş açarları və `azjarvis://` OAuth sxemi yalnız yeniləmə uyğunluğu və mövcud
> istifadəçi məlumatlarının qorunması üçün dəyişməz saxlanılır.

## Cari buraxılış

| Sahə | Dəyər |
| --- | --- |
| Versiya | 3.3 |
| VersionCode | 28 |
| Package | `az.jarvis.app` (dəyişməz) |
| Min / target SDK | 26 / 34 |
| APK | `NOVA-release.apk` (release imzalı; `jarvis-release.apk` köhnə link üçün eyni fayl) |
| İmza sertifikatı (SHA-256) | `4B:0B:D4:69:E2:91:72:65:B6:36:6F:28:B3:D9:7B:EA:0E:B1:CA:73:53:2D:A5:6C:F0:5A:F4:32:9C:7C:68:73` |
| APK SHA-256 | `release.json` faylında (build-dən sonra yazılır) |

## İşə salma

1. Saytı açın (GitHub Pages və ya istənilən statik host).
2. İlk ekranda adınızı yazın və provayder seçin.
3. API açarını daxil edin:
   - **Groq** (standart, pulsuz): <https://console.groq.com/keys>
   - OpenAI, OpenRouter və ya lokal Ollama da dəstəklənir.
   - **Gemini istifadə olunmur** — əvvəlki qərardır, provayder siyahısından çıxarılıb.
4. **NOVA-nı işə sal** düyməsini basın.

Açar olmadan da tətbiq açılır, amma məhdud rejim olur: yalnız saat, hava və cihaz əmrləri işləyir.

## Model seçimi və fallback (`assets/js/router.js`)

1. **Mürəkkəblik:** sorğu `simple` / `standard` / `complex` kimi qiymətləndirilir (uzunluq, kod,
   analiz, riyaziyyat, “izah et”, “debug” və s. əlamətlər).
2. **Model səviyyəsi:** hər provayderin `fast` / `standard` / `strong` modelləri var; şəkil üçün
   ayrıca `vision` modeli seçilir.
3. **Sticky model:** eyni tapşırıq daxilində işləyən model saxlanılır, səbəbsiz dəyişdirilmir.
4. **Xəta növləri:** `auth`, `quota`, `rate`, `not_found`, `too_large`, `bad_request`, `server`,
   `timeout`, `network` — hər biri üçün ayrı limitli retry siyasəti var.
5. **Fallback:** eyni provayderin digər modeli, sonra **açarı olan** digər provayder sınanır.
   Söhbət konteksti (`messages`) fallback zamanı dəyişmir.
6. **Provayder ≠ model adı:** `openai/gpt-4o` kimi identifikator OpenRouter üzərindən işləyə bilər;
   sorğu həmişə seçilmiş provayderin endpoint-inə və açarına gedir.

Texniki hadisələr (model dəyişikliyi, limit, alət xətası) söhbət ekranına yazılmır — Tənzimləmələr →
Yaddaş → **Diaqnostika** bölməsində görünür.

## Cihaz idarəetməsi (`assets/js/intent.js`)

Təbii dil əvvəlcə **strukturlaşdırılmış niyyətə** çevrilir, sonra icra olunur — dil anlama və icra
bir-birindən ayrıdır. Dəstəklənən əmrlər: fənər, səs səviyyəsi (artır/azalt/faiz/mute), media
(play/pause/next/previous), tətbiq açma, tətbiq içində axtarış (YouTube, Spotify, Xəritə), kamera,
alarm, Wi-Fi/Bluetooth ayarları, zəng və SMS.

- **“YouTube-dan təsadüfi musiqi aç”** → niyyət `app_search`, tətbiq `youtube`, sorğu `random music
  playlist`; native tərəf YouTube-u açıb axtarış nəticələrini göstərir.
- Zəng və SMS **həssas** əməliyyatlardır: icradan əvvəl açıq təsdiq tələb olunur. Nömrə yoxdursa
  NOVA təsdiq yox, birbaşa sual verir.
- Wi-Fi/Bluetooth-u Android tətbiqlərə birbaşa söndürməyə icazə vermir — NOVA ayarlar ekranını açır
  və bunu dürüst bildirir.
- Native nəticə JSON kimi qaytarılır; səs səviyyəsi dəyişməyibsə əməliyyat **uğurlu sayılmır**.

## Şəkillər və multimodal

- Şəkil real `image_url` payload-u kimi göndərilir; söhbətdə preview görünür.
- Göndərməzdən əvvəl şəkil canvas ilə maksimum 1280 px və ~1.8 MB data URL-ə kiçildilir.
- Router şəkil üçün **yalnız** `vision` modeli seçir; mətn modelinə şəkil göndərilmir.
- Fallback zamanı şəkil payload-u saxlanılır (token hesablamasında şəkil sabit qiymətlə sayılır).

## NOVA Evolution — təhlükəsiz inkişaf sistemi (`assets/js/evolution.js`)

İstifadəçi “NOVA, özünə yeni funksiya əlavə et” deyəndə sistem layihəni araşdırır, plan qurur,
modeldən kod təklifi alır, statik yoxlayır və **təsdiq gözləyir**.

- **Kill switch defolt OFF.** Aktivləşmə yalnız istifadəçinin açıq razılığı ilə (yan menyu → İnkişaf).
- Production faylları birbaşa dəyişmir: hər tapşırıq ayrı sandbox qeydidir (`jarvis.dev.v1`).
- Statik yoxlama: mötərizə balansı, `eval`/dinamik `Function`, cookie, sirr axtarışı, naməlum endpoint,
sanitizasiyasız `innerHTML`, ölçü limiti.
- Mərhələlər: `draft → verifying → ready → approved → applied`; istənilən mərhələdə `rolled-back`.
- Təsdiqlənməmiş tapşırıq buraxılışa verilə bilməz; `approved` olmadan `applied` mümkün deyil.
- Tarixçə, toxunulan fayllar, yoxlama nəticələri və rollback qeydləri saxlanılır — API açarı və
  şəxsi məlumat yazılmır.

## Google Drive və məlumatların qorunması

- Sinxronizasiya **ikiistiqamətlidir**: söhbətlər unikal `id` və `updatedAt` əsasında birləşdirilir,
  heç bir tərəf digərini kor-koranə əvəz etmir.
- Silinmiş söhbət/qeyd/xatirə üçün **tombstone** yazılır — başqa cihazdan geri qayıtmır.
- Hər sinxronizasiyadan əvvəl lokal surət saxlanılır (`jarvis.state.v3.pre-sync`).
- API açarları, client secret və Tavily açarı Drive-a və ixrac faylına yazılmır.
- JSON ehtiyat nüsxəsi APK-da native körpü ilə `Downloads/NOVA` qovluğuna yazılır; bərpa sistem fayl
  seçicisi (`ACTION_OPEN_DOCUMENT`) ilə aparılır.
- Yaddaş sxemi `v3`-dür; v2 açarları rollback üçün toxunulmaz qalır və miqrasiya markerlə qorunur.
- OAuth `refresh_token` saxlanılır: access token vaxtı bitəndə sessiya avtomatik yenilənir, istifadəçi
  hər dəfə yenidən qoşulmur. PKCE verifier/state `localStorage`-da saxlanılır (APK-da xarici brauzer
  keçidi sessionStorage-ı itirirdi). Yalnız `invalid_grant` halında yenidən qoşulma tələb olunur.

## Quruluş

```
index.html                  interfeys qabığı (tablı tənzimləmələr, status, diaqnostika)
assets/styles.css           NOVA HUD dizaynı
assets/js/config.js         provayderlər, model səviyyələri, standart tənzimlər, evolution qapısı
assets/js/router.js         mürəkkəblik, model planı, xəta növləri, retry siyasəti
assets/js/store.js          yaddaş (v3), tombstone, diaqnostika, birləşdirmə
assets/js/llm.js            sistem təlimatı + chat completions + alət dövrü
assets/js/drive.js          Google Drive ikiistiqamətli sinxronizasiya
assets/js/tools.js          alətlər (hava, axtarış, cihaz, taymer...)
assets/js/intent.js         təbii dil → strukturlaşdırılmış cihaz əmri
assets/js/evolution.js      sandbox inkişaf sistemi, statik yoxlama, təsdiq/rollback
assets/js/voice.js          nitq tanınması, sintez, “Nova” oyanma sözü
assets/js/ui.js             DOM, markdown, vizualizator, bölmələr
assets/js/app.js            hadisələr və axın
sw.js                       oflayn qabıq
android/                    APK qabığı (WebView + native körpü)
  AndroidManifest.xml       package az.jarvis.app (dəyişməz)
  src/az/jarvis/app/*.java
  build.sh                  Gradle-sız APK build
.github/workflows/android-release.yml   bulud APK build + release sinxronizasiyası
tests/core.test.mjs         nüvə testləri (node tests/core.test.mjs)
```

## APK-nı qurmaq

```bash
# tələblər: JDK 17, Android build-tools 34.0.0, platform android-34
export JAVA_HOME=/yol/jdk ANDROID_SDK_ROOT=/yol/android-sdk

cd android/optimize && npm ci        # esbuild (minifikasiya) üçün bir dəfə
cd ../..
VERSION_CODE=28 VERSION_NAME=3.3 bash android/build.sh release   # → NOVA-release.apk
```

Bulud build: **Actions → NOVA APK release → Run workflow**. Lazım olan secrets:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`,
(istəyə bağlı) `ANDROID_CERT_SHA256`. Sayt/repo yalnız `publish=true` seçildikdə yenilənir.

- Build Gradle istifadə etmir: `aapt2`, `javac`, `d8`/R8, `zipalign`, `apksigner`.
- İmza açarı `android/keystore/` qovluğundadır və `.gitignore` ilə repodan kənardadır.
- Yeni buraxılışda `versionCode` mütləq artırılmalı, package ID və imza dəyişməməlidir —
  əks halda yeniləmə mövcud istifadəçi məlumatlarının üzərinə quraşdırıla bilməz.

## Yeniləmə qaydası

1. Dəyişiklikləri `assets/` və/və ya `android/` altında et.
2. `index.html`-də və `config.js`-də versiyanı yenilə, `README`-də buraxılış qeydini yaz.
3. APK-nı yuxarıdaki əmrlə yığ, `apksigner verify --print-certs` ilə sertifikatı yoxla.
4. APK SHA-256-sını `release.json`-a yaz, APK-nı saytın kökünə köçür.
5. Kod, sayt və APK eyni commit-dən buraxılmalıdır.

## Versiya tarixçəsi

- **3.3** (versionCode 28) — NOVA Evolution (sandbox inkişaf, statik yoxlama, təsdiq, rollback, kill
  switch); strukturlaşdırılmış cihaz niyyətləri və yeni native körpü (səs, media, kamera, tətbiq
  axtarışı); şəkillərin kiçildilməsi və vision-only router; Drive sessiyasının refresh token ilə
  davam etməsi; yığcam yan menyu, söhbət axtarışı, tək Tənzimləmələr girişi; GitHub Actions APK build;
  `tests/core.test.mjs` nüvə testləri. Build 28: real icazə mərkəzi (vəziyyət + birbaşa sistem ayarı),
  YouTube/ReVanced aşkarlanması və seçimi, inkişaf menyusunun yalnız aktivləşdirmə + kill switch +
  tarixçəyə endirilməsi, APK adının `NOVA-release.apk` olması.
- **3.2** (versionCode 26) — NOVA brendinqi; model router (mürəkkəblik → səviyyə, provayder fallback,
  xəta növünə uyğun limitli retry); Gemini çıxarıldı; söhbət ekranı təmizləndi (texniki hadisələr
  diaqnostikaya); yığcam UI və tablı tənzimləmələr; Drive ikiistiqamətli birləşdirmə + tombstone +
  sinxron öncəsi surət; APK-da native JSON ixrac/import; WebView debug yalnız debuggable build-də.
- **3.0** (versionCode 21) — Drive 4 ayrı fayl, giriş qapısı, söhbətlər, Groq vision.
- **2.0** (versionCode 11) — pulsuz ehtiyat rejimi çıxarıldı, açar yoxdursa aydın mesaj.
- **1.0** (versionCode 1) — ilk debug imzalı APK.

## Məxfilik

- Profil, xatirələr, qeydlər və söhbətlər yalnız cihazın `localStorage`-ında saxlanılır.
- Mesajlar birbaşa seçdiyiniz provayderə göndərilir; arada başqa server yoxdur.
- `İxrac et` API açarlarını fayla yazmır.
- Şifrə, bank kartı, token kimi həssas məlumatlar sistem təlimatı ilə yadda saxlanmır.
