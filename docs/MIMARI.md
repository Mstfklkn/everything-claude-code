# Mimari ve Güçlü Yönler

Bu belge projenin mimarisini, bileşenlerin birbirine nasıl bağlandığını ve projenin güçlü yönlerini anlatır. Güvenlik ayrıntıları için [SECURITY.md](../SECURITY.md), oturum akışı için [WORKFLOW.tr.md](../WORKFLOW.tr.md) dosyasına bakın.

## 1. Proje nedir?

**Everything Claude Code**, Claude Code için hazır bir araç seti ve bunun etrafında çalışan bir SDK katmanıdır. İki ana parçadan oluşur:

1. **İçerik katmanı** (komutlar, ajanlar, beceriler, kurallar, bağlamlar, hook'lar): Claude Code'a doğrudan yüklenen istem (prompt) ve yapılandırma dosyaları. Servis değildir.
2. **SDK katmanı** (`sdk/`): Claude Agent SDK ile yazılmış TypeScript kodu. Ajanları çalıştıran bir API sunucusu, bir istemci, bir MCP sunucusu, bir üretici (generator) ve bir yönetim paneli içerir.

## 2. Dizin yapısı

```
everything-claude-code/
├── agents/        11 alt ajan (planner, architect, tdd-guide, code-reviewer, project-manager, review-board, ...)
├── commands/      18 slash komutu (/plan, /tdd, /verify, /code-review, ...)
├── skills/        11 beceri (backend, frontend, güvenlik, TDD, sürekli öğrenme, ...)
├── rules/         8 her zaman geçerli kural (kodlama stili, git, test, güvenlik, ...)
├── contexts/      3 çalışma bağlamı (dev, research, review)
├── hooks/         hooks.json + hafıza kalıcılığı + stratejik compact
├── teams/         Takım tanımları (JSON): lider ve üyeler; koşular .team-runs/ içine yazılır
├── logs/          SDK süreçlerinin JSON satır günlükleri (git dışı, çalışırken oluşur)
├── git_repo/      Graphify: graphify-web sitesi, üretilmiş grafikler, izinli klasör listesi
├── mcp-configs/   MCP sunucu kataloğu
├── scripts/       Hook betikleri (Node.js) ve paket yöneticisi yardımcıları
├── sdk/           TypeScript SDK katmanı (aşağıya bakın)
├── tests/         Hook ve betik testleri
└── docs/          Çalıştırma ve katkı rehberleri
```

## 3. İçerik katmanı

| Bileşen | Rolü | Örnek |
|---------|------|-------|
| `commands/` | Kullanıcının yazdığı kısa komutlar; iş akışını başlatır | `/plan`, `/tdd`, `/verify` |
| `agents/` | Dar uzmanlık alanı olan, kısıtlı araçlı alt ajanlar | `planner` (yalnızca Read/Grep/Glob) |
| `skills/` | Gerektiğinde yüklenen bilgi paketleri | `security-review`, `tdd-workflow` |
| `rules/` | Her oturumda yüklenen değişmez ilkeler | değişmezlik, %80 test kapsamı |
| `contexts/` | Çalışma moduna göre bağlam | `dev`, `research`, `review` |
| `hooks/` + `scripts/hooks/` | Olaylara tepki veren otomasyon | oturum başı/sonu, doc-blocker, compact önerisi |

Akış kabaca şöyledir: komut bir ajanı çağırır, ajan gerekirse bir beceriyi kullanır, kurallar her adımda geçerlidir, hook'lar olaylarda (oturum başlangıcı, düzenleme sonrası, durma) devreye girer.

## 4. SDK katmanı (`sdk/src/`)

```
sdk/src/
├── lib/         Ortak ajan çalıştırma döngüsü (run-agent), mesaj yardımcıları ve log sistemi (logger, log-file, log-redact, secret-patterns)
├── registry/    Yerleşik ve diskten okunan ajan kayıtları
├── repositories/ Çalıştırma kayıtlarının saklanması (repository deseni): bellekte ve diskte (.runs/, yeniden başlatmada okunur)
├── services/    Çalıştırma ve toplu iş servisleri (kuyruk, eşzamanlılık, iptal)
├── subagents/   Ajan Markdown dosyalarını okuma ve alt ajan tanımları
├── teams/       Takım koşucusu: lider planlar, üyeler görev yürütür (salt okunur); ajanlar API üzerinde çalışır (remote-runs.ts)
├── config/      Varsayılanlar ve proje ayarları
├── hooks/       Path guard (araçları depo içine hapseder, gizli dosyaları reddeder)
├── server/      Agent API (Bearer token, hız sınırı, SSE akışı)
├── client/      API istemcisi ve CLI
├── mcp/         MCP sunucusu (ajanları, modelleri, Graphify grafiklerini ve dış servisleri araç olarak sunar)
├── connectors/  Dış servis bağlayıcıları (Perplexity gibi): bildirim dosyası şeması, tek yönlü HTTPS çıkış katmanı, servis ve model listesi eşitleme
├── generator/   Ajan/komut/beceri üretici: şema, lint, diff, güvenli yazma
└── manage/      Yönetim paneli: auth/ (giriş), admin/ (yönetici rotaları), settings/, deps/, terminal/, graphify/, teams/, logs/ (günlük yazma ve okuma), ui/ (düz JS arayüzü)
```

### 4.1 Giriş noktaları

| Komut | Ne yapar |
|-------|----------|
| `npm run sdk:serve` | Agent API sunucusunu başlatır (yalnızca `127.0.0.1`) |
| `npm run sdk:client` | API'ye bağlanan komut satırı istemcisi |
| `npm run sdk:mcp` | Ajanları MCP aracı olarak sunar |
| `npm run sdk:agent` | Yeni ajan/komut/beceri üreticisi |
| `npm run sdk:manage` | Yönetim paneli (`./start-panel.sh` ile de açılır) |
| `npm test` | SDK testleri + hook/betik testleri |

### 4.2 İstek akışı (Agent API)

```
İstemci ──(Bearer token, yalnızca görev metni)──▶ server/
                                                    │ doğrulama, hız sınırı, maliyet tavanı
                                                    ▼
                                              registry/ (ajan seçimi)
                                                    ▼
                                         lib/run-agent (Agent SDK)
                                           │ salt okunur araçlar
                                           │ path guard hook'u
                                           ▼
                                  SSE olay akışı ──▶ istemci
```

İstemci yalnızca görevi seçer. Araçlar, izin modu ve bütçeler sunucudan gelir.

### 4.3 Yönetim paneli

Panel, projenin tüm yapılandırmasını tek yerden yönetir: limitler, üretici varsayılanları, kurallar, bağlamlar, hook'lar, MCP kataloğu ve ortam değişkenleri. Tehlikeli yetenekler (kabuk, kurulum, yapay zekâ, takımlar, yapılandırma düzenleme) `npm run sdk:manage` için varsayılan olarak kapalıdır ve ayrı bayraklarla açılır. `./start-panel.sh` bunlardan yalnızca ücretsiz ve kabuksuz olanları (kurulum, Graphify, model eşitleme) kendiliğinden açar; bunları da yalnız superuser oturumu kullanır ve `--safe` kapatır. Komut çalıştıran dosyaları değiştirdiği için yapılandırma düzenleme hiçbir zaman varsayılan değildir (`--config`, `--all`). Ayrıntı için [SECURITY.md](../SECURITY.md).

**Takımlar** (`#/takimlar`): `teams/*.json` takımlarını ve `.team-runs/` koşularını gösterir (`sdk/src/manage/teams/`). Planlama ve çalıştırma `--allow-teams` ister; panel ajan başlatmaz, `sdk/src/teams/main.ts` komutunu alt süreç olarak (argüman dizisiyle, kabuksuz, aynı anda tek) çalıştırır, çıktıyı gizli bilgi temizlenmiş gösterir. Çalıştırmadan önce en kötü durum maliyeti gösterilir ve `ONAYLA` yazılması gerekir. **Ayarlar → Güvenlik** SECURITY.md'yi salt okunur gösterir.

**Graphify** (`#/graphify`): `git_repo/graphify-out-*` ve Graphify'ın örnek grafiklerini (`graph.json`) gösterir (`sdk/src/manage/graphify/`). Görünüm ayrı `git_repo/graphify-web` sitesinin betikleridir; panel bunları kopyalamadan `/graphify-web/` altında sunar (yalnız betikler ve `app.css`; bağımsız sayfa ve `main.js` hariç) ve klasör yoksa sayfa bunu söyler. Okuma panel anahtarıyla yapılır. Grafik üretme `--allow-graphify`, yönetici anahtarı ve onay ister: panel `graphify update <klasör>` komutunu alt süreç olarak (sabit argüman, kabuk yok) çalıştırır; kaynak klasör depo içinde ve **izinli klasörler listesinde** olmalı (liste sayfadaki "Erişilebilir klasörler" kartından yönetici anahtarı ve onayla değiştirilir, `git_repo/graphify-folders.json` dosyasında saklanır; kaydedilene kadar `sdk`, `agents`, `skills`, `commands`, `scripts`, `hooks`, `rules`, `teams`; deponun tamamı izinli olamaz; `.git`, `node_modules` ve dışarı çıkan bağlantılar reddedilir), çıktı `GRAPHIFY_OUT` ile `git_repo/graphify-out-<ad>` klasörüne yazılır, komuta yalnızca `PATH`/`HOME`/`LANG`/`LC_ALL`/`TMPDIR` geçer (API anahtarı ve panel anahtarı geçmez), aynı anda tek komut çalışır ve çıktısı yönetici anahtarıyla okunur. `GRAPHIFY_BIN` ikilinin yolunu değiştirir.

**Ajan Grafı** (`#/graf`): Yönetim sistemindeki tüm ajanları etkileşimli bir diyagram olarak gösterir: `agents/` dosyaları, orkestratörlerin `delegates` alanıyla çağırdığı alt ajanlar ve Claude Code'un yerleşik alt ajanları (`builtin-explore`, `builtin-general-purpose`, `builtin-plan`; sandbox'ta çalışamayanlar soluk gösterilir). İsteğe bağlı anahtarlarla komutlar (ajanı adıyla anan) ve ajanlara verilmiş skill'ler de çizilir. Veriyi `GET /api/graph/agents` (`sdk/src/manage/graph.ts`) üretir; yerleşim (`ui/js/graph-layout.js`) ve çizim (`ui/js/views/graph.js`) tarayıcıda, harici kütüphane olmadan SVG ile yapılır.

**Düzenle** anahtarı açıkken ayrıntı panelinden alt ajan eklenip çıkarılır, skill atanır ve yeni ajan oluşturulur (`ui/js/graph-edit.js`). Yazmalar yeni bir rota açmaz; mevcut `PUT/POST /api/items` rotalarını kullanır, yani etag, lint, gizli bilgi taraması ve riskli yetki onayı aynen geçerlidir. Her değişiklik listeyi sayfadaki graftan değil, yazmadan hemen önce okunan güncel dosyadan kurar ve yalnızca tek adı ekleyip çıkarır.

Kurallar:
- **Tek seviye:** Bir ajan ya orkestratördür ya alt ajan. Bir orkestratör tarafından çağrılan ajan kendi alt ajanını ekleyemez (kayıt sırasında da reddedilir); graf bunu nedeniyle birlikte söyler. Bir orkestratör en çok 6 alt ajan çağırır.
- **Yerleşik alt ajanlar:** `delegates: builtin-explore` geçerlidir. Dosya yüklenmez; orkestratör istemi gerçek `subagent_type` değerini (`Explore`, `Plan`, `general-purpose`) bildirir. Orkestratör yine salt okunur araçlarla çalışır. `builtin-*` ve `general-purpose` adları ajan dosyalarına ayrılmıştır.
- **Skill'ler:** Atanan skill `skills/` içinde var olmalıdır; olmayan ad kayıtta reddedilir.

## 5. Tasarım ilkeleri

- **Değişmezlik:** Veri yeni nesnelerle güncellenir, mevcut nesne değiştirilmez.
- **Küçük, odaklı dosyalar:** Çoğu modül 200 satırın altındadır, tek sorumluluğu vardır.
- **Katmanlı yapı:** Rota → servis → depo ayrımı; her modülün ayrı dizini vardır.
- **Şema ile doğrulama:** Girdiler `zod` ile doğrulanır.
- **Varsayılan olarak güvenli:** Yetkiler kapalı başlar, kullanıcı bilinçli olarak açar.
- **Önce test:** TDD akışı kurallarla ve komutlarla desteklenir.

## 6. Güçlü ve olumlu yönler

1. **Bütünsel araç seti.** Plan, TDD, inceleme, derleme düzeltme, E2E ve belge güncelleme aynı iş akışında bir araya gelir.
2. **Rol ayrımı net.** Her ajanın tek bir görevi ve en az yetkili araç listesi vardır (örneğin planlayıcı kod yazamaz).
3. **Genişletilebilirlik.** Yeni ajan, komut ve beceri üretici ile şema ve lint denetiminden geçerek eklenir; `similarity` kontrolü kopya üretimini azaltır.
4. **Güvenlik öncelikli tasarım.** Loopback bağlama, iki anahtarlı panel, path guard, gizli bilgi tarayıcısı, kabuk kullanmayan alt süreçler, atomik ve `0600` yazma.
5. **Oturumlar arası süreklilik.** Hafıza kalıcılığı, oturum notları ve sürekli öğrenme becerisi bilgiyi bir oturumdan diğerine taşır.
6. **Bağlam yönetimi.** Stratejik compact önerileri uzun oturumlarda kalite kaybını azaltır.
7. **Birden çok arayüz.** Aynı ajanlara API, CLI, MCP ve web paneli üzerinden ulaşılır.
8. **Test kültürü.** SDK için `node:test`, hook ve betikler için ayrı test paketi; `npm test` ikisini birlikte çalıştırır.
9. **Maliyet ve kaynak kontrolü.** Toplu istek sınırı, maliyet tavanı, istek boyutu sınırı ve ücretli yapay zekâ seçeneğinin ayrı bayrakla açılması.
10. **Türkçe dokümantasyon.** `WORKFLOW.tr.md`, `SECURITY.md` ve bu belge Türkçe okunabilir.

## 7. Dikkat edilecek noktalar

- İçerik katmanındaki ajan, beceri ve komutlar istemdir; çalışma zamanında modelin davranışına bağlıdır.
- Panel ve API yalnızca yerel kullanım içindir; ağa açılmamalıdır.
- Gizli bilgi taraması bir emniyet ağıdır, kod incelemesinin yerini tutmaz.
- Kabuk ve sandbox özellikleri yalnızca macOS'ta test edilmiştir.

## 8. Belgeyi güncel tutma

Bu belge `/everything-claude-code:plan` komutundan sonra, projede yapılan değişikliklere göre güncellenir. Güncellerken dizin yapısı, giriş noktaları ve sayılar (ajan, komut, beceri adedi) gerçek dosyalarla karşılaştırılmalıdır.
