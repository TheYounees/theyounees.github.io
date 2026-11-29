# NOVA — Neural Operating & Virtual Assistant

**Canlı sayt:** <https://theyounees.github.io/>
**APK:** <https://theyounees.github.io/jarvis-release.apk>

Azərbaycan dilində danışan, sizi tanıyan, yadda saxlayan və cihazınızı idarə edən şəxsi köməkçi.
Veb tətbiq saf HTML/CSS/JavaScript-dir və GitHub Pages-də işləyir; bütün yaddaş cihazda qalır.

> **Ad və uyğunluq:** istifadəçiyə görünən hər yerdə ad **NOVA**-dır. `az.jarvis.app` package ID,
> `jarvis.*` yaddaş açarları və `azjarvis://` OAuth sxemi yalnız yeniləmə uyğunluğu və mövcud
> istifadəçi məlumatlarının qorunması üçün dəyişməz saxlanılır.

## Cari buraxılış

| Sahə | Dəyər |
| --- | --- |
| Versiya | 3.2 |
| VersionCode | 26 |
| Package | `az.jarvis.app` (dəyişməz) |
| Min / target SDK | 26 / 34 |
| APK | `jarvis-release.apk` (release imzalı) |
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

## Google Drive və məlumatların qorunması

- Sinxronizasiya **ikiistiqamətlidir**: söhbətlər unikal `id` və `updatedAt` əsasında birləşdirilir,
  heç bir tərəf digərini kor-koranə əvəz etmir.
- Silinmiş söhbət/qeyd/xatirə üçün **tombstone** yazılır — başqa cihazdan geri qayıtmır.
- Hər sinxronizasiyadan əvvəl lokal surət saxlanılır (`jarvis.state.v3.pre-sync`).
- API açarları, client secret və Tavily açarı Drive-a və ixrac faylına yazılmır.
- JSON ehtiyat nüsxəsi APK-da native körpü ilə `Downloads/NOVA` qovluğuna yazılır; bərpa sistem fayl
  seçicisi (`ACTION_OPEN_DOCUMENT`) ilə aparılır.
- Yaddaş sxemi `v3`-dür; v2 açarları rollback üçün toxunulmaz qalır və miqrasiya markerlə qorunur.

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
assets/js/voice.js          nitq tanınması, sintez, “Nova” oyanma sözü
assets/js/ui.js             DOM, markdown, vizualizator, bölmələr
assets/js/app.js            hadisələr və axın
sw.js                       oflayn qabıq
android/                    APK qabığı (WebView + native körpü)
  AndroidManifest.xml       package az.jarvis.app (dəyişməz)
  src/az/jarvis/app/*.java
  build.sh                  Gradle-sız APK build
```

## APK-nı qurmaq

```bash
# tələblər: JDK 17, Android build-tools 34.0.0, platform android-34
export JAVA_HOME=/yol/jdk ANDROID_SDK_ROOT=/yol/android-sdk

cd android/optimize && npm ci        # esbuild (minifikasiya) üçün bir dəfə
cd ../..
VERSION_CODE=26 VERSION_NAME=3.2 bash android/build.sh release   # → jarvis-release.apk
```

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
