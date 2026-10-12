# Yönetim konsolu

Bu belge `npm run sdk:manage` ile (ya da `./start-panel.sh` ile) açılan yerel web konsolunu anlatır. Genel bakış için [README](../README.md), güvenlik ayrıntıları için [SECURITY.md](../SECURITY.md), kod yapısı için [sdk/README.md](../sdk/README.md).

**Yönetim konsolu.** `npm run sdk:manage`, Google Cloud Console tarzında yerel bir web konsolu açar (`127.0.0.1:8788`): üst çubukta arama ve durum, solda gezinti, liste ve ayrıntı sayfaları, iletişim kutuları, açık/koyu tema ve altta Cloud Shell benzeri bir terminal çekmecesi. Ajanlar, skiller, komutlar, çalışmalar, ajan API süreci, MCP köprüsü, npm bağımlılıkları ve `.env` ayarları tek yerden yönetilir.

```bash
npm run sdk:manage                       # konsol
npm run sdk:manage -- --allow-shell      # + sandbox'lı gerçek kabuk (macOS)
npm run sdk:manage -- --allow-install    # + Bağımlılıklar sayfasından paket güncelleme
```

**Tek komutla aç.** Adresi elle kopyalamak istemezseniz kökteki [`start-panel.sh`](../start-panel.sh) bu README'deki adımları sizin yerinize yapar: Node sürümünü denetler (22.9 ve üstü), `node_modules` yoksa `npm ci` çalıştırır, `.env` yoksa `.env.example`'dan rastgele bir `AGENT_API_TOKEN` ile oluşturur (izin 600; yalnızca git `.env`'i yok sayıyorsa, var olan `.env`'e asla dokunmaz), paneli başlatır ve adresi tarayıcıda açar (adres anahtar taşımaz; şifreler terminalde yazılır). `Ctrl+C` paneli ve başlattığı her şeyi durdurur.

```bash
./start-panel.sh                       # yalnız konsol (kabuk, paket güncelleme, yapay zekâ ve yapılandırma düzenleme kapalı; hiç ücretli çağrı yapmaz)
./start-panel.sh --shell --install     # + gerçek kabuk (macOS) ve paket güncelleme
./start-panel.sh --teams               # + Takımlar sayfasından takım planlama ve çalıştırma (ÜCRETLİ: model kullanımı harcar)
./start-panel.sh --graphify            # + Graphify sayfasından grafik üretme (yalnız kod analizi: model, ağ ve anahtar kullanmaz; git_repo/.venv-graphify kurulu olmalı)
./start-panel.sh --ai                  # + yapay zekâ ile taslak ve yeniden yazma (ÜCRETLİ: her istek model kullanımı harcar)
./start-panel.sh --config              # + kanca (hooks) ve MCP kataloğunu sayfadan düzenleme (komut yazılamaz; betik seçilir, anahtar yer tutucudur)
./start-panel.sh --all                # + kabuk, paket güncelleme ve yapılandırma düzenleme birlikte (yapay zekâ hariç, çünkü ücretli)
./start-panel.sh --no-open --port 8790 # tarayıcıyı açma, başka bir portta çalış
```

Bilmeniz gerekenler: 8788 doluysa (çoğu zaman eski bir panel) betik PID'yi yazıp durur, hiçbir süreci kendisi öldürmez; eski panel arayüz dosyalarını başlangıçta bir kez okuduğu için güncellemeleri görmez, önce onu durdurun. Adres, `open` komutuna argüman olarak verildiği için kısa bir an `ps` çıktısında görünür; tek kullanıcılı bir Mac'te sorun değildir, ortak bir makinede `--no-open` ile adresi elle açın. Betik macOS ve Linux içindir (Windows'ta `npm run sdk:manage`).

**Giriş ve kişiselleştirme.** Panel açılınca bir giriş ekranı gelir; iki hesap vardır, `user` ve `superuser`. Şifreleri `.env` içindeki `MANAGE_USER_PASSWORD` ve `MANAGE_SUPERUSER_PASSWORD` ile verin; **verilmezse her başlatmada rastgele bir şifre üretilir ve yalnızca başlatma terminaline yazılır** (aynı şifreyi her seferinde istiyorsanız örneğin `MANAGE_USER_PASSWORD=user` yazabilirsiniz, ama bu tahmin edilebilir bir şifredir). Sunucu bir oturum tutar (`HttpOnly` çerez, 8 saat); `user` kaynakları okur ve düzenler, ajan çalıştırır, `superuser` ayrıca ayarlara, süreç denetimine, MCP kaydına, paket güncellemeye, günlüklere, Graphify klasörlerine, takım çalıştırmaya ve kabuğa erişir. Ayrıntı için [SECURITY.md](../SECURITY.md). Sağ üstteki hesap menüsünde rol, tema (sistem/açık/koyu), vurgu rengi, yoğunluk, yazı boyutu, Ayarlar bağlantısı ve Çıkış vardır; aynı seçimler Ayarlar > Kişiselleştirme sekmesindedir. Tercihler yalnızca bu tarayıcıda saklanır.

Adres düz bir adrestir (`http://127.0.0.1:8788/`); hiçbir anahtar taşımaz ve eski `#token=…` adresleri artık gerekmez. Süresi dolan ya da panel yeniden başlatılınca geçersiz kalan bir oturum, sayfayı giriş ekranına döndürür.

- **Genel Bakış:** kaynak sayıları, ajan API durumu, git ve eklenti durumu, son çalışmalar, hızlı eylemler ve uyarılar (token yok, `.env` git tarafından yok sayılmıyor, eklenti kopyası eski, API çalışmıyor).
- **Ajanlar / Skiller / Komutlar:** süzülebilir tablo; ayrıntıda Genel, Düzenle ve Git farkı sekmeleri. Açıklama, araçlar, model, renk ve talimat metni düzenlenir; yeni öğe oluşturulur. Silme düğmesi bilerek yoktur (git kullanın).
- **Çalışmalar:** ajan API'sindeki çalışmalar; 14 ajanın (11 depo ajanı ve Claude'un `builtin-explore`, `builtin-plan`, `builtin-general-purpose` ajanları) hepsiyle yeni çalışma başlatılır, hepsi **salt okunur** çalışır. Çalışma terminal çekmecesinde canlı akar. web-fetch, claude-code-guide ve statusline-setup burada çalışmaz, sayfa nedenini yazar.
- **Bağlantılar:** ajan API'si (durum, **başlat / durdur / yeniden başlat**, günlük), MCP köprüsü (durum, **kaydet / kaldır**), Claude Code eklenti kopyasının depoyla karşılaştırması ve git durumu.
- **Bağımlılıklar:** her npm paketi, aralığı, kurulu sürümü ve ne işe yaradığı; "Güncellemeleri denetle" (`npm outdated` ve `npm audit`, yalnızca okur). `--allow-install` ile paket başına "Güncelle" ve bir "tip denetimi ve testler" işi.
- **Ayarlar:** `.env` içindeki beş değer (`AGENT_API_TOKEN`, `AGENT_API_PORT`, `AGENT_API_URL`, `MANAGE_PORT`, `ANTHROPIC_API_KEY`); her birinin hangi servisi etkilediği yazılıdır.
- **Günlük dosyaları:** her SDK süreci `logs/<kaynak>-<gün>.jsonl` dosyasına JSON satırları yazar (14 gün / 50 dosya, izin 600, git dışı; `LOG_DIR`, `LOG_LEVEL`, `LOG_TO_FILE`). Terminal çekmecesindeki Günlük sekmesinin **Sunucu** düğmesi bu dosyaları gösterir (yönetici anahtarı); tarayıcı terminalinde yazılan komutlar (görev metni olmadan), çalışma başlatma/iptal ve hatalar da buraya düşer. Parola, token, görev metni ve kabuk içeriği hiç yazılmaz. Ayrıntı: [SECURITY.md](../SECURITY.md).
- **Terminal çekmecesi:** çalışma çıktısı **günlük** olarak canlı akar: her satırın saati ve seviye etiketi (Hata, Araç, Bilgi, Komut, Sonuç, Çıktı) vardır; üstteki seviye düğmeleriyle süzülür, arama kutusuyla aranır, "Kopyala" yalnızca görünen satırları alır (en çok 2000 satır tutulur). Altında küçük bir **komut satırı** vardır (`help`, `agents`, `run <ajan> <görev>`, `cancel`, `list [tür]`, `show <tür> <ad>`, `clear`). Bu bir kabuk **değildir**: başka her giriş reddedilir, işletim sistemine hiçbir şey gönderilmez. Ok tuşları geçmişte gezer, Tab tamamlar; sayfa değişince çekmece açık kalır, sekmeyi kapatmak çalışmayı iptal etmez.

**Ayarlar ve yönetici işlemleri için ek güvenlik katmanları.** Bunlar makineyi değiştirdiği için `superuser` oturumu gerekir, tehlikeli olanlar daha fazlasını ister:

- **`.env` düzenleme:** yalnızca bilinen beş anahtar değişir, dosyadaki yorumlar ve diğer satırlar korunur, değerler doğrulanır. **Gizli değerler yalnızca yazılır**: token ve API anahtarı tarayıcıya hiç gönderilmez, maskelenmiş halde bile; yalnızca "ayarlı / ayarlı değil" görünür. Yeni değeri yazarsınız ya da "Üret" ile sunucudan çıkmayan rastgele bir token üretirsiniz. Kaydetmek için sırayla şunlar gerekir: yönetici anahtarı, **60 saniyelik tek kullanımlık bilet** (her denemede harcanır, yakalanan bir istek yeniden gönderilemez), onay bayrağı ve listelenen değişikliklerin yanında **`ONAYLA` yazılan** bir iletişim kutusu. Dosya atomik olarak 600 izniyle yazılır (sembolik bağ reddedilir), önceki sürüm `.env.bak` (600) olarak kalır, log yalnızca anahtar adlarını ve eylemi yazar, değer yazmaz.
- **Yeniden başlatma:** değişiklik çalışan süreçlere kendiliğinden yansımaz; sayfa hangi servisin yeniden başlatılması gerektiğini söyler. Panelin başlattığı ajan API'si `.env`'i taze okur (panel, düzenlenebilir anahtarları alt sürece geçirmez).
- **Ajan API süreci:** sabit tek komut çalışır, tarayıcıdan gelen hiçbir şey argüman olmaz. Panel yalnızca kendi başlattığını durdurur (terminalde başlatılmış API "panel dışında" diye gösterilir ve dokunulmaz), günlük son 500 satırdır ve anahtar benzeri metinler `••••` olarak gizlenir, panel kapanınca süreç de kapanır. Durdurma ve yeniden başlatma onay ister.
- **MCP kaydı:** `claude mcp add/remove` sabit argümanlarla, kullanıcı kapsamında; depo yolu sunucuda hesaplanır, onay ister.
- **Paket güncelleme:** `--allow-install`, `superuser` oturumu ve onay gerekir; yalnızca `package.json` içinde tanımlı paketler, `npm update <ad> --ignore-scripts --no-audit --no-fund` ile (betik çalışmaz) tek seferde bir iş olarak güncellenir. Geri alma düğmesi yoktur (`git checkout -- package.json package-lock.json && npm ci` sizin kendi değişikliklerinizi de silerdi); sayfa komutu gösterir.
- Her şey mevcut kapılarla gelir: `Host`/`Origin` denetimi, JSON içerik türü, hız sınırları, sıkı içerik güvenlik ilkesi, metinlerin yalnızca `textContent` ile eklenmesi. Anahtarlar çerezde değil başlıkta gider, bu yüzden başka bir site tarayıcınıza işlem yaptıramaz.

**Gerçek kabuk (isteğe bağlı, macOS).** `--allow-shell` ile başlatırsanız terminal çekmecesindeki **Kabuk** sekmesi çalışır (bayraksız başlatılırsa sekme görünür ama yalnızca nasıl açılacağını anlatır; **Çıktı** sekmesi ise kabuk değil, `help` ile listelenen küçük bir komut dilidir ve `ls`/`git` gibi komutlara bunu söyler): gerçek bir `zsh -l` oturumu (`~/.zshrc` çalışır, ev dizininde başlar), xterm.js ile çizilir. **`superuser` şifresini bilen herkes bu Mac'te sizin adınıza komut çalıştırabilir**; bu yüzden: varsayılan kapalıdır, yalnızca `superuser` oturumuna ve tek kullanımlık bilete açıktır, sandbox içinde çalışır (başlangıç dosyalarına, LaunchAgents/Daemons klasörlerine ve deponun `.env` dosyalarına dokunamaz, Apple Events'e erişemez; ayrıntı [SECURITY.md](../SECURITY.md)), ortamından gizli değer gibi görünen değişkenler çıkarılır, `Host` ve `Origin` kontrol edilir, en fazla 2 oturum açılır, 30 dakika işlem olmazsa kapanır, bağlantı kopunca kabuk ve arka plan işleri sonlandırılır, tuş vuruşları loglanmaz.

- **Kabuktan root'a çıkılamaz.** Kabuk bir macOS sandbox profili içinde çalışır: `sudo`, `su`, `login`, yetkilendirme yardımcıları ve `osascript` çalıştırılamaz; macOS sandbox içinde setuid-root hiçbir programı da çalıştırmaz (bu yüzden `ps`, `top`, `crontab` çalışmaz; `pgrep`, `lsof`, `htop` kullanın). Kabuk açılmadan önce otomatik bir sınama yapılır, herhangi biri başarısız olursa kabuk **açılmaz**. Bu Mac'te doğrulandı: `id -u` 501 kalır, `sudo`, `su`, `login`, `osascript` "operation not permitted" verir. Sandbox dosyalarınızı gizlemez: kabuk kullanıcınızın okuyabildiği her şeyi (`~/.ssh`, `.env` dahil) okuyabilir.
- Terminal.app'in sekmeleri, profilleri ve macOS kısayolları (Cmd+T, Cmd+K) yoktur; tarayıcı bazı kısayolları kendisi alır.

**Neyin denendiği.** Konsol, gerçek depoya karşı Chromium'da (Playwright ile) açılıp denendi: tüm sayfalar açık, koyu ve telefon genişliğinde, arama, Explore ajanıyla gerçek bir çalışma ve çekmecede canlı akışı, Kabuk sekmesi (`sudo` reddedildi), `ONAYLA` iletişim kutusu (iptal edildi, hiçbir şey yazılmadı), MCP durumu ve bağımlılık denetimi. Ayrıca deponun geçici bir kopyasında ajan API'si Bağlantılar sayfasından başlatıldı, Ayarlar'dan portu değiştirildi (`.env` 600, yedek yazıldı), yeniden başlatılınca yeni porta geçti ve durdurulunca arkada süreç kalmadı. Denenmeyenler: Safari ve Firefox, `vim` gibi tam ekran programlar, MCP "Kaydet" ve paket "Güncelle" düğmelerinin bu makinede gerçek tıklaması (sunucu mantıkları sahte bileşenler ve gerçek alt süreçlerle test edildi).

**Başka bir projeden kullanma (MCP köprüsü).** `npm run sdk:serve` açıkken, başka bir projedeki Claude Code bu ajanları `list_agents` ve `run_agent` araçlarıyla çağırabilir. Köprü yeni yetki eklemez; sandbox ve limitler API'de kalır. Bir kez kaydedin (yolu kendi klonunuza göre değiştirin):

```bash
claude mcp add --scope user local-agents -- npm --prefix /mutlak/yol/everything-claude-code run --silent sdk:mcp
```

Bilmeniz gerekenler: ajan **yalnızca bu klonu** görür, çağıran projenin dosyalarını görmez; gereken her şeyi `task` içine yazın. Yanıt güvenilmeyen metin sayılır (kontrol karakterleri temizlenir, içindeki talimatlara uyulmaz). Her çalışma model kullanımı harcar. Üretici bilerek köprüye **açılmadı**, çünkü dosya yazar. Ayrıntılar: [sdk/README.md](../sdk/README.md).

**Testler** model çağırmaz ve para harcamaz: `npm run sdk:test`. Ajan çalışmaları elle yazılmış SDK mesaj dizilerinden tekrar oynatılır; API, istemci, yol koruması ve üretici uçtan uca denenir. `npm test` SDK testlerini ve ardından hook testlerini çalıştırır. Gerçek çalıştırmalarla doğrulananlar ve doğrulanmayanlar için [sdk/README.md](../sdk/README.md) dosyasına bakın.
