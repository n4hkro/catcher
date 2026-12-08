# Catcher 2.4.8 — toplama xəbərdarlıqlarının düzəlişi

7 dekabr 2026.

## Şəkildəki problemin səbəbi

Sessiyanın `completed` olması bütün məlumatın saxlanması demək deyil. Şəkildəki beş sayğac fərqli halları göstərir. Yalnız şəkildən konkret 16 resursun URL-lərini, 22 yaddaş kəsilməsinin səbəblərini və source map sorğusunun HTTP statusunu müəyyən etmək olmur; bunlar sessiyanın ixracı ilə araşdırılır. AVIS-in canlı hesabında yeni toplama aparılmayıb.

| Göstərici | Səbəb və nəticə |
| --- | --- |
| `cdp-DOMStorage-enable-unavailable: 1` | Tətbiq `chrome.debugger` vasitəsilə əlçatan olmayan `DOMStorage.enable` çağırırdı. Bu, saytın xətası deyil. 2.4.7 build-də real Chromium sınağı həmin xətanı təkrarladı. |
| `renderer-resource-unavailable: 16` | Renderer məzmunu qaytarmayıb. Say uğursuz cəhdlərdir; eyni URL təkrar sayıla və başqa kanalla saxlanmış ola bilər. 2.4.8 uyğun HTTP keşindən əlavə bərpa yolu istifadə edir. |
| `runtime-state-partial: 2` | İki runtime snapshot-u qisməndir. Getter/proxy və qapalı obyektlər icra edilmir; vaxt, dərinlik və obyekt limitləri də mövcuddur. Məhdudiyyət gizlədilmir. |
| `storage-budget: 22` | Yaddaş snapshot-larında limitə görə kəsilmələr qeydə alınıb; bu, 22 itmiş fayl demək deyil. Mövcud hədlər: cəmi 4 MiB, dəyər başına 1 MiB, 5000 qeyd və 6 saniyə. |
| `source-map-unavailable: 1` | Saytın bəyan etdiyi map oxunmayıb və ya etibarsızdır. Saxlanmış JavaScript ayrıca qalır. Yeni diaqnostika map URL-ni və xəta mətnini saxlayır. |

Chrome-un [rəsmi debugger sənədi](https://developer.chrome.com/docs/extensions/reference/api/debugger#restricted-domains) əlçatan domenləri sadalayır; `DOMStorage` bu siyahıda yoxdur. [Request.cache sənədi](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache) `only-if-cached` rejiminin keşdən oxuduğunu və keş boş olanda normal şəbəkə sorğusuna keçmədiyini izah edir.

## Dəyişiklik

- Dəstəklənməyən DOMStorage əmri və praktikada işləməyən hadisə emalı çıxarıldı. Dərin rejimin mövcud native müşahidəçisi uğurlu `Storage.setItem/removeItem/clear` çağırışlarının primitiv arqumentlərini saxlayır. Saytın əməliyyatı bir dəfə icra olunur, geri qaytarma və exception davranışı qorunur. Uğurlu müşahidə itki sayılmır. Stop/lease mexanizmi metodları bərpa edir; hadisə və byte limitləri background tərəfində də qorunur.
- Renderer resurs oxunuşu alınmadıqda dəyişməmiş, eyni origin-li frame-in HTTP keşi isolated world-dən oxuna bilər. `cache: only-if-cached`, `mode: same-origin`, `redirect: error`, 3 saniyə timeout və byte həddi tətbiq edilir. Service worker-in idarə etdiyi frame-lərdə bu yol buraxılır. Keş boşdursa yeni server sorğusu edilmir. Bərpa edilmiş fayl `source: http-cache-fallback` ilə işarələnir; keş versiyası köhnə ola bilər və cari renderer byte-ları ilə eynilik vəd edilmir.
- Source map xətaları URL və HTTP/parse xəta mətnini saxlayır.
- Popup uzun izahı və əlavə origin idarəsini açılıb-bağlanan bölmələrə keçirir. Versiya görünür, sessiya vəziyyəti Azərbaycan dilindədir, xam itki JSON-u əvəzinə sayğacların izahı verilir. Əsas toplama və ixrac düymələri 392×600 pəncərəyə sığır.

Birbaşa `localStorage.key = value` və `delete`, başqa tabdakı yazılar və obyekt arqumentlərinin çevrilməsi canlı metod müşahidəsinə daxil deyil; sonrakı bounded snapshot mövcud vəziyyəti saxlaya bilər. Keşdən silinmiş resurslar, serverin təqdim etmədiyi map-lər və runtime/storage limitləri üçün tamlıq iddiası edilmir. Köhnə sessiyaların sayğacları dəyişdirilmir. Mesaj API-si və IndexedDB sxemi dəyişmir.

## Yoxlama

- `npm run lint`, `npm run typecheck` keçdi.
- `npm test`: 68/68; native observer-in son accessor qorumasından sonra əlaqəli 9/9 test yenidən keçdi.
- `npm run test:browser`: Chromium 159.0.8154.6-da 6/6.
- Yeni browser testi 2.4.7 build-də `cdp-DOMStorage-enable-unavailable === 1` ilə uğursuz oldu; 2.4.8-də həmin xəta yoxdur və 4 canlı storage dəyişikliyi saxlanır.
- Renderer oxunuşu qəsdən rədd edilən cacheable PNG saxlanır, server sorğusu 1 olaraq qalır. Eyni qaydada rədd edilən `no-store` PNG üçün serverə təkrar sorğu getmir və çatışmazlıq açıq qalır.
- Keş oxunuşunun origin, naviqasiya, service worker və streamed byte sərhədləri, Storage argument conversion/exception/budget və source map URL diaqnostikası ayrıca yoxlanıldı.
- Popup-un bağlı və açıq xəbərdarlıq şəkilləri `test-results/capture-diagnostics/` daxilində yaradılıb və vizual baxışdan keçirilib. Əsas vəziyyətdə üfüqi və şaquli daşma yoxdur; uzun izah açıldıqda şaquli scroll mümkündür.

Paket və mənbə fingerprint-i [verification-2.4.8.json](verification-2.4.8.json) daxilindədir. Bu düzəliş tam yeni təhlükəsizlik auditi deyil; əvvəlki [2.4.7 auditi](AUDIT-2.4.7.md) tarixçədir.

## Quraşdırma

[ZIP paket](../dist/catcher-2.4.8-chrome.zip) və hazır çıxarılmış `dist/catcher-2.4.8-chrome/` qovluğu verilir. Chrome-un yüklədiyi genişlənmə fayllarını yeniləyib `chrome://extensions` səhifəsində Catcher üçün Reload seçin; yeni qovluqdan quraşdırmada Developer mode → Load unpacked seçilir. Popup-da `v2.4.8` görünməlidir. Sonra sayt səhifəsini yeniləyin, yeni sessiya başladın və ilkin trafiki toplamaq üçün səhifəni yenidən yükləyin.
