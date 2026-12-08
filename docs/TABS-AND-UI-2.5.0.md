# Catcher 2.5.0 — bütün tablar və aydın rejim göstəricisi

7 dekabr 2026.

## Bütün tabların toplanması

Paneldən başlanan yeni sessiya bütün açıq HTTP/HTTPS tablarını və sessiya davam edərkən açılan yeni tabları bütün əlçatan pəncərələrdə izləyir. İlk istifadədə Chrome bütün HTTP/HTTPS saytları üçün icazə istəyir. Dərin rejim yeni istifadəçi üçün açıqdır; əvvəldən yadda saxlanmış seçim qorunur. Sayt başqa origin-ə keçəndə və ya ayrıca pəncərə açanda da toplama davam edir. Başlanğıc tabının, hətta bütün sayt tablarının bağlanması sessiyanı bitirmir; Dayandır basılanadək yeni tablar avtomatik əlavə olunur.

Hər tabın ayrıca debugger-i, native observer-i və bərpa açarı var. Tablar paralel müşahidə olunur; ilkin qoşulma və ağır snapshot-lar eyni anda maksimum dörd tab üzrə başladılır. Yeni tabın qoşulması IndexedDB yazısını gözləmədən başladılır. Yeni sənədin default JavaScript konteksti yarananda canlı Blob/shader/Storage izləyicisi yoxlanır və çatışmırsa quraşdırılır. Mövcud düzgün hook yenidən sıfırlanmır. Hər tam yüklənmiş səhifənin əlavə dərin snapshot-u alınır; əl ilə Snapshot bütün izlənən tablara tətbiq olunur.

Paneldə izlənən, qoşulan, bağlanmış və əlçatmaz tabların siyahısı göstərilir. Bir tabda debugger qoşulmasa digərlərinin sessiyası davam edir; səbəb gizlədilmir. Chrome fon prosesini yenidən yaradanda tabların debugger və müşahidə vəziyyəti ayrı-ayrılıqda bərpa edilir.

İnventardakı hər yeni qeyd `tab` nömrəsini daşıyır. Tab lifecycle və son vəziyyət `session.tabs` daxilindədir; `coverage.json` tablar üzrə qeyd, HTTP, artefakt və diaqnostika saylarını göstərir. HAR-da `_rawCapture.tab`, `artifacts.jsonl` və `site/manifest.jsonl`-də `tab` saxlanır. Eyni URL və request ID başqa tabın qeydi ilə birləşdirilmir; eyni faylın byte-ları məzmuna görə təkrarsız saxlanır. Köhnə sessiyalar və scope verilməyən köhnə API çağırışları öz tək tab davranışını saxlayır.

Brauzerin daxili/protected səhifələri və opaque sənədlər tam oxuna bilməz. Başlamazdan əvvəlki trafik və yeni tabda debugger qoşulanadək baş verən ən erkən hadisələr geri qaytarılmır. Tam ilkin HTTP tarixçəsi üçün toplama başlayandan sonra tabı yeniləmək lazımdır. Orijinal toplama limitləri qalır: sessiya üzrə 100 000 qeyd, 1 000 fərqli asset və 128 MiB fərqli məzmun. Həddə çatan hissələr itki kimi hesabatlandırılır. Serverin kodu, bütün JS closure-lar və açılmamış məlumatlar əldə edilmir.

## Problem və düzəliş

Chrome hər açılışda popup sənədini yenidən yaradır. Köhnə panel checkbox vəziyyətini nə yadda saxlayır, nə də işləyən sessiyadan bərpa edirdi. Dərin toplama davam etdiyi halda istifadəçi boş checkbox görə bilirdi.

Yeni panel iki klaviatura ilə idarə olunan `role="switch"` düyməsindən istifadə edir. Açıq/bağlı vəziyyət həm rənglə, həm də yazı ilə göstərilir. Başlamazdan əvvəl seçimlər `chrome.storage.local` daxilində saxlanır və növbəti açılışda bərpa olunur. İlk vəziyyət yüklənənədək yanlış ilkin seçim göstərilmir.

Aktiv sessiya varsa, yuxarıdakı rejim və switch-lər yalnız həmin sessiyanın `deepCapture` və `staticContent` sahələrindən götürülür. Növbəti sessiya üçün saxlanmış fərqli seçimlər bunu dəyişmir. Sessiya tamamlanana qədər switch-ləri dəyişmək olmur; panelin yenidən açılması, köhnə sessiyanın seçilməsi və başqa pəncərədən default seçimlərin dəyişdirilməsi işləyən rejimi dəyişmir. Sessiya bitdikdə seçimləri yenidən dəyişmək mümkündür və yanında “Növbəti sessiya üçün” izahı görünür.

Yuxarıdakı toplama bölməsi aktiv sessiyanı idarə edir. Aşağıdakı sessiya seçimi ixrac üçündür; onun öz rejimi, statik resurs seçimi, qeydlərin sayı, fayl sayı və həcmi ayrıca göstərilir. Statik switch-in izahı DevTools açıq olma şərtini bildirir; bu parametr DevTools-un hazırda açıq olduğunu təsdiqləmir.

## İnterfeys davranışı

- Toplama, sayt icazələri və sessiya/ixrac bölmələri ardıcıl qurulub. Mətn ölçüləri, boşluqlar, rənglər, fokus görünüşü və düymələr eyniləşdirilib.
- Aktiv rejim və sessiya göstəriciləri panel açıq olduqda iki saniyədən bir yoxlanır. Yüngül `state` sorğusu event tarixçəsini təkrar oxumur; origin axtarışı panel açılışında, Yenilə və capture əməliyyatlarında aparılır. Əvvəlki `state` çağırışları standart davranışını saxlayır.
- Əməliyyat davam edərkən təkrar kliklər bloklanır. Köhnə poll cavabı daha yeni əməliyyatın nəticəsini əvəz etmir. Bağlantı xətasında son məlumat olduğu yazılır və yanlış təsdiqlə əməliyyat başlatmağa imkan verilmir; bağlantı bərpa olunanda panel yenilənir.
- Sessiya siyahısı sayğac yenilənməsində yenidən qurulmur. Dəyişməyən xəbərdarlıq mətni də yenilənmir ki, seçilmiş mətn və baxış vəziyyəti pozulmasın.
- Xəbərdarlıqlar seçilmiş sessiyanın kartında açılıb-bağlanan izahla verilir. 392/420 piksel enində əsas panel Chrome-un 600 piksel hündürlüyünə sığır; 320 piksel enində üfüqi daşma yoxdur. Uzun izahlar açılanda şaquli scroll mümkündür.
- İxrac səhifəsi eyni görünüşdədir, seçilmiş sessiyanın həqiqi rejimini və fayl formatını göstərir. Hazırlanma, tamamlanma, ləğv və xəta vəziyyətləri aydındır.

IndexedDB sxemi və toplama limitləri dəyişmir. Bu buraxılış əvvəlki sessiyaları başqa rejimə çevirmir və köhnə itki sayğaclarını dəyişmir.

Saytın origin-ini miras alan `about:blank`, `srcdoc` və `blob` çərçivələrində canlı Storage çağırışları brauzerin təsdiqlədiyi security origin əsasında saxlanır. Opaque sandbox çərçivələri bu icazəni əldə etmir.

## Yoxlama və yeniləmə

`tests/browser/popup.test.ts` real MV3 Chromium sessiyasında switch-ləri klaviatura və kliklə dəyişir, popup-u bağlayıb yenidən açır, real Başlat düyməsini işlədir, fərqli default seçimlərə baxmayaraq aktiv rejimin saxlanmasını yoxlayır, köhnə sessiya seçir, xaricdən dayandırmanı və bağlantı xətasından bərpanı izləyir. İxrac səhifəsində də saxlanmış rejimi yoxlayır. Şəkillər `test-results/popup-ui/` və `test-results/capture-diagnostics/` daxilindədir.

`tests/browser/tabs.test.ts` real Chromium-da müxtəlif origin-lərdəki əvvəlcədən açıq tabları, yeni tab və pəncərəni, origin dəyişikliyini, bir debugger-in qoşulma xətasını, fon prosesinin dayandırılıb bərpasını və bütün sayt tabları bağlandıqdan sonra yeni tabın tutulmasını yoxlayır. Hər tab üçün HTTP body, canlı DOM və keçici Storage dəyişiklikləri yoxlanır. Unit sınaqları başqa tabın HAR sorğusunun səhv silinməməsini, artefakt mənbəyini və əvvəlki tək tab sərhədlərini yoxlayır.

Cari yoxlama nəticələri və paket fingerprint-i [verification-2.5.0.json](verification-2.5.0.json) daxilində saxlanır. [ZIP paket](../dist/catcher-2.5.0-chrome.zip) və `dist/catcher-2.5.0-chrome/` hazır qovluğu mövcuddur. Mövcud genişlənməni yeniləmək üçün faylları onun yükləndiyi qovluqda yeniləyib `chrome://extensions` səhifəsində Reload edin; popup-da `v2.5.0` görünməlidir.
