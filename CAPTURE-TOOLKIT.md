# Saytdan mümkün olan hər şeyi toplamaq — alət dəstə

> Bu sənəd 1.x versiyasına aiddir. 2.0 üçün [cari təlimata](README.md) baxın.

**Məqsəd:** verilmiş saytdan (AVIS/KARG daxil) əlçatan olan **bütün** məlumatı toplamaq.
Avtomatlaşdırma, hərəkət icrası, dəyişiklik etmək — **yoxdur**. Yalnız passiv toplama və arxivləşdirmə.

**Prinsip:** heç bir tək alət "hər şeyi" vermir, çünki məlumat brauzerin müxtəlif qatlarında oturur.
Aşağıdakı 5 qatı birlikdə işlətmək lazımdır — hər qat digərinin görmədiyini tutur.

| Qat | Nə tutulur | Brauzer görür? | Alət |
|---|---|---|---|
| 1 | HTTP trafik, body, header, cookie | qismən | DevTools HAR / proxy |
| 2 | DOM, UI vəziyyəti, storage | bəli | extension / SingleFile |
| 3 | Şəbəkə səviyyəsi (TLS, QUIC, redirect) | yox | net-export / Wireshark |
| 4 | Statik kod (JS/CSS/source map) | qismən | arxiv + statik analiz |
| 5 | Saytın digər üzləri (mobil API, köhnə versiya) | yox | ayrıca capture |

---

## Qat 1 — Brauzerin özündə olan (heç nə qurmaq lazım deyil)

Bunlar ən çox məlumat verən və ən çox göz ardı edilən addımlardır.

| Alət / funksiya | Nə verir | Necə |
|---|---|---|
| **DevTools → Network → Export HAR (with sensitive data)** | Bütün request/response header-ləri, body-lər, cookie-lər, status, timing, redirect zənciri, WebSocket frame-ləri — **bir faylda** | Network paneli → yükləmə oxuna klik → "Export HAR (with sensitive data)". `/` düyməsi ilə filter-i sıfırla ki, heç nə gizlənməsin |
| **DevTools → Application → Storage** | localStorage, sessionStorage, IndexedDB, Cache Storage, cookies, service worker-lər | Hər bölməni əl ilə açıb kopyala / export et (IndexedDB üçün aşağıdakı extension) |
| **DevTools → Sources → Save all sources** | Bütün JS faylları, source map-lər açılmış şəkildə | Sources → sağ klik → "Save all as..." |
| **DevTools → Elements → Copy outerHTML** | Cari DOM-un tam surəti (inline script daxil) | Elements → `<html>` → sağ klik → Copy → Copy outerHTML |
| **Səhifəni yadda saxla** | HTML + bütün resurslar qovluqda | `Ctrl+S` → "Webpage, Complete" |
| **chrome://net-export/** | Chrome-un **bütün** şəbəkə jurnalı: DNS, TCP, TLS, QUIC, HTTP/2, redirect, hansı extension nə sorğu göndərdi | Aç → "Start logging" → saytı gəz → "Stop logging" → JSON fayl. Çox böyük olur, amma ən dərin qat |
| **chrome://inspect / chrome://net-internals** | Canlı bağlantılar, socket-lər, HSTS, DNS cache | Oxumaq üçün |
| **MHTML snapshot** (DevTools Protocol) | Səhifənin tam tək-fayl snapshot-ı (resurslar daxil) | `Page.captureSnapshot` — Chrome-u `--remote-debugging-port` ilə açıb istifadə olunur |

> **Praktik məsləhət:** HAR faylını **bir neçə dəfə** çıxar — saytın ilk yüklənməsi, girişdən sonra, hər əsas bölmədən sonra. HAR hər dəfə yalnız o sessiyanın trafikini saxlayır.

---

## Qat 2 — Extension-lər (bizim alət burada)

| Alət | Nə verir | Ulduz | Lisenziya |
|---|---|---|---|
| **raw-capture 1.8.0** *(bizim)* | DOM ağacı, UI hadisələri, Fetch/XHR metadata + **həssas rejimdə tam body**, header, WebSocket, storage, cookie, statik asset byte-ları — hamısı bir JSON+ZIP-də | — | daxili |
| [SingleFile](https://github.com/gildas-lormeau/SingleFile) | Səhifənin **tam surəti** bir HTML faylında (DOM + CSS + şəkillər inline, resurs yolları saxlanılır) | 23k | AGPL-3.0 |
| [archiveweb.page](https://github.com/webrecorder/archiveweb.page) | **WARC** arxivi — brauzerin gördüyü bütün trafik + DOM, replay oluna bilən formatda | 1.6k | AGPL-3.0 |
| [Cookie-Editor](https://github.com/Moustachauve/cookie-editor) | Bütün cookie-ləri (HttpOnly daxil, DevTools-dan fərqli olaraq əlverişli) JSON kimi export | 1.8k | GPL-3.0 |
| [Storage Area Explorer](https://chrome.google.com/webstore/detail/storage-area-explorer/) | localStorage / sessionStorage / IndexedDB-ni ağac kimi açıb **export** etmək | — | pulsuz |
| [Wappalyzer](https://www.wappalyzer.com/) | Saytın texnologiya stack-i (framework, server, CDN, analytics) — hansı API-ləri gözləmək lazım olduğunu göstərir | — | kommersiya/pulsuz |
| [rrweb](https://github.com/rrweb-io/rrweb) | DOM dəyişikliklərini **hadisə-hadisə** yazır (klik, scroll, input, DOM mutation) — replay üçün | 20k | MIT |
| [Full Page Screen Capture](https://github.com/mrcoles/full-page-screen-capture-chrome-extension) | Bütün səhifənin şəkli (vizual sübut üçün) | 1.5k | MIT |

---

## Qat 3 — Proxy / MITM (brauzerin gizlətdiyi hər şey)

Extension-lər yalnız **öz origin-i** daxilində və yalnız **icazə verilmiş** host-larda işləyir. Proxy isə hər şeyi görür: HttpOnly cookie, 3xx redirect, gzip-in açılmış hali, HTTP/2 frame-ləri, digər tab-lar, service worker trafiki.

| Alət | Nə verir | Ulduz | Lisenziya |
|---|---|---|---|
| [**mitmproxy**](https://github.com/mitmproxy/mitmproxy) | TLS-i açan proxy: `mitmdump -w flows` ilə **hər şeyi** yazır (request, response, WS, TCP); `mitmweb` ilə GUI | 47k | MIT |
| [mitmproxy2swagger](https://github.com/alufers/mitmproxy2swagger) | mitmproxy yazısından avtomatik **OpenAPI** sxemi | 9.7k | MIT |
| [HTTP Toolkit](https://github.com/httptoolkit/httptoolkit) | Masaüstü GUI: brauzeri/telefonu bağlayıb trafiki görür, filter, export | 3.7k | açıq |
| [ZAP](https://github.com/zaproxy/zaproxy) | Crawler + proxy + "bütün trafiki saxla" + API kəşfi, peşəkar audit aləti | 16k | Apache-2.0 |
| [Wireshark](https://github.com/wireshark/wireshark) | Paket səviyyəsi. Chrome-u `--ssl-key-log-file=keys.log` ilə açsan, HTTPS də oxunur — proxy quraşdırmadan | 10k | GPL-2.0 |
| [Caido](https://caido.io/) | Müasir proxy GUI (Burp alternativi), pulsuz tier | — | kommersiya |
| Burp Suite Community | Proxy + sitemap + repeater, geniş istifadə olunan | — | pulsuz (qapalı kod) |

> **Vacib:** proxy istifadə edərkən brauzer sertifikatı quraşdırılır. Yalnız **icazən olan mühitdə** və ayrıca Chrome profilində et.

---

## Qat 4 — Statik analiz (toplanmış fayllardan məlumat çıxarma)

Saytın JS-i toplandıqdan sonra ondan endpoint, parametr, secret, source map çıxarmaq olur — canlı trafikdə heç vaxt görünməyən kod yolları da açılır.

| Alət | Nə verir | Ulduz | Lisenziya |
|---|---|---|---|
| **analyze-assets.cjs** *(bizim)* | Toplanmış JS/CSS/JSON/source map-də `/api/`, `/member/` literal-ları, asset statistikası | — | daxili |
| [jsluice](https://github.com/BishopFox/jsluice) | JS-dən **URL, path, secret, parametr** çıxarır (AST əsaslı, ən dəqiq) | 2k | MIT |
| [LinkFinder](https://github.com/GerbenJavado/LinkFinder) | JS fayllarında endpoint-ləri tapır | 4.5k | MIT |
| [SecretFinder](https://github.com/m4ll0k/SecretFinder) | JS-də API açarı, token, JWT, URL axtarır | 2.6k | GPL-3.0 |
| [sourcemapper](https://github.com/denandz/sourcemapper) | `.map` faylından **bütün orijinal source tree**-ni bərpa edir | 1.5k | BSD-3 |
| [unwebpack-sourcemap](https://github.com/rarecoil/unwebpack-sourcemap) | Webpack bundle-ı source map vasitəsilə açır | 543 | MIT |
| [harviewer](https://github.com/janodvarko/harviewer) | HAR faylını oxunaqlı şəkildə göstərir (böyük HAR-lar üçün) | 1k | — |
| [Insomnia](https://github.com/Kong/insomnia) | HAR-ı import edib hər sorğunu tək-tək təkrar baxmaq üçün | 40k | Apache-2.0 |

> Source map-lər ən dəyərli tapıntıdır: backend endpoint adları, daxili konfiqurasiya, feature flag-lər, kommentlər orada qalır.

---

## Qat 5 — Saytın digər üzləri

| Alət | Nə üçün | Ulduz |
|---|---|---|
| [apk-mitm](https://github.com/niklashigi/apk-mitm) + [jadx](https://github.com/skylot/jadx) | Saytın mobil tətbiqi varsa, onun API-si adətən daha çox sahə qaytarır. APK-nı MITM-ə hazırla, decompile et, endpoint-ləri çıxar | 5k + 52k |
| [HTTrack](https://github.com/xroche/httrack) | Saytın statik güzgüsü (login-siz hissə) — bütün HTML/CSS/JS/şəkillər | 4.9k |
| [ArchiveBox](https://github.com/ArchiveBox/ArchiveBox) | Verilmiş URL-ləri avtomatik arxivləşdirir (HTML, JS, PDF, media, screenshot, WARC) | 29k |
| [katana](https://github.com/projectdiscovery/katana) | Crawler: URL, form, JS endpoint kəşfi, headless rejim | 18k |
| [hakrawler](https://github.com/hakluke/hakrawler) | Sadə və sürətli endpoint/asset kəşfi | 5.2k |
| [Photon](https://github.com/s0md3v/Photon) | OSINT crawler: URL, email, fayl, secret toplayır | 13k |
| [browsertrix-crawler](https://github.com/webrecorder/browsertrix-crawler) | Docker-də Playwright + WARC: səhifələri özü gəzib tam arxiv yaradır | 1.2k |

> Bunlar "avtomatlaşdırma"dır — indiki mərhələdə lazım deyilsə, sadəcə ehtiyat variant kimi saxla.

---

## Bizim tövsiyə etdiyim kombinasiya (avtomatlaşdırma olmadan)

Saytda əl ilə gəzib **maksimum** məlumat toplamaq üçün minimal dəst:

1. **raw-capture 1.8.0** — həssas rejim açıq, hər ekranda manual snapshot. Baza.
2. **DevTools HAR (with sensitive data)** — hər əsas bölmədən sonra ayrıca fayl. Trafikin tam şəkli.
3. **archiveweb.page** və ya **SingleFile** — hər ekranın inanılmaz dəqiq surəti (DOM + resurs).
4. **Storage Area Explorer + Cookie-Editor** — storage və cookie-lərin tam exportu.
5. **chrome://net-export** — bütün sessiya üçün bir dəfə, ən dərin şəbəkə jurnalı.
6. **mitmproxy** (ayrı Chrome profili + sertifikat) — extension-lərin görə bilmədiyi host-lar, redirect-lər, stream-lər üçün.
7. **jsluice + sourcemapper** — toplanmış JS-dən endpoint və orijinal kod bərpası.

Bu 7 addım birlikdə praktiki olaraq "brauzerdən əlçatan olan hər şey"i verir.
Çatışmayan yalnız: server daxili məntiq, DB, başqa istifadəçilərin məlumatı, açılmamış UI vəziyyətləri — bunlar heç bir alətlə alınmır, yalnız saytı gəzməklə.

---

## Hüquqi və təhlükəsizlik qeydi

- Bu alətlər **yalnız icazən olan sistemlərdə** işlədilməlidir. MITM proxy TLS-i açır — bu, trafikin şifrəsini açmaqla bərabərdir.
- Toplanan material (xüsusən həssas rejimdə) token, cookie, şəxsi məlumat, sənəd saxlayır: şifrələnməmiş lokal fayllardır.
- Export-ları paylaşmazdan əvvəl təmizlə; `raw-capture` avtomatik redaksiya etmir.
- Proxy üçün **ayrı Chrome profili** istifadə et ki, iş profilinin cookie-ləri qarışmasın.
