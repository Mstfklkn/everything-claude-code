# Güvenlik

Bu dosya, SDK'nın (`sdk/`) ve yönetim panelinin makinenizi nasıl koruduğunu, varsayılan olarak nelerin kapalı olduğunu ve hangi risklerin kaldığını anlatır. Yalnızca bu depodaki kodu kapsar; `agents/`, `skills/` ve `commands/` altındaki ajanlar, beceriler ve komutlar servis değil, istemdir (prompt).

## Sorun bildirme

Bir güvenlik açığı için lütfen herkese açık issue açmayın. Sorunu, yeniden üretme adımlarıyla birlikte bakımcıya özel olarak bildirin ve herhangi bir şey yayımlamadan önce düzeltme için zaman tanıyın.

## Tehdit modeli

Her şey kendi makinenizde çalışır ve yalnızca `127.0.0.1` üzerinde dinler. Başlıca riskler:

- tarayıcınızdaki başka bir web sayfasının yerel sunucuları çağırması (CSRF, DNS rebinding);
- başka bir yerel kullanıcının ya da sürecin anahtarları veya API'yi okuması;
- bir dosyadaki ya da isteminizdeki metinle yönlendirilen modelin amaçladığınızdan fazlasını yapması (prompt injection);
- gizli bilgilerin commit edilen dosyalara, günlüklere veya tarayıcıya sızması.

Sunucuların bir ağa açılması amaçlanmamıştır. Bir tünel veya ters vekil (reverse proxy) arkasına koymayın.

## Sizi ne korur

### Agent API (`npm run sdk:serve`)

- Bearer token (`AGENT_API_TOKEN`, en az 32 karakter), sabit zamanlı karşılaştırma ile doğrulanır.
- Yalnızca loopback `Host` başlıkları kabul edilir; bu, DNS rebinding'i engeller. CORS başlığı gönderilmez.
- İstek gövdesi (64 KB), görev (10.000 karakter) ve toplu istek (8 öğe ve maliyet tavanı) sınırlıdır.
- Kimliksiz istekler, kimlikli okumalar ve kimlikli yazmalar için ayrı hız sınırı kovaları vardır.
- İstemci yalnızca görevi seçer. Araçlar, izin modu ve bütçeler sunucudan gelir; istemcinin gönderdiği değerler yok sayılır.
- Her ajan salt okunur çalışır (`Read`, `Grep`, `Glob`); ayarlar, eklentiler ve MCP sunucuları kapalıdır. Alt ajanlar da aynı araçlarla sınırlandırılır.
- Bir path guard hook'u araçları depoyla sınırlar ve gizli dosyaları reddeder (`.env*`, `*.pem`, `id_rsa`, `.npmrc`, `.pgpass`, `.kube`, `.aws`, `.ssh`, `.git` ve benzerleri). Örnek dosyalar (`*.example`, `*.sample`) okunabilir kalır.
- Olay akışları JSON olarak kodlanır, araç girdileri istemcilere gönderilmez; CLI ve MCP araçlarında model çıktısındaki terminal kontrol karakterleri temizlenir.
- İstemci loopback olmayan URL'leri reddeder ve yönlendirmeleri izlemez; böylece token başka bir yere gönderilmez.

### Yönetim paneli (`npm run sdk:manage`, `./start-panel.sh`)

- Her rota için bir panel token'ı; durumu değiştiren veya iş çıktısını ve günlükleri okuyan her şey için ikinci bir **yönetici anahtarı**. Durum değişiklikleri ayrıca açık onay ister.
- Yazma istekleri `Origin` başlığını denetler. Sayfa dış betik yüklemez ve sıkı bir Content-Security-Policy ile sunulur; sayfayı `innerHTML` ile değil metin düğümleriyle oluşturur.
- Anahtarlar URL parçasında (fragment) taşınır; tarayıcı bunu sunucuya göndermez ve yüklemeden sonra adres çubuğundan silinir.
- Ayarlar `.env` dosyasına atomik olarak ve `0600` izniyle yazılır; değerler satır ekleyemez; önceki sürüm `.env.bak` olarak saklanır (oraya konmuş bir symlink izlenmez, değiştirilir). Gizli değerler asla döndürülmez veya günlüğe yazılmaz.
- Kurallar, bağlamlar, hook'lar ve MCP kataloğu aynı denetimlerle düzenlenir: atomik yazma, gizli bilgi taraması, yol geçişi (path traversal) engeli ve daha yeni değişikliklerin ezilmemesi için etag.
- Alt süreçler kabuk üzerinden değil, argüman listesiyle başlatılır. `npm update` yalnızca `package.json` içinde tanımlı paketleri kabul eder ve `--ignore-scripts` ile çalışır.
- Süreç ve iş çıktısı gösterilmeden önce satır satır maskelenir.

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

`./start-panel.sh --all` kabuk, kurulum ve yapılandırma düzenlemeyi birlikte açar. Ücretli yapay zekâ seçeneğini asla açmaz.

## Tarayıcı kabuğu

Kabuk, sizin kullanıcınızla, `sudo`, `su`, `login`, `osascript`, `launchctl` ve `open` komutlarını ve LaunchServices servisini engelleyen bir macOS sandbox profili içinde çalışır. Ayrıca `sudo` parolasız çalışıyorsa veya bir sudoers kuralı bazı komutlara parolasız izin veriyorsa başlamayı reddeder. Bu, root'a giden doğrudan yolu zorlaştırır; garanti değildir: kabuk yine de dosyalarınıza ve kullanıcı haklarınıza sahiptir ve `ANTHROPIC_API_KEY` ortamında kalır. Panel adresine bir parola gibi davranın ve işiniz bitince paneli durdurun.

## Çalıştırma önerileri

- Panel adresini gizli tutun. Üç anahtarın hepsini içerir; adrese sahip olan panele tam erişir.
- Paylaşımlı bir makinede `--no-open` ile başlatın. Tarayıcıyı açmak, adresi `ps` ile görülebilen bir komut satırına koyar.
- `.env` dosyasını commit etmeyin. Başlatma betiği, git yok sayana kadar dosyayı oluşturmayı reddeder.
- Hook ve MCP kataloğu değişikliklerini kendi Claude Code yapılandırmanıza kopyalamadan önce gözden geçirin.
- `sdk/src/hooks`, `sdk/src/manage` veya `sdk/src/server` altında bir şey değiştirdikten sonra `npm test` çalıştırın.

## Bilinen sınırlar

- Yolsuz bir `Grep` çağrısı depo kökünde arama yapar. `.env` gibi yok sayılan dosyalardan satır döndürüp döndüremeyeceği arama aracının yok sayma kurallarına bağlıdır ve path guard tarafından zorlanmaz.
- Gizli bilgi tarayıcısı ve MCP katalog denetimi incelemenin yerini tutmaz. Katalog bir sandbox değildir: girdiler kendi yapılandırmanıza kopyalanır ve orada kod çalıştırabilir.
- Sandbox profili ve kendi kendine test yalnızca macOS'ta denendi. Diğer sistemlerde kabuk kapalı kalır.
- `POST /api/deps/check` yalnızca panel token'ını ister. Salt okunur npm ağ çağrıları yapar.

## Belgeyi güncel tutma

Bu dosya `/everything-claude-code:plan` komutundan sonra, güvenlik ile ilgili değişikliklere göre güncellenir. Bir bayrak, rota veya koruma eklendiğinde ya da kaldırıldığında ilgili bölümü de değiştirin.
