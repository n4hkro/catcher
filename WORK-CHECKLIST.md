# İş cihazında yoxlama planı — 1.8.0

> Bu sənəd 1.x versiyasına aiddir. 2.0 üçün [cari təlimata](README.md) baxın.

Yalnız səlahiyyətli mühitdə və təşkilatın qaydalarına uyğun işlət. Raw rejim şifrəsiz token, parol, cookie, şəxsi məlumat və sənədlər toplaya bilər. Bütün faylları yerli təhlükəsiz yerdə saxla, paylaşmazdan əvvəl həm JSON/ZIP-i, həm də çıxarılmış bütün faylları təmizlə. Base64 şifrələmə deyil.

## Başlamadan əvvəl

- `raw-capture/` qovluğunun 1.8.0 olduğuna, iş cihazında Chrome-a quraşdırıldığına və yerli diskdə kifayət qədər yer olduğuna əmin ol. Portal üçün icazə verilmiş test hesabı/məlumatı istifadə et.
- Başqa API/CDN origin-ləri üçün popup-da dəqiq HTTPS origin-ə ayrıca icazə ver. İcazə vermək cross-origin iframe DOM-unun avtomatik toplanması demək deyil.
- Həssas rejimi seç, təsdiqlə, capture başlat, sonra səhifəni yenilə. Daha əvvəl baş verən request-lər geri qaytarılmır. İcazəli və zərərsiz ilk oxuma ekranında qısa pilot et.

## Hər bölmədə

- Hər menu/submenu, tab, dropdown, modal, form, oxuma səhifəsi, boş/dolu vəziyyət, təhlükəsiz filtr/sort/səhifələmə və lazy-load üçün scroll et. Mühüm hər yeni vəziyyətdə manual snapshot çək. Oxuma sorğusunun özünün də yan təsiri ola bilər; öz iş qaydalarına əməl et.
- İmzalama, təsdiq, silmə, göndərmə və digər dəyişiklikləri icazə və uyğun sınaq mühiti olmadan icra etmə. Açılmayan/rol ilə gizlənən sahələrin inventarda olmaması onların mövcud olmadığını göstərmir.
- Popup-da record artımını və bridge/asset xəbərdarlıqlarını izlə. 100,000 rekord və asset limitlərinə yaxınlaşma; say çoxalırsa ayrı sessiya aç. Yenidən açılan fərqli tab üçün ayrıca capture lazımdır.

## Dayandır, yoxla, ixrac et

- Son hərəkətdən və sorğulardan sonra gözlə. Dayandır bas və popup-ı proses bitənədək açıq saxla. Növbə hələ doludursa xəbərdarlığı oxuyub yenidən Dayandır. Timeout varsa yarımçıq payload qeydləri ola bilər.
- **Capture-ı yoxla** düyməsini bas. `raw hadisə` sıfır olmamalı, problemli hissələr / çatışmayan istiqamətlər / timeout / bridge və asset səhvləri araşdırılmalıdır. Sıfır problem tamlıq sübutu deyil. Yoxlama yalnız saxlanmış qeydləri müqayisə edir, tamamilə görünməyən sorğunu aşkar edə bilməz.
- JSON və ZIP ixrac et, hər birinin həcmli və açıla bildiyini, ZIP-də `avis_raw_inventory.json` və `assets/` olduğunu yoxla. Yalnız faylları təsdiqlədikdən sonra sessiyanı sil. Hər sessiya faylına bölmə/rol adı ver; məxfi URL və məlumatları fayl adına yazma.
- Əlavə sığorta üçün, **icazə və məxfilik qaydaları uyğundursa**, Chrome DevTools → Network → Preserve log istifadə edib eyni gediş üçün həssas məlumatları daxil edən HAR export-unu ayrıca saxlamaq olar. HAR da şifrə/token/şəxsi məlumat saxlaya bilər; brauzer versiyası, cache, buffer və CORS məhdudiyyətləri səbəbilə o da tamlıq zəmanəti deyil. Portal/Chrome siyasəti qadağan edirsə istifadə etmə. HAR və extension capture müqayisəsi boşluqları aşkar etməyə kömək edə bilər.

## Evdə agentə hazırlıq

- Hər JSON üçün `node extract-payloads.cjs INPUT_JSON NEW_EMPTY_DIR` işlə. `index.json` içində `missing`, hər hissədə `problems`, `truncated`, `unavailable` və `error` yoxla. `.bin` faylları real body/DOM byte-larıdır; onları icra etmə.
- `node analyze-export.cjs INPUT_JSON OUTPUT_DIR` və `node analyze-assets.cjs INPUT_JSON UNZIPPED_ASSETS OUTPUT_JSON` ilə struktur və statik JS izlərini çıxar. Bunlar yalnız müşahidə və ya statik namizəddir; agentə fərziyyələri fakt kimi təqdim etmə.
- Həssas dəyərləri **orijinal JSON-un base64 hissələrindən, raw header/URL-lərdən, ZIP içindəki JSON və asset-lərdən, çıxarılmış `.bin`/index fayllarından və HAR-dan** ayrı-ayrılıqda təmizlə. Yalnız çıxarılmış `.bin`-i silmək/təmizləmək orijinal export-u təmizləmir. Paylaşım icazəsi olan materialı agentə ver.

## Bilməli olduğun sərhədlər

Səhifə heç vaxt açılmayıbsa, hesabın görmürsə və ya backend/DB məzmunu brauzerə göndərilməyibsə, extension bunu çıxara bilməz. Digər tab və worker trafikləri, closed Shadow DOM, bəzi cross-origin frame-lər, opaque response-lar, response stream-lər, 16 MiB-dan böyük body hissələri və browser icazələri qeyri-tam ola bilər. Tətbiq JS wrapper-larına həssas ola bilər; nasazlıq yaranarsa capture-ı dayandır və extension söndürülmüş tabda müqayisə et. Canlı portalda və həqiqi MV3 extension lifecycle-da bu versiya hələ sınaqdan keçirilməyib.
