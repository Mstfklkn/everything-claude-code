# Graphify Web

Graphify'ın ürettiği `graph.json` dosyasını **yerelde** gösteren, salt-okunur, bağımsız bir web sitesi. Ana projeden (`sdk/`) ayrıdır; kendi başına çalışır ve ileride panele eklenti olarak takılabilecek şekilde tasarlandı.

- Yalnızca `127.0.0.1` üzerinde dinler, dışarıya hiçbir istek atmaz.
- Hiçbir şey yazmaz; `graph.json` ve yanındaki `GRAPH_REPORT.md` dosyasını okur.
- Kurulacak paket yoktur (yalnızca Node.js).

## Hızlı başlangıç

Gereksinim: **Node.js 22.18 veya yenisi**.

```bash
cd git_repo/graphify-web

./start.sh                          # gömülü örnek: ../graphify/worked/httpx/graph.json
./start.sh yol/graph.json           # kendi grafiğiniz
./start.sh --port 9000 --no-open    # port seçmek, tarayıcıyı açmamak için
```

Sunucu başlayınca şuna benzer bir adres yazdırır ve tarayıcıda açar:

```
http://127.0.0.1:8790/#token=...
```

Adresteki `#token=...` kısmı o oturuma özeldir. Adresi bu haliyle açın; anahtarsız açılan sayfa uyarı gösterir. Varsayılan port `8790`'dır. Durdurmak için `Ctrl+C`.

## Kendi grafiğinizi üretmek

Graphify'ı kurduktan sonra proje klasöründe `/graphify .` komutu `graphify-out/` klasörüne üç dosya yazar: `graph.json`, `graph.html` ve `GRAPH_REPORT.md`. Bu site `graph.json` dosyasını (ve varsa yanındaki `GRAPH_REPORT.md` dosyasını) kullanır.

Yalnızca kod haritası çıkarırsanız (LLM sağlayıcısı ayarlamadan) hiçbir veri bilgisayarınızdan çıkmaz. Doküman, PDF, görsel ve video işlemek ise seçtiğiniz sağlayıcıya veri gönderir; bu Graphify'ın davranışıdır, bu sitenin değil.

## Arayüz

| Bölüm | Ne yapar |
|---|---|
| **Arama** | Etiket veya kimlik içinde arar; sonuca tıklayınca düğüm seçilir ve ortalanır. |
| **Grafik** | Sürükleyerek kaydırın, tekerlekle yakınlaştırın, düğüme tıklayarak seçin. |
| **Seçili düğüm** | Kaynak dosya, topluluk ve bağlantılar (yön, ilişki, güven etiketi). Bağlantıya tıklayınca o düğüme geçilir. |
| **Buradan yol bul** | Başlangıç düğümünü işaretler; sonra hedef düğüme tıklayınca en kısa yol vurgulanır. |
| **Topluluklar** | Bir topluluğa tıklayınca o topluluk gizlenir, tekrar tıklayınca döner. |
| **Yalnızca EXTRACTED kenarlar** | `INFERRED` (çıkarım) kenarlarını gizler; yalnızca kaynakta açıkça yazan bağlantılar kalır. |
| **GRAPH_REPORT.md göster** | Graphify'ın raporunu yan panelde açar. |

Kenar renkleri: `EXTRACTED` gri, `INFERRED` turuncu, yol vurgusu mavi.

Büyük grafiklerde tarayıcıyı yavaşlatmamak için en bağlantılı **2000 düğüm** çizilir; alttaki not "X / Y düğüm gösteriliyor" der. Arama ve yol bulma ise tüm grafik üzerinde çalışır, ancak çizilmeyen düğümler ekranda görünmez.

## Güvenlik

- Sunucu yalnızca loopback adresine bağlanır ve `Host` başlığını doğrular (DNS yeniden bağlama saldırılarına karşı).
- `/api/*` uçları her başlatmada üretilen rastgele bir **bearer token** ister. Token adresin `#` parçasında taşınır; tarayıcı bunu hiçbir sunucuya göndermez. Sayfa açılınca adres çubuğundan silinir ve yalnızca o sekmenin `sessionStorage` alanında tutulur.
- Yalnızca `GET` kabul edilir. Dosya yolları doğrulanır, arayüz klasörünün dışına çıkılamaz.
- İçerik güvenlik politikası (CSP) `default-src 'self'` ile sınırlıdır; dış CDN yoktur.
- Düğüm etiketleri analiz edilen koddan gelir ve güvenilmezdir; her zaman `textContent` ile veya tuvale çizilerek gösterilir, HTML olarak yorumlanmaz.
- Sınırlar: `graph.json` en fazla 100 MB, `GRAPH_REPORT.md` en fazla 2 MB.

## API

Hepsi `Authorization: Bearer <token>` ister ve JSON döner (`report` hariç, o düz metindir).

| Uç | Açıklama |
|---|---|
| `GET /api/summary` | Düğüm ve kenar sayısı, topluluk boyutları, güven etiketi sayıları |
| `GET /api/graph?limit=N` | En bağlantılı `N` düğüm ve aralarındaki kenarlar (varsayılan 2000, en çok 20000); `truncated` alanı kesildiğini söyler |
| `GET /api/search?q=...` | Etikete göre arama (en çok 20 sonuç) |
| `GET /api/node?id=...` | Düğüm ayrıntısı ve bağlantıları |
| `GET /api/path?from=...&to=...` | En kısa yol (yön gözetmez); yol yoksa `404` |
| `GET /api/report` | Grafikle aynı klasördeki `GRAPH_REPORT.md` |

Hatalar `{ "error": "..." }` biçimindedir: `401` yetkisiz, `403` yerel olmayan `Host`, `404` yok, `405` yöntem, `413` dosya çok büyük, `422` geçersiz `graph.json`, `503` dosya bulunamadı.

`graph.json` kenarları dosyada "yönsüz" yazılsa da yön bilgisini `_src`/`_tgt` alanları taşır; yükleyici bunu korur.

## Panele eklenti olarak takmak

> **Durum:** Henüz panele takılmadı. Aşağıdaki sözleşme bunun için hazırlandı; panel tarafında herhangi bir değişiklik yapılmadı.

[plugin.json](plugin.json) sözleşmeyi tanımlar:

- **Görünüm:** `ui/js/graph-web.js` dosyası `mount(root, { api })` işlevini dışa aktarır. `root` bir HTML öğesidir; işlev `{ destroy() }` döndüren bir söz verir.
- **Veri:** `api` nesnesi `summary`, `graph(limit)`, `search(q)`, `node(id)`, `path(from, to)`, `report()` yöntemlerine sahiptir. Ana panel kendi nesnesini aynı biçimle verebilir; hazır istemci `ui/js/api.js` içindeki `createApi(token, base)` işlevidir.
- **Stil:** `ui/css/app.css` yalnızca `.gw-root` altında kurallar tanımlar. `ui/css/page.css` ise yalnızca bağımsız sayfa içindir, panelde yüklenmemelidir.

## Geliştirme

```bash
npm test      # node:test ile 25 test
```

```
src/
  main.ts          başlatma, token üretimi, tarayıcıyı açma
  args.ts          komut satırı seçenekleri
  server.ts        HTTP sunucusu ve API uçları
  graph-store.ts   graph.json doğrulama, arama, en kısa yol, özet
  security.ts      Host, token ve yol doğrulama
ui/
  index.html       bağımsız sayfa
  css/             app.css (eklenti), page.css (yalnızca sayfa)
  js/              graph-web.js (görünüm), canvas-view.js, pan-zoom.js, layout.js,
                   details.js, sidebar.js, api.js, dom.js, main.js
tests/             birim ve sunucu testleri
plugin.json        eklenti sözleşmesi
start.sh           Node sürümünü denetleyip sunucuyu başlatır
```

### Bilinen eksikler

- Arayüz modülleri (tuval, görünüm) için otomatik test yoktur; tarayıcı (Playwright) testi de yazılmadı.
- `/api/node` çok bağlantılı bir düğümde tüm bağlantıları döndürür; arayüz yalnızca ilk 80'ini gösterir.
- Graphify'ı bu siteden çalıştırma yoktur; yalnızca var olan `graph.json` gösterilir.
