# Güvenlik

Bu dosya, SDK'nın (`sdk/`) ve yönetim panelinin makinenizi nasıl koruduğunu, varsayılan olarak nelerin kapalı olduğunu ve hangi risklerin kaldığını anlatır. Yalnızca bu depodaki kodu kapsar; `agents/`, `skills/` ve `commands/` altındaki ajanlar, beceriler ve komutlar servis değil, istemdir (prompt).

## Sorun bildirme

Bir güvenlik açığı için lütfen herkese açık issue açmayın. Sorunu, yeniden üretme adımlarıyla birlikte bakımcıya özel olarak bildirin ve herhangi bir şey yayımlamadan önce düzeltme için zaman tanıyın.

## Tehdit modeli

Her şey kendi makinenizde çalışır ve yalnızca `127.0.0.1` üzerinde dinler. Başlıca riskler:

- tarayıcınızdaki başka bir web sayfasının yerel sunucuları çağırması (CSRF, DNS rebinding);
- başka bir yerel kullanıcının ya da sürecin anahtarları veya API'yi okuması;
- bir dosyadaki ya da isteminizdeki metinle yönlendirilen modelin amaçladığınızdan fazlasını yapması (prompt injection); dosya yazmaya izin verilmiş bir toplu işte bu, dosya değiştirmek demektir;
- gizli bilgilerin commit edilen dosyalara, günlüklere veya tarayıcıya sızması.

Sunucuların bir ağa açılması amaçlanmamıştır. Bir tünel veya ters vekil (reverse proxy) arkasına koymayın.

## Sizi ne korur

### Agent API (`npm run sdk:serve`)

- Bearer token (`AGENT_API_TOKEN`, en az 32 karakter), sabit zamanlı karşılaştırma ile doğrulanır.
- Yalnızca loopback `Host` başlıkları kabul edilir; bu, DNS rebinding'i engeller. CORS başlığı gönderilmez.
- İstek gövdesi (64 KB), görev (10.000 karakter) ve toplu istek (8 öğe, birbirine not bırakan toplu işte 5; ve maliyet tavanı, `merge` çalıştırması dahil) sınırlıdır.
- Kimliksiz istekler, kimlikli okumalar ve kimlikli yazmalar için ayrı hız sınırı kovaları vardır.
- İstemci yalnızca görevi seçer. Araçlar, izin modu ve bütçeler sunucudan gelir; istemcinin gönderdiği değerler yok sayılır.
- Her ajan varsayılan olarak salt okunur çalışır (`Read`, `Grep`, `Glob`); ayarlar ve eklentiler kapalıdır, MCP sunucusu olarak yalnızca not panosu ve (yazma açıksa) dosya araçları verilir (aşağıda *Paralel işler*). `Bash`, `Write` ve `Edit` her durumda kapalıdır. Alt ajanlar her zaman yalnızca `Read`, `Grep`, `Glob` ile sınırlandırılır; pano ve dosya araçlarına erişemez.
- Bir path guard hook'u araçları depoyla sınırlar ve gizli dosyaları reddeder (`.env*`, `*.pem`, `id_rsa`, `.npmrc`, `.pgpass`, `.kube`, `.aws`, `.ssh`, `.git` ve benzerleri). Örnek dosyalar (`*.example`, `*.sample`) okunabilir kalır.
- Olay akışları JSON olarak kodlanır, araç girdileri istemcilere gönderilmez; CLI ve MCP araçlarında model çıktısındaki terminal kontrol karakterleri temizlenir. Dış servisler (`connectors/*.json`) kod çalıştırmaz: bildirim yalnızca tek bir genel adres, bir anahtar adı ve bir istek şablonu tanımlar; çıkış `sdk/src/connectors/egress.ts` içindeki tek HTTPS isteğidir (sertifika denetimi, yönlendirme yok, süre ve boyut sınırı, bağlantı anında özel/yerel adreslerin reddi). Servisler kapalı başlar, süper kullanıcı onayıyla açılır, dakikada ve günde sınırlıdır; anahtar yalnızca ajan API sürecindedir, `*_API_KEY` ile biten değişkenler (`ANTHROPIC_API_KEY` hariç) ajanlara geçmez, sorgu metni ve anahtar günlüğe yazılmaz, yanıt güvenilmeyen metin sayılır ve ajanlara verilmez. `--allow-models-sync` yalnızca `api.anthropic.com` adresine tek bir salt okunur istek yapar ve yalnızca öneri üretir. MCP köprüsünün `graphify_*` araçları grafik dosyalarını API'yi atlayarak, yalnızca okuyarak açar: kimlik katalogla eşleştirilir (yola eklenmez), klasör dışına giden bağlar reddedilir, çıktı kısaltılır ve temizlenir; grafikteki ad ve yollar güvenilmeyen metindir.
- İstemci loopback olmayan URL'leri reddeder ve yönlendirmeleri izlemez; böylece token başka bir yere gönderilmez.

### Paralel işler: not panosu, birleştirme ve dosya yazma

Bir toplu iş (`POST /batches`) ortak bir `goal`, ajan başına ayrı görevler (`items`), `talk`, `merge` ve `write` alabilir. İstemci bunların yalnızca doğru türde değerlerini gönderebilir; araç, izin ve bütçe yine sunucudan gelir.

- **Not panosu (`talk`, en çok 5 ajan).** Pano toplu işe özeldir ve bellekte durur; başka bir toplu işin panosuna ulaşılamaz. Ajan yalnızca kendi adıyla yazar (aynı ajan iki kez varsa `ad#1`, `ad#2`). Bir not tek satıra indirilir (satır sonları ve kontrol karakterleri atılır; başka bir ajanın satırını taklit edemez), en çok 2000 karakterdir, bir ajan en çok 10 not yazar, bir okuma en yeni 20 notu döner, panoda 100 not tutulur. Notlar başka modellerin çıktısıdır: araç yanıtında ve MCP çıktısında JSON satırı olarak, güvenilmeyen metin diye verilir; panel onları metin düğümüyle gösterir.
- **Birleştirme (`merge`).** Seçilen ajan, hepsi bittikten sonra cevapların kesilmiş hallerini (görev sınırı 10.000 karakteri aşmaz) bilgi olarak alır. Bir çalıştırma daha harcar ve maliyet tavanına dahildir; hiçbir şey başarılı olmadıysa ya da toplu iş iptal edildiyse çalışmaz.
- **Dosya yazma (`write`, yalnızca `talk` ile).** Kapalıdır ve **iki ayrı koşul** ister: sunucuda `AGENT_ALLOW_WRITE=1` (başka bir değer başlatmayı durdurur) ve yazılabilir klasörleri sayan `AGENT_WRITE_DIRS`. İkincisi olmadan yazma açılmaz; liste, sunucu kodu, test, hook, script, skill, başka klonlar ya da gizli ad taşıyan bir klasör içeremez (açılışta doğrulanır). Ajanlar `Write`/`Edit` yerine dört araç alır (`file_claim`, `file_edit`, `file_write`, `file_release`):
  - **İzin listesi:** yol listedeki klasörlerden birinin altında olmalıdır. Depo dışına çıkan yollar, `..`, `~`, dosya bağları, gizli dosyalar ve klasörler, `.env*`/anahtarlar, yapılandırma (`package.json`, `tsconfig.json`, `*.config.*`, `CLAUDE*.md`, `Makefile`) ve kendiliğinden çalışan dosyalar (`.sh`, `.pth` vb.) her zaman yasaktır. Yol hem path guard'da hem çalışma alanında denetlenir; klasör bağları çözülür ve denetim, kilit ve yazma tek çözülmüş yolu kullanır.
  - **Kilit:** bir dosyayı aynı anda tek ajan tutar (APFS gibi büyük/küçük harf ve Unicode katlamasıyla), kilit 2 dakikada kendiliğinden düşer, bir ajan en çok 20 dosya tutar. Kilitli dosyayı isteyen ajan, tutanın adıyla reddedilir.
  - **Eski okumayla ezme yok:** `file_edit` tam olarak bir yerde geçen metni değiştirir; metin değişmişse işlem başarısız olur.
  - **Güvenli kaydetme:** dosya, tahmin edilemeyen adlı gizli bir geçici dosyaya (bağ izlenmeden, başka dosyanın üstüne yazılmadan) yazılır, sonra yerine taşınır; dosya kipi korunur.
  - **Sınırlar:** dosya en çok 200.000 karakter; bir toplu iş en çok 200 dosya, 300 değişiklik ve 20 milyon karakter yazar.
  - **İzlenebilirlik:** her değişiklik panoya düşer ve `GET /batches/<id>/changes` ile listelenir. Hiçbir şey commit edilmez.

### Yönetim paneli (`npm run sdk:manage`, `./start-panel.sh`)

- **Oturum:** panele kullanıcı adı ve şifreyle girilir. Sunucu bir oturum tutar; tarayıcıya yalnızca bir **çerez** (`panel_session`, `HttpOnly`, `SameSite=Strict`, 8 saat) verilir, sayfanın betikleri onu okuyamaz. Rol (`user` ya da `superuser`) sunucuda durur ve her istekte sunucu tarafından denetlenir. Oturum kimliği bellekte yalnızca özetiyle (SHA-256) tutulur, her girişte yenilenir, en çok 20 oturum yaşar. Adres artık hiçbir anahtar taşımaz ve `sessionStorage`'da hiçbir şey saklanmaz.
- **Yetki:** `user` kaynakları okur ve düzenler, ajan çalıştırır; durumu değiştiren yönetici işlemleri (ayarlar, süreç denetimi, MCP kaydı, paket güncelleme, günlükler, Graphify klasörleri ve üretimi, takım çalıştırma) ve kabuk **yalnızca `superuser` oturumuna** açıktır (403). Durum değişiklikleri ayrıca açık onay ister. Her başlatmada rastgele üretilen bir bearer token ve bir yönetici anahtarı sunucuda durur; hiçbir yerde yazılmaz, yalnızca testler ve doğrudan çağrılar içindir.
- Yazma istekleri `Origin` başlığını denetler; oturum çerezi ile gelen bir yazma **Origin başlığı olmadan reddedilir** (aynı makinedeki başka bir port bile başka bir origin'dir). Sayfa dış betik yüklemez ve sıkı bir Content-Security-Policy ile sunulur; sayfayı `innerHTML` ile değil metin düğümleriyle oluşturur.
- **Giriş:** iki sabit hesap vardır, `user` ve `superuser`. Şifre `MANAGE_USER_PASSWORD` / `MANAGE_SUPERUSER_PASSWORD` ile verilir; verilmezse **her başlatmada rastgele bir şifre üretilir** ve yalnızca başlatan terminale yazılır (önceden bilinen bir şifre yoktur: aynı makinedeki herhangi bir süreç `superuser/superuser` deneyemez). `POST /api/login` şifreyi sabit zamanlı karşılaştırır, dakikada 10 **başarısız** denemeyle sınırlıdır (doğru şifreler hakkı tüketmez), yanlış girişte hesap adının var olup olmadığını belli etmez ve eski oturumu öldürüp yenisini açar. `POST /api/logout` oturumu sunucuda sonlandırır.
- **Girişin sınırı:** şifreler yalnızca parola kadar güçlüdür: `.env` içinde `user` gibi kısa bir şifre belirlerseniz yerel bir süreç onu deneyebilir (deneme sınırı yalnızca hızını düşürür). Oturum çerezi HTTP üzerinde (loopback) `Secure` işaretsizdir; panel bir ağa ya da tünele açılmamalıdır.
- Anahtarlar URL parçasında (fragment) taşınır; tarayıcı bunu sunucuya göndermez ve yüklemeden sonra adres çubuğundan silinir.
- Ayarlar `.env` dosyasına atomik olarak ve `0600` izniyle yazılır; değerler satır ekleyemez; önceki sürüm `.env.bak` olarak saklanır (oraya konmuş bir symlink izlenmez, değiştirilir). Gizli değerler asla döndürülmez veya günlüğe yazılmaz.
- Kurallar, bağlamlar, hook'lar ve MCP kataloğu aynı denetimlerle düzenlenir: atomik yazma, gizli bilgi taraması, yol geçişi (path traversal) engeli ve daha yeni değişikliklerin ezilmemesi için etag.
- Alt süreçler kabuk üzerinden değil, argüman listesiyle başlatılır. `npm update` yalnızca `package.json` içinde tanımlı paketleri kabul eder ve `--ignore-scripts` ile çalışır.
- Süreç ve iş çıktısı gösterilmeden önce satır satır maskelenir.
- **Graphify görünümünün betikleri sabitlenmiştir.** `git_repo/graphify-web` içindeki betikler panelin kendi adresinde çalışır (oturum çerezi okunamaz ama aynı yetkiyle API çağrılabilir). Bu yüzden panel bu dosyaları yalnızca her birinin SHA-256 özeti `sdk/src/manage/graphify/web-pins.json` içindekiyle aynıysa sunar: değişmiş, yeni eklenmiş ya da eksik tek bir dosya varsa **hiçbiri sunulmaz** (eski ve yeni dosya karışımı daha kötüdür), olay `error` olarak loglanır ve Graphify sayfası nedenini yazar. Bağımsız sayfanın kendi betikleri (`main.js`, `api.js`) hiç sunulmaz. Dosyaları gözden geçirdikten sonra `npm run sdk:graphify-pin` yeni özetleri yazar; değişiklik git'te görünür.
- Graphify klasör seçicisi (`GET /api/graphify/browse`) yalnızca proje klasörlerini listeler; gizli (`.` ile başlayan) bir klasörü adıyla istemek de reddedilir ve yönetici anahtarı ister. Dosyalar, gizli klasörler (`.` ile başlayanlar), `node_modules` ve proje dışına çıkan bağlar listelenmez; her yol, izinli klasörlerle aynı denetimden (`resolveSource`) geçer, bir klasörde en çok 500 giriş gösterilir. Seçici yalnızca kolaylıktır: kaydedilen liste sunucuda yeniden doğrulanır.

### Günlükler

- Her SDK süreci (`api`, `panel`, `team`, `mcp`, `cli`) JSON satırlarını `logs/<kaynak>-<gün>.jsonl` dosyasına yazar. Klasör `0700`, dosyalar `0600` izniyle açılır, dosya adına konmuş sembolik bağ izlenmez (`O_NOFOLLOW`), `logs/` git tarafından yok sayılır. Bir kaynak için en çok 14 gün ve 50 dosya tutulur; eskileri yalnızca kendi ad kalıbıyla eşleşenler olmak üzere silinir.
- Yazmadan önce her girdi temizlenir: `token`, `password`, `secret`, `apiKey`, `authorization`, `cookie`, `ticket`, yönetici ve kabuk anahtarı alan adları gizlenir; her metinde 32+ karakterlik onaltılık diziler, `Bearer` değerleri, JWT'ler, URL içindeki `kullanıcı:parola@` ve gizli bilgi tarayıcısının tanıdığı tüm biçimler (`sk-`, `ghp_`, `AKIA…`, `xox…`, `glpat-`, `npm_`, özel anahtar blokları) `••••` olur. Kalıp listesi tek yerdedir (`sdk/src/lib/secret-patterns.ts`). Sabit alanlar (`timestamp`, `level`, `source`, `message`) bir bağlam tarafından ezilemez; aynı adlı bağlam anahtarı `ctx_<ad>` olarak yazılır. Var olan `logs/` klasörü ve dosyaları açılışta 0700/0600'e çekilir.
- **Hiç yazılmayanlar:** parolalar (hatalı girişte kullanıcı adı da yazılmaz), görev metinleri (`run` için yalnızca uzunluk), kabuğa yazılan tuşlar ve kabuk çıktısı. Tarayıcı terminalinden gelen olaylar (`POST /api/log`) yalnızca sabit bir listeden olabilir; yazılan komutun ilk iki kelimesi, diğer ayrıntı 200 karakterle sınırlıdır; dakikada 120 olay.
- Panelden okuma (`GET /api/logs`) yönetici anahtarı ister, yalnızca bilinen kaynak adlarını ve `logs/` içindeki ad kalıbına uyan düz dosyaları okur, dosyaları asla değiştirmez.
- Bir disk hatası uygulamayı durdurmaz; bir kez stderr'e uyarı yazılır. Günlükler kalıcıdır: paylaşmadan önce gözden geçirin.

### Koşu geçmişi

- API süreci koşuları ve olaylarını `.runs/` klasörüne yazar (`RUNS_DIR`): klasör `0700`, dosyalar `0600`, `O_NOFOLLOW`, atomik yazım, `.gitignore`'da. Dosya adı olarak yalnızca `[A-Za-z0-9_-]` kimlikleri kabul edilir (yol kaçışı yok).
- **Diskte ne var:** ajan adı, görev metni, sonuç, hata ve olay satırları. Bunlar yazılmadan önce gizli bilgi kalıplarından geçirilir (günlükteki liste), 1 MB'tan uzun metin kesilir. Tanınmayan biçimdeki bir sır yine de yazılabilir; bu bilgiyi hassas sayın. En çok 200 koşu ve `RUNS_KEEP_DAYS` (14) gün tutulur, eskileri ve fazlası silinir. `RUNS_TO_FILE=0` geçmişi yalnızca bellekte tutar; `.runs/` silinebilir.
- Başlangıçta yarım kalan koşular "başarısız" olarak işaretlenir ve yazılır; hiçbiri sessizce "çalışıyor" görünmez. Bozuk dosyalar atlanır; disk yazılamıyorsa bir kez uyarı verilir ve koşular bellekte sürer.
- Takım komutları ajanlarını API üzerinde çalıştırır: eşzamanlılık ve kuyruk sınırları tek yerde (`AGENT_MAX_CONCURRENT`), ve `sdk:team` API token'ını yalnızca yerel bir adrese gönderir.

### Gizli bilgi taraması

Yeni metin, gizli bilgiye benzeyen bir şey içeriyorsa reddedilir: `sk-` anahtarları; GitHub, GitLab, Slack, Stripe, Google ve AWS anahtarları; npm token'ları; özel anahtar blokları; rastgele görünen `key=`, `token=`, `secret=`, `password=` değerleri. Tarama bir emniyet ağıdır, garanti değildir. Gerçek gizli bilgileri kendi yapılandırmanızda tutun, commit edilen dosyalarda `YOUR_API_KEY_HERE` gibi yer tutucular kullanın.

## Varsayılan olarak kapalı olanlar

Bunlar panel başlatılırken bir bayrak gerektirir. Her biri sayfanın yapabildiklerini genişletir; yalnızca ihtiyacınız olanı açın.

| Bayrak | İzin verdiği şey | Ana risk |
|--------|------------------|----------|
| `--allow-shell` | Tarayıcıda gerçek bir kabuk (yalnızca macOS) | Panel adresine sahip herkes komutları sizin yetkinizle çalıştırabilir |
| `--allow-install` | Tanımlı paketler için `npm update` ve doğrulama çalıştırması | Makinenizde paket yöneticisi kodu çalışır |
| `--allow-ai` | Model tarafından yazılan taslaklar ve yeniden yazımlar | Para harcar; model dosya içeriğiyle yönlendirilebilir |
| `--allow-config-edit` | `hooks/hooks.json` ve `mcp-configs/mcp-servers.json` düzenleme | Bu dosyalar makinenizde çalışacak komutları tanımlar |

`./start-panel.sh` seçeneksiz çalıştırıldığında yalnızca ücretsiz ve kabuksuz bayrakları açar: `--allow-install`, `--allow-graphify`, `--allow-models-sync` (yalnız superuser oturumu kullanır; `--safe` bunları da kapatır). `--allow-config-edit` hiçbir zaman varsayılan değildir. `./start-panel.sh --all` kabuk, kurulum ve yapılandırma düzenlemeyi birlikte açar. Ücretli yapay zekâ seçeneğini asla açmaz.

Agent API tarafında da bir ayar varsayılan olarak kapalıdır: **ajanların dosya yazması** (`AGENT_ALLOW_WRITE=1` ve `AGENT_WRITE_DIRS`, bkz. *Paralel işler*). Yalnızca gerçekten ihtiyacınız olan klasörleri listeleyin.

## Tarayıcı kabuğu

Kabuk yalnızca **`superuser` oturumuna** açıktır (bilet rotası başka her oturuma 403 verir). Sizin kullanıcınızla, bir macOS sandbox profili içinde çalışır; profil `(allow default)` ile başlar ve şunları **engeller**:

- `sudo`, `su`, `login`, `osascript`, `launchctl`, `open` ve yetki yükselten diğer programların çalıştırılması; LaunchServices ve **Apple Events** servislerine erişim (sandbox dışında program başlatmanın ve başka uygulamaları sürmenin yolları).
- Bir sonraki girişte ya da kabuk açılışında kod çalıştıracak yerlere **yazma**: `~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.zlogin`, `~/.zlogout`, `~/.bashrc`, `~/.bash_profile`, `~/.bash_login`, `~/.profile`, `~/.ssh/authorized_keys`, `~/Library/LaunchAgents`, `/Library/LaunchAgents`, `/Library/LaunchDaemons` (sembolik bağsa hedefi de). Bu dosyalar **okunabilir**; ev klasörünün geri kalanına (örneğin `.zsh_history`) yazılabilir.
- Deponun `.env` ve `.env.bak` dosyalarını **okuma ve yazma**: ayarlar sayfasındaki "gizli değerler yalnızca yazılır" kuralını kabuk da çiğnemez. `.env.example` okunabilir.

Kabuğun ortamından `ANTHROPIC_*` ile adında `KEY`, `TOKEN`, `SECRET`, `PASSWORD` ya da `CREDENTIAL` geçen değişkenler, `AGENT_API_*`, `MANAGE_*` ve `npm_*` çıkarılır (giriş kabuğu sonra kendi başlangıç dosyalarınızı okur; orada tanımladığınız değişkenler yine görünür). Kabuk, açılmadan önce bir **kendi kendine testten** geçer: sandbox sudo'yu, bir başlangıç dosyasına yazmayı ve `.env` okumayı gerçekten reddetmiyorsa, `sudo` parolasız çalışıyorsa ya da bir sudoers kuralı bazı komutlara parolasız izin veriyorsa kabuk açılmaz.

Bu, root'a ve kalıcılığa giden doğrudan yolları zorlaştırır; **garanti değildir**: kabuk yine de ev klasörünüzdeki dosyaları okuyabilir, başka dosyalara yazabilir, ağa çıkabilir ve kullanıcı haklarınıza sahiptir. Başlangıç dosyalarını koruması bazı kurulum betiklerini (örneğin `.zshrc`'ye satır ekleyen kurucular) kabukta başarısız kılar; onları normal Terminal'den çalıştırın. Sınama notu: `/usr/bin/osascript`'in kopyasını başka bir yere koyup çalıştırmak bu macOS sürümünde işe yaramıyor (kopya sistem tarafından hemen öldürülüyor), Apple Events engeli ek savunmadır. `superuser` şifresine bir parola gibi davranın ve işiniz bitince paneli durdurun.

## Çalıştırma önerileri

- Başlatma çıktısındaki şifreleri paylaşmayın; kalıcı şifre istiyorsanız `.env` içinde güçlü bir `MANAGE_SUPERUSER_PASSWORD` verin. `superuser` oturumu kabuğu açabilir (`--allow-shell`).
- Panel adresi artık bir sır değildir (anahtar taşımaz); sır, giriş şifreleridir. Paylaşılan bir makinede yine de `--no-open` ile başlatıp şifreleri yalnızca kendi terminalinizde tutun.
- Paylaşımlı bir makinede `--no-open` ile başlatın. Tarayıcıyı açmak, adresi `ps` ile görülebilen bir komut satırına koyar.
- `.env` dosyasını commit etmeyin. Başlatma betiği, git yok sayana kadar dosyayı oluşturmayı reddeder.
- Hook ve MCP kataloğu değişikliklerini kendi Claude Code yapılandırmanıza kopyalamadan önce gözden geçirin.
- `sdk/src/hooks`, `sdk/src/manage` veya `sdk/src/server` altında bir şey değiştirdikten sonra `npm test` çalıştırın.

## Bilinen sınırlar

- **Dosya yazma çalışma kopyanızda olur**, ayrı bir worktree'de ya da kopyada değil. İzin verdiğiniz klasörlerdeki kaynak dosyalar değiştirilebilir; commit etmeden önce `git diff` ile gözden geçirin. Sunucu kodunu etkileyen bir değişiklik yeniden başlatmada devreye girer.
- Yazan bir toplu işi, API token'ına sahip herkes (MCP köprüsüyle bağlanan bir Claude Code oturumu dahil) başlatabilir; ayrı bir onay adımı yoktur. Köprüyü kullanan oturum prompt injection'a açıksa `AGENT_ALLOW_WRITE`'ı kapalı tutun.
- Kilitler, çalışma bitince hemen değil en çok 2 dakikada düşer. Boş slot yoksa kuyruktaki ajanlar diğerlerinden sonra başlar ve panodaki konuşmayı kaçırır; `merge` çalıştırması için de bitişte boş bir slot gerekir (yoksa özet `failed` olur).
- Yazma ve pano, yalnızca kod okunarak ve sahte model akışlarıyla yapılan testlerle sınandı; gerçek bir modelle uçtan uca denenmedi. Güvenlik incelemesi bir ajan tarafından yapıldı, bağımsız bir denetim yerine geçmez.
- Yolsuz bir `Grep` çağrısı depo kökünde arama yapar. `.env` gibi yok sayılan dosyalardan satır döndürüp döndüremeyeceği arama aracının yok sayma kurallarına bağlıdır ve path guard tarafından zorlanmaz.
- Gizli bilgi tarayıcısı ve MCP katalog denetimi incelemenin yerini tutmaz. Katalog bir sandbox değildir: girdiler kendi yapılandırmanıza kopyalanır ve orada kod çalıştırabilir.
- Sandbox profili ve kendi kendine test yalnızca macOS'ta denendi. Diğer sistemlerde kabuk kapalı kalır.
- Kabuk profili bir **izin listesi değil, engel listesidir** (`allow default`): yalnızca sayılan yollar engellenir. Sayılmayan başka kalıcılık yolları (örneğin diğer uygulamaların yapılandırma dosyaları, `~/.config`, git hook'ları, bir depodaki `package.json` betikleri) açıktır. Tam bir izin listesi, kabuğu gerçek bir Terminal olmaktan çıkarırdı; yapılmadı.
- Çerez, aynı makinedeki başka bir kullanıcının tarayıcı profiline erişimine karşı koruma sağlamaz; oturumu kapatmak (Çıkış) sunucuda oturumu da siler.
- Sabitleme, kötü niyetli bir değişikliği *fark ettirir ve sunmaz*; gözden geçirmeden `sdk:graphify-pin` çalıştıran biri onu kabul etmiş olur. Betikleri ayrı bir origin'de ya da sandbox'lı bir iframe'de çalıştırmak (parent'ta bir postMessage köprüsüyle) bu riski ortadan kaldırırdı; gerçek bir tarayıcıda doğrulanamadığı için yapılmadı.
- Günlük temizleme kalıp tabanlıdır, bir garanti değildir: tanınmayan biçimdeki bir sır (ör. kısa bir parola) bir hata iletisinin içinde yazılabilir. `LOG_TO_FILE=0` dosyaları kapatır.
- `POST /api/deps/check` yalnızca panel token'ını ister. Salt okunur npm ağ çağrıları yapar.

## Belgeyi güncel tutma

Bu dosya `/everything-claude-code:plan` komutundan sonra, güvenlik ile ilgili değişikliklere göre güncellenir. Bir bayrak, rota veya koruma eklendiğinde ya da kaldırıldığında ilgili bölümü de değiştirin.
