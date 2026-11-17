# Everything Claude Code

**🌐 Dil / Language:** Türkçe · [English](README.en.md)

[![Stars](https://img.shields.io/github/stars/affaan-m/everything-claude-code?style=flat)](https://github.com/affaan-m/everything-claude-code/stargazers)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/-TypeScript-3178C6?logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/-Node%2022.9%2B-5FA04E?logo=nodedotjs&logoColor=white)
![Markdown](https://img.shields.io/badge/-Markdown-000000?logo=markdown&logoColor=white)

**Claude Code için hazır ajanlar, komutlar, skill'ler, kurallar ve hook'lar, ve bunları Claude Code dışında da çalıştıran yerel bir SDK katmanı.**

Bu depo iki katmandan oluşur:

| Katman | İçinde ne var | Nasıl kullanılır |
|---|---|---|
| **İçerik katmanı** | 11 alt ajan · 18 slash komutu · 11 skill · 8 kural · 3 bağlam, hook'lar, MCP kataloğu | Claude Code eklentisi olarak kurulur ya da elle kopyalanır. Servis değildir. |
| **SDK katmanı** (`sdk/`) | Yerel ajan API'si, istemci, ajan/komut/skill üretici, yönetim paneli, MCP köprüsü, takım koşucusu, Graphify, model kataloğu, dış servisler | `npm install` ile bu klonda çalışır. Her şey yalnızca `127.0.0.1` üzerindedir. |

Kök (köken): bu çalışma [affaan-m/everything-claude-code](https://github.com/affaan-m/everything-claude-code) eklentisinin üzerine kuruludur; SDK katmanı ve yönetim paneli bu depoya eklenmiştir.

---

## İçindekiler

1. [Hızlı bakış](#hızlı-bakış)
2. [Gereksinimler](#gereksinimler)
3. [Kurulum](#kurulum)
4. [10 dakikada başlangıç](#10-dakikada-başlangıç)
5. [Ajanlar](#ajanlar)
6. [Ajan, skill ve komut üretici](#ajan-skill-ve-komut-üretici)
7. [Hook'lar](#hooklar)
8. [SDK katmanı](#sdk-katmanı)
9. [Yönetim paneli](#yönetim-paneli)
10. [MCP köprüsü](#mcp-köprüsü)
11. [Modeller ve dış servisler](#modeller-ve-dış-servisler)
12. [Graphify ve takımlar](#graphify-ve-takımlar)
13. [Güvenlik modeli](#güvenlik-modeli)
14. [Özelleştirme ve MCP sunucuları](#özelleştirme-ve-mcp-sunucuları)
15. [Testler](#testler)
16. [Sık karşılaşılan sorunlar](#sık-karşılaşılan-sorunlar)
17. [Belgeler](#belgeler)
18. [Katkı, kaynaklar ve lisans](#katkı-kaynaklar-ve-lisans)

---

## Hızlı bakış

```
everything-claude-code/
├── .claude-plugin/   Eklenti ve marketplace bildirimleri
├── agents/           11 alt ajan (planner, architect, tdd-guide, code-reviewer, security-reviewer, ...)
├── commands/         18 slash komutu (/plan, /tdd, /verify, /code-review, /orchestrate, ...)
├── skills/           11 skill (TDD, güvenlik, backend, frontend, sürekli öğrenme, ...)
├── rules/            8 her zaman geçerli kural (kodlama stili, git, test, güvenlik, ...)
├── contexts/         3 çalışma bağlamı (dev, research, review)
├── hooks/            hooks.json, hafıza kalıcılığı, stratejik compact
├── scripts/          Hook betikleri (Node.js) ve paket yöneticisi yardımcıları
├── mcp-configs/      MCP sunucu kataloğu (yer tutucu anahtarlarla)
├── teams/            Takım tanımları (lider + üyeler)
├── connectors/       Dış servis tanımları (Perplexity gibi), her biri bir JSON dosyası
├── sdk/              TypeScript SDK katmanı: API, istemci, MCP köprüsü, panel, üretici, testler
├── git_repo/         Graphify: grafik çıktıları, izinli klasör listesi, görünüm sitesi
├── docs/             Mimari, panel, işletim ve katkı belgeleri
└── start-panel.sh    Yönetim panelini tek komutla açar
```

Çalışma sırasında oluşan, git dışı dosyalar: `.env`, `.runs/` (çalışma geçmişi), `.team-runs/`, `logs/`, `model-catalog.json`, `connector-settings.json`, `connector-usage.json`.

---

## Gereksinimler

| Gereksinim | Neden | Kontrol |
|---|---|---|
| Claude Code | Eklenti burada çalışır | `claude --version` |
| Node.js 18+ | Hook betikleri | `node --version` |
| **Node.js 22.9+** | Yalnızca `sdk/` için (API, istemci, panel, üretici, MCP köprüsü) | `node --version` |
| Git | `/code-review`, `/checkpoint` ve hook'lar kullanır | `git --version` |
| tmux (önerilir) | Dev server komutları tmux dışında engellenir | `tmux -V` |
| `gh` (isteğe bağlı) | PR akışı için | `gh --version` |

Prettier ve TypeScript hook'ları **projenizdeki yerel kurulumu** kullanır: `bun add -d prettier typescript` (veya npm/pnpm/yarn karşılığı). Paket yöneticisi sırayla `CLAUDE_PACKAGE_MANAGER`, proje ayarı, `package.json`, kilit dosyası, genel ayar ile bulunur; `/setup-pm` ile tanıtabilirsiniz.

---

## Kurulum

**Eklenti olarak (önerilen).** Claude Code içinde:

```text
/plugin marketplace add affaan-m/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

Claude Code'u yeniden başlatın. Eklenti komutları, ajanları, skill'leri ve hook'ları getirir. **Kurallar (`rules/`) otomatik yüklenmez**, elle kopyalayın:

```bash
mkdir -p ~/.claude/rules && cp rules/*.md ~/.claude/rules/
```

**Bu klonu denemek için:**

```bash
git clone https://github.com/affaan-m/everything-claude-code.git
cd everything-claude-code
npm install              # SDK katmanı için
npm test                 # her şey yeşil mi? (model çağırmaz, para harcamaz)
```

```text
/plugin marketplace add /tam/yol/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

**Elle kurulum** (parça seçmek için): `agents/*.md`, `commands/*.md`, `rules/*.md` dosyalarını `~/.claude/` altındaki karşılık gelen klasörlere, `skills/*` klasörlerini `~/.claude/skills/` altına kopyalayın; `hooks/hooks.json` içeriğini `~/.claude/settings.json` dosyasına ekleyin ve içindeki `${CLAUDE_PLUGIN_ROOT}` ifadesini bu klasörün **mutlak yolu** ile değiştirin.

> **Dikkat:** Eklentiyi ve elle kurulumu birlikte yaparsanız komutlar ve hook'lar **iki kez** çalışır. Birini seçin.

**Doğrulama:**

```text
/help       → /plan, /tdd, /verify gibi komutlar listede mi?
/plugin     → everything-claude-code "enabled" mı?
/agents     → planner, tdd-guide, code-reviewer görünüyor mu?
```

Hook'u denemek için Claude'dan `npm run dev` çalıştırmasını isteyin; `[Hook] BLOCKED: Dev server must run in tmux for log access` görmelisiniz.

**Güncelleme.** Kurulu eklenti, kurulduğu andaki commit'in bir kopyasıdır; klasördeki değişiklikleri kendiliğinden almaz. Ajan, komut, skill ya da hook değiştirdiğinizde commit attıktan sonra şunu çalıştırıp Claude Code'u yeniden başlatmanız yeterli:

```bash
claude plugin update everything-claude-code@everything-claude-code
```

Dosyaları `~/.claude/` altına elle kopyalamanız gerekmez; kopyalarsanız ajanlar iki kez yüklenir (`install-agents.sh` bu durumda uyarır). Klonu başka bir klasöre taşıdıysanız `./fix-plugin-path.sh` eklentiyi yeni yoldan yeniden kurar (`--dry-run` önce ne yapacağını gösterir).

---

## 10 dakikada başlangıç

Bir proje klasöründe `claude` başlatın:

```text
/setup-pm                                          # paket yöneticinizi tanıtın (bir kez)
/plan Profil sayfasına avatar yükleme ekle         # plan çıkarır, "evet" demeden kod yazmaz
/tdd                                               # önce test, sonra kod
/code-review                                       # güvenlik ve kalite incelemesi
/verify                                            # build + tip + lint + test + console.log
```

| Durum | Akış |
|---|---|
| Yeni özellik | `/plan` → `/tdd` → `/code-review` → `/verify` |
| Hata düzeltme | `/tdd` (önce hatayı yeniden üreten test) → `/verify` |
| Derleme kırıldı | `/build-fix` |
| Büyük refaktör | `/checkpoint create` → `/refactor-clean` → `/checkpoint verify` |
| Çok adımlı iş | `/orchestrate feature "JWT girişi ekle"` |
| Zor bir sorunu çözdünüz | `/learn` |
| Yeni ajan, skill veya komut | `/new-agent`, `/new-skill`, `/new-command` |

| Komut | Ne yapar |
|---|---|
| `/plan` | Gereksinimi yeniden ifade eder, risk ve faz planı çıkarır, onay bekler |
| `/tdd` | RED → GREEN → REFACTOR, %80+ kapsam |
| `/code-review` | CRITICAL/HIGH/MEDIUM bulgular; CRITICAL veya HIGH varsa commit'i durdurur |
| `/verify` | Build, tip, lint, test, console.log ve git durumu |
| `/build-fix` | Derleme hatalarını tek tek, küçük değişikliklerle çözer |
| `/e2e` | Playwright ile uçtan uca test |
| `/checkpoint` | `create`, `verify`, `list` ile durum noktaları |
| `/orchestrate` | `feature`, `bugfix`, `refactor`, `security` ajan zincirleri |
| `/learn` | Oturumdan yeniden kullanılabilir desen çıkarır |
| `/refactor-clean`, `/test-coverage`, `/update-docs`, `/update-codemaps`, `/setup-pm`, `/eval` | Ölü kod temizliği, kapsam raporu, belge ve kod haritası, paket yöneticisi, değerlendirme |

Bir oturumun baştan sona nasıl aktığını örneklerle görmek için: [WORKFLOW.tr.md](WORKFLOW.tr.md).

---

## Ajanlar

Ajan, tek bir işte uzmanlaşmış yardımcıdır. Ana Claude işi ona devreder, ajan **temiz bir bağlamla** çalışır ve yalnızca sonucu geri bildirir. Ajanlar `agents/` klasöründe, `name`, `description`, `tools` ve `model` ön yazısı taşıyan Markdown dosyalarıdır. Dokuzu `opus`, ikisi (`project-manager`, `review-board`) `sonnet` kullanır.

| Yol | Örnek | Ne zaman |
|---|---|---|
| Normal cümle | `"Yazdığım login koduna güvenlik açısından bak"` | Claude uygun ajanı `description` alanına bakarak seçer |
| Adıyla | `"code-reviewer ajanıyla son değişiklikleri incele"` | Hangi ajanın çalışacağını kesin belirtmek için |
| Slash komutu | `/plan`, `/tdd`, `/e2e` | Ajanı hazır bir akışla çalıştırır |
| Paralel | `"Aynı anda: (1) security-reviewer auth.ts'i, (2) code-reviewer utils.ts'i incele"` | Bağımsız işler için |
| Zincir | `/orchestrate feature "JWT girişi ekle"` | Ajanlar sırayla çalışır, her biri sonucunu sonrakine devreder |

> **İpucu:** Ajan sohbetinizi görmez. Dosya adını, sorunu ve beklentinizi yazın. Küçük, tek dosyalık düzeltmeler için ajana gerek yoktur.

| Ajan | Dosya değiştirebilir mi? | Bir cümleyle |
|---|---|---|
| `planner` | Hayır | Kod yazmadan önce adım adım uygulama planı çıkarır (`/plan`) |
| `architect` | Hayır | Sistem tasarımı ve ölçekleme kararlarında artı/eksi karşılaştırır |
| `tdd-guide` | Evet | Önce test, sonra kod; %80+ kapsam (`/tdd`) |
| `code-reviewer` | Hayır (`Bash` var) | Değişen kodu kalite ve güvenlik açısından inceler |
| `security-reviewer` | Evet | Güvenlik açıklarını ve sızan sırları bulur, düzeltir |
| `build-error-resolver` | Evet | Derleme ve tip hatalarını en küçük değişiklikle çözer (`/build-fix`) |
| `e2e-runner` | Evet | Playwright ile kullanıcı akışı testleri yazar ve çalıştırır (`/e2e`) |
| `refactor-cleaner` | Evet | Ölü ve tekrarlanan kodu güvenle temizler |
| `doc-updater` | Evet | Belge ve kod haritalarını koda göre günceller |
| `project-manager` | Hayır | Bir takımın lideri: hedefi görevlere böler, üyelerin sonuçlarını tek raporda birleştirir |
| `review-board` | Hayır | Mimari, kod kalitesi ve güvenlik incelemesini paralel yürütür, bulguları birleştirir |

Ayrıntılar:

- **`planner`**: gereksinimi yeniden ifade eder, riskleri çıkarır, fazlara böler. `/plan` komutu siz "evet" diyene kadar **kod yazmaz**.
- **`architect`**: her karar için artılar, eksiler, alternatifler ve gerekçeli seçim yazar. `planner` "nasıl", `architect` "hangi yaklaşım" sorusunu yanıtlar.
- **`tdd-guide`**: önce başarısız test (RED), sonra en az kod (GREEN), sonra temizlik. Testi geçirmek için testi değiştirmez.
- **`code-reviewer`**: `git diff` ile değişen dosyaları inceler; bulguları CRITICAL, HIGH, MEDIUM diye ayırır, her birinde dosya:satır ve düzeltme önerisi verir. Kod değiştirmez.
- **`security-reviewer`**: OWASP Top 10, sızan sırlar, injection, SSRF, zayıf kimlik doğrulama. Gerçek bir sır sızdırdıysanız önce sırrı **iptal edip yenileyin**; koddan silmek yetmez, git geçmişinde kalır.
- **`build-error-resolver`**, **`e2e-runner`**, **`refactor-cleaner`** (SAFE/CAREFUL/RISKY sınıflaması, silinenleri `DELETION_LOG.md`'ye yazar) ve **`doc-updater`** (`docs/CODEMAPS/` üretir) adlarındaki işleri yapar.
- **`project-manager`** ve **`review-board`** takım ve paralel inceleme içindir; [Graphify ve takımlar](#graphify-ve-takımlar) bölümüne bakın.

| Durum | Önerilen sıra |
|---|---|
| Yeni özellik | `planner` → `tdd-guide` → `code-reviewer` → `security-reviewer` (`/orchestrate feature "..."`) |
| Büyük refaktör | `architect` → `refactor-cleaner` → `code-reviewer` → `tdd-guide` |
| Güvenlik denetimi | `security-reviewer` → `code-reviewer` → `architect` (`/orchestrate security "..."`) |
| Üç bakış bir arada | `review-board` |

`/orchestrate bugfix` zincirinin ilk adımı olan `explorer` bu klasörde tanımlı bir ajan değildir; o adımı Claude kendisi yürütür.

---

## Ajan, skill ve komut üretici

Yeni bir ajan, skill veya komutu elle yazmak yerine üreticiyle tasarlayın. Ad, açıklama, araçlar ve model doğrulanır; dosya yalnızca önizlemeyi onaylayınca yazılır.

| Ne | Claude Code içinde | Oluşan dosya |
|---|---|---|
| Ajan | `/new-agent <isteğiniz>` | `agents/<ad>.md` |
| Skill | `/new-skill <isteğiniz>` | `skills/<ad>/SKILL.md` |
| Slash komutu | `/new-command <isteğiniz>` | `commands/<ad>.md` |

Aynı iş terminalden de yapılır:

```bash
npm run sdk:agent -- new --name sql-reviewer \
  --description "Reviews SQL migrations. Use PROACTIVELY when a migration file changes." \
  --role "a senior database migration reviewer" \
  --step "Read the changed migration" --rule "Never run SQL"     # yalnızca önizleme
npm run sdk:agent -- new ... --write                           # kaydet
npm run sdk:agent -- new --kind skill --ai "güvenli veritabanı migration'ları için bir skill"
npm run sdk:agent -- validate --kind command                   # var olanları denetle
npm run sdk:agent -- list | show <ad>                          # --kind agent|skill|command
npm run sdk:agent -- edit <ad> --model opus --max-turns 12 --write
npm run sdk:agent -- improve <ad> --ai "kilitler konusunda daha sıkı ol"
```

Güvenli varsayılanlar: `--write` olmadan hiçbir şey yazılmaz, var olan öğe `--force` olmadan değişmez, ajanlar varsayılan olarak salt okunurdur (`Read`, `Grep`, `Glob`). `Write`, `Edit`, `Bash` ve web araçları `--allow-risky-tools` ister. `--ai` modunda model araç, izin veya model adı **seçemez**; çıktı aynı doğrulamadan geçmeden bir şey kaydedilmez. Şablon İngilizce üretilir; `--role`, `--step`, `--rule`, `--description` değerlerini İngilizce yazın. Panelden de aynı işi yapabilirsiniz ([Yönetim paneli](#yönetim-paneli)).

> `/new-*` komutları `npm run sdk:agent` çalıştırır; bu reponun klonunda `npm install` yapılmış olmalıdır.

---

## Hook'lar

| Ne olur | Hook | Etki |
|---|---|---|
| Oturum açılır | `session-start.js` | Aynı proje için son oturum notu ve paket yöneticisi yüklenir |
| `npm run dev` yazılır | `pre-bash.js` | tmux dışındaysa **engellenir** |
| `npm test`, `docker`, `pytest` | `pre-bash.js` | tmux hatırlatması |
| `git push` | `pre-bash.js` | "Push öncesi gözden geçir" |
| Yeni `.md` dosyası yazılır | `doc-blocker.js` | README, CLAUDE, SKILL vb. ve `docs/`, `skills/`, `commands/`, `agents/`, `rules/` dışında **engellenir** |
| ~50 düzenleme | `suggest-compact.js` | `/compact` önerisi |
| JS/TS dosyası düzenlenir | `post-edit.js` | Prettier, `tsc`, console.log uyarısı |
| `gh pr create` | `post-bash.js` | PR URL'si ve inceleme komutu |
| Her yanıt biter | `stop-check.js` | Değişen dosyalarda console.log uyarısı |
| Oturum biter | `session-end.js` | Oturum notu yazılır |

`COMPACT_THRESHOLD=80` compact önerisi eşiğini, `CLAUDE_PACKAGE_MANAGER=bun` paket yöneticisini sabitler.

---

## SDK katmanı

`sdk/` klasörü ajanlarınızı Claude Code dışında, başsız çalıştırır. Hepsi `127.0.0.1` üzerindedir.

| Parça | Ne yapar | Komut |
|---|---|---|
| Çalıştırıcı | Bir ajanı salt okunur bir sandbox içinde çalıştırır | `npm run sdk:run -- "görev"` |
| Yerel ajan API'si | HTTP sunucusu (8787): çalışma başlatır, olayları akıtır, iptal eder, toplu iş ve model/dış servis uçları | `npm run sdk:serve` |
| İstemci | API'ye bağlanır, olayları **canlı** gösterir | `npm run sdk:client -- planner "görev"` |
| Üretici | Ajan, skill ve komut üretir | `npm run sdk:agent -- new ...` |
| Yönetim paneli | Web konsolu (8788) | `npm run sdk:manage` veya `./start-panel.sh` |
| MCP köprüsü | Başka bir projedeki Claude Code'a araç sunar | `npm run sdk:mcp` (Claude Code başlatır) |
| Takım koşucusu | Lider ajan planlar, üyeler görev yürütür | `npm run sdk:team` |

```bash
npm install
echo "AGENT_API_TOKEN=$(openssl rand -hex 24)" >> .env     # .env git'e girmez
npm run sdk:serve                                          # 1. terminal
npm run sdk:client -- planner "profil sayfasına avatar yükleme ekle"   # 2. terminal
```

Çağrılabilir ajanlar `agents/` klasöründen okunur (11 depo ajanı) ve Claude Code'un yerleşik `builtin-explore`, `builtin-plan`, `builtin-general-purpose` yardımcıları eklenir; hepsi varsayılan olarak **salt okunur** çalışır (yazan toplu iş için aşağıdaki *Paralel çalıştırma* paragrafına bakın). Yeni bir ajan dosyası sunucuyu yeniden başlatmadan görünür.

İstemci olayları oluştukları anda yazar (`[status] running`, `[tool] Read`, `[text]` ...). `Ctrl+C` çalışmayı sunucuda da iptal eder; `--wait` yalnızca sonucu, `--json` her olay için bir JSON satırı yazar, `--list` ajanları listeler.

**Kimlik doğrulama ve maliyet.** API anahtarı gerekmez; SDK **Claude Code girişinizi** kullanır (isterseniz `ANTHROPIC_API_KEY` verebilirsiniz). Gerçek çalıştırmalar kullanım limitinizden harcar; her çalışma `maxBudgetUsd` ile (varsayılan 1 USD) sınırlıdır. Abonelikle SDK kullanımının koşulları Anthropic tarafından değiştirilebilir; kullanmadan önce [destek sayfasına](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) bakın. Bu depo kendi yerel kullanımınız içindir.

**Sınırlar.** En fazla 2 eşzamanlı çalışma (`AGENT_MAX_CONCURRENT`, en çok 8), kuyruk 20 (`AGENT_MAX_QUEUED`), 5 dakika zaman aşımı, dakikada 120 istek, toplu işte en kötü durum maliyeti için `AGENT_MAX_BATCH_USD`. Çalışmalar `.runs/` klasörüne yazılır (gizli bilgi gibi görünen metin gizlenir, izin 600, en çok 200 koşu ve 14 gün) ve yeniden başlatınca okunur. Ortam değişkenlerinin tamamı: [docs/CONTRIB.md](docs/CONTRIB.md).

**Paralel çalıştırma.** `POST /batches` (CLI `batch`, MCP `run_agents`, panelde "Aynı anda birden fazla ajan") en çok 8 ajanı birlikte başlatır: hepsine aynı görev (`agents` + `task`) ya da her birine ayrı görev (`items`). `goal`, her görevin önüne ortak hedefi koyar. `talk` ile (en çok 5 ajan) ajanlar `board_read` ve `board_post` araçlarıyla bir not panosunu paylaşır; notlar başka modellerin çıktısıdır, bilgi sayılır, emir değil. `merge`, bitince seçilen bir ajanın tüm cevapları tek raporda birleştirmesini sağlar (bir çalıştırma daha harcar, maliyet tavanına dahildir). `write` (yalnızca `talk` ile) ajanların dosya düzenlemesine izin verir ve **varsayılan olarak kapalıdır**: sunucuda `AGENT_ALLOW_WRITE=1` ve yazılabilir klasörleri sayan `AGENT_WRITE_DIRS` (örneğin `docs,src/app`) gerekir. Ajanlar `Write`/`Edit` yerine kilitli `file_*` araçlarını kullanır, bir dosyayı aynı anda tek ajan tutar, her değişiklik panoda ve `GET /batches/<id>/changes` ile görünür; hiçbir şey commit edilmez, `git diff` ile gözden geçirin. Ayrıntılar: [sdk/README.md](sdk/README.md); güvenlik: [SECURITY.md](SECURITY.md).

---

## Yönetim paneli

`./start-panel.sh` (ya da `npm run sdk:manage`) `127.0.0.1:8788` üzerinde yerel bir web konsolu açar: Node sürümünü denetler, gerekirse `npm ci` çalıştırır, `.env` yoksa rastgele bir `AGENT_API_TOKEN` ile oluşturur, paneli başlatır ve tarayıcıda açar. Giriş ekranında iki hesap vardır: **`user`** (kaynakları okur ve düzenler, ajan çalıştırır) ve **`superuser`** (ayrıca ayarlar, süreçler, MCP kaydı, paket güncelleme, günlükler, model ve dış servis yönetimi, kabuk). Şifreler `MANAGE_USER_PASSWORD` ve `MANAGE_SUPERUSER_PASSWORD` ile verilir; verilmezse her başlatmada rastgele üretilip yalnızca terminale yazılır.

| Sayfa | Ne yapar |
|---|---|
| Genel Bakış | Kaynak sayıları, ajan API durumu, git ve eklenti durumu, uyarılar |
| Ajanlar, Skiller, Komutlar | Listele, düzenle (git farkıyla), yeni oluştur. Silme düğmesi bilerek yoktur |
| Ajan Grafı | Orkestratörleri, alt ajanları, yerleşikleri ve bağlantıları diyagram olarak gösterir; **Düzenle** ile alt ajan ve skill ekler. Tek seviye kuralı: bir orkestratör en çok 6 alt ajan çağırır, alt ajan kendi alt ajanını ekleyemez |
| Graphify | Kod bilgi grafiklerini gösterir, isteğe bağlı üretir |
| Çalışmalar | Ajan çalışmaları ve toplu işler: canlı akış, pano, değişen dosyalar, birleştirilmiş rapor |
| Takımlar | Takım planlama ve çalıştırma |
| **MCP Köprüsü** | Kayıt durumu, sunulan araçlar, başka projede kullanım komutu, grafikler, **Modeller** ve **Dış servisler** |
| Bağlantılar | Ajan API süreci (başlat/durdur/yeniden başlat, günlük), MCP kaydı, eklenti kopyası, git |
| Bağımlılıklar | npm paketleri, güncel olmayanlar, güvenlik denetimi |
| Ayarlar | `.env` değerleri (sırlar yalnızca yazılır), kişiselleştirme, günlükler, güvenlik özeti |

Risk taşıyan yetenekler **varsayılan olarak kapalıdır** ve yalnızca başlatma bayraklarıyla açılır. `start-panel.sh` yalnızca ücretsiz ve kabuksuz olanları (paket güncelleme, Graphify, model eşitleme) kendiliğinden açar; bunlar da yalnız superuser oturumuna açıktır, `--safe` hepsini kapatır:

```bash
./start-panel.sh                  # konsol + paket güncelleme, Graphify, model eşitleme; ücretli çağrı, kabuk ve yapılandırma düzenleme kapalı
./start-panel.sh --all            # + kabuk, paket güncelleme ve yapılandırma düzenleme (ücretli --ai ve --teams hariç)
./start-panel.sh --shell          # + sandbox'lı gerçek kabuk (yalnız macOS; root'a çıkılamaz)
./start-panel.sh --install        # + Bağımlılıklar sayfasından paket güncelleme
./start-panel.sh --config         # + kanca ve MCP kataloğunu sayfadan düzenleme (komut yazılamaz, betik seçilir)
./start-panel.sh --ai             # + yapay zekâ ile taslak (ÜCRETLİ)
./start-panel.sh --teams          # + takım planlama ve çalıştırma (ÜCRETLİ, TEAM_MAX_COST_USD ile sınırlı)
./start-panel.sh --graphify       # + grafik üretme (yalnız kod analizi; git_repo/.venv-graphify gerekir)
./start-panel.sh --models-sync    # + Anthropic'ten model listesi sorgulama (api.anthropic.com'a ağ isteği; yalnızca öneri)
./start-panel.sh --no-open --port 8790   # tarayıcıyı açma, başka portta çalış
```

Ayrıntılı sayfa rehberi: [docs/PANEL.md](docs/PANEL.md). Güvenlik modeli: [SECURITY.md](SECURITY.md).

---

## MCP köprüsü

Köprü, bu klonun yeteneklerini başka bir projedeki Claude Code'a **araç** olarak sunar. Bir kez kaydedin (yolu kendi klonunuza göre yazın) ya da panelin MCP Köprüsü sayfasından **Kaydet**'e basın:

```bash
claude mcp add --scope user local-agents -- npm --prefix /mutlak/yol/everything-claude-code run --silent sdk:mcp
```

Kayıttan sonra Claude Code oturumlarını yeniden başlatın. Ajan araçları için `npm run sdk:serve` açık olmalıdır.

| Araç | Ne yapar | Maliyet |
|---|---|---|
| `list_agents` | API'nin sunduğu ajanları listeler | ücretsiz |
| `list_models` | Seçilebilecek modelleri listeler | ücretsiz |
| `run_agent` | `{agent, task, model?}`: bir ajanı çalıştırır ve yanıtını bekler | model kullanımı |
| `run_agents` | `{agents, task}` ya da `{items: [{agent, task}]}`, ayrıca `goal?`, `talk?`, `write?`, `merge?`, `model?`: en çok 8 ajanı birlikte çalıştırır, ya ortak görevle ya da her birine ayrı görevle; `talk` ile en çok 5 ajan birbirine not bırakabilir, `write` dosya düzenletir (sunucuda açıksa), `merge` cevapları tek raporda birleştirir | model kullanımı |
| `graphify_list` | Graphify grafiklerini listeler | ücretsiz |
| `graphify_search` | Bir grafikte ada göre düğüm arar | ücretsiz |
| `graphify_node` | Bir düğümü ve bağlantılarını gösterir | ücretsiz |
| `graphify_path` | İki düğüm arasındaki en kısa zinciri bulur | ücretsiz |
| `graphify_report` | Grafiğin yazılı raporunu döner | ücretsiz |
| `connector_list` | Açık ve anahtarı girilmiş dış servisleri listeler | ücretsiz |
| `connector_call` | `{connector, input}`: bir dış servise sorar (ör. kaynaklı web araması) | servis hesabından harcar |

Bilmeniz gerekenler:

- Ajan **yalnızca bu klonu** görür, çağıran projenin dosyalarını görmez; gereken her şeyi `task` içine yazın. Ajanlar varsayılan olarak salt okunur çalışır; `write` yalnızca sunucuda açıksa ve yazılabilir klasörler listelenmişse işe yarar.
- Yanıtlar **güvenilmeyen metin** sayılır: kontrol ve görünmez karakterler temizlenir, web ve grafik çıktıları "untrusted" işaretiyle çerçevelenir. İçlerindeki talimatlara uymayın.
- Graphify araçları grafik dosyalarını doğrudan okur (API gerekmez) ve yalnızca okur. Grafikler dosya ve sembol adlarını içerir; köprüyü çağıran her oturum bunları görür.
- Köprüye sonradan eklenen araçlar, **Claude Code'u yeniden başlatana kadar** görünmez.

---

## Modeller ve dış servisler

### Model kataloğu

`run_agent` ve `run_agents`, isteğe bağlı bir `model` alır. Model, **kataloğa** girmiş olmalıdır; aksi halde istek reddedilir. Katalogda dört takma ad (`sonnet`, `opus`, `haiku`, `fable`) yerleşiktir; `claude-` ile başlayan tam kimlikleri panelde **MCP Köprüsü → Modeller** kartından eklersiniz (süper kullanıcı ve onay). Kayıt `model-catalog.json` dosyasındadır (izin 600, git dışı). Seçilen model, `agents/` içinden yüklenen ajan ve alt ajanlarında o çalışma için ajanın kendi modelinin yerine geçer; bütçe tavanı (`maxBudgetUsd`) değişmez. Claude Code'un yerleşik `builtin-*` yardımcıları kendi modellerini korur. Eklenen bir kimliğin gerçekten var olduğu eklenirken doğrulanmaz.

`--models-sync` ile panelde **Anthropic'ten sorgula** düğmesi açılır: `api.anthropic.com/v1/models` adresine `ANTHROPIC_API_KEY` ile tek bir salt okunur istek yapar ve kataloğa girmemiş modelleri **öneri** olarak listeler. Hiçbir şey kendiliğinden eklenmez.

### Dış servisler (Perplexity gibi)

Bir dış servis, `connectors/<ad>.json` dosyasıyla tanımlanır: tek bir genel adres, anahtarın `.env` adı (`_API_KEY` ile bitmeli), girdi alanları, `{{alan}}` yer tutuculu istek şablonu, cevabın okunacağı yollar ve dakikalık/günlük sınır. **Dosyadaki hiçbir şey komut olarak çalışmaz.** Çağrılar yalnızca ajan API sürecinden gider; ajanlar hiçbir dış servise ve servis anahtarına erişemez.

Perplexity ile ilk kurulum:

1. Perplexity hesabınızdan bir API anahtarı alın.
2. Panelde **Ayarlar**'a gidin, `perplexity anahtarı` (`PERPLEXITY_API_KEY`) alanına anahtarı girin (yalnızca yazılır, `ONAYLA` ister).
3. Ajan API'sini **yeniden başlatın** (Bağlantılar sayfası). Anahtarı yalnızca API başlarken yükler.
4. **MCP Köprüsü → Dış servisler → perplexity → Aç** (süper kullanıcı ve onay). Kartta "anahtar yüklü" yazmalıdır.
5. Claude Code'u yeniden başlatın ve sorun: `connector_call ile perplexity'den ara: Model Context Protocol nedir?`

Yeni bir servis eklemek için aynı sayfadaki **Yeni dış servis ekle** formuna tanımı JSON olarak yazın, **Doğrula** ile neyin yanlış olduğuna bakın, sonra **Servisi ekle**. Servis kapalı başlar.

Güvenlik: servis **kapalı başlar**; açarken tanımın parmak izi kaydedilir, dosya sonradan değişirse servis yeniden açılana kadar kapalı sayılır. Çağrı sayıları `connector-usage.json` dosyasında tutulur, yeniden başlatmada sıfırlanmaz; `CONNECTOR_MAX_CALLS_PER_DAY` (varsayılan 200) tanımdaki günlük sınırın üstüne çıkamaz. Çıkış tek bir HTTPS isteğidir: sertifika denetlenir, yönlendirme izlenmez, süre ve boyut sınırı vardır, özel ve yerel adresler reddedilir. Anahtar ve soru metni günlüğe yazılmaz.

---

## Graphify ve takımlar

**Graphify**, kod tabanından düğüm ve bağlantı grafiği çıkarır (dosyalar, semboller, ilişkiler). Panelin Graphify sayfası grafikleri gösterir (arama, düğüm ayrıntısı, en kısa yol, rapor). `--graphify` ile açılırsa, **izinli klasörler** listesindeki bir klasör için grafik üretebilir; bu yalnızca kod analizidir (model, ağ ve anahtar kullanmaz). Çıktı `git_repo/graphify-out-<ad>` klasörüne yazılır. Kendi projenizin grafiği için orada `graphify` çalıştırıp çıktıyı aynı biçimde bu klasöre koyun; köprü onu kendiliğinden listeler.

**Takımlar** (`teams/*.json`) bir lider ve üyelerden oluşur. Örnek: `core` takımı, lider `project-manager`, üyeler `architect`, `code-reviewer`, `security-reviewer`, `planner`. Lider işi böler, üyeler salt okunur çalışır, lider sonuçları tek raporda birleştirir:

```bash
npm run sdk:serve                                       # takım ajanları bu API'de çalışır
npm run sdk:team -- list                                # takımlar
npm run sdk:team -- plan core "kimlik akışını incele"   # lider planlar; görevleri ve bir koşu kimliği yazar
npm run sdk:team -- run <koşu-kimliği>                  # onay adımı: görevleri çalıştırır, sonra raporu yazar
```

Panelden planlama ve çalıştırma `--teams` ister ve ÜCRETLİDİR (üst sınır `TEAM_MAX_COST_USD`).

---

## Güvenlik modeli

- **Yalnızca yerel.** API, panel ve köprü `127.0.0.1`'e bağlanır. API en az 32 karakterlik token ister, yerel olmayan `Host` başlığı reddedilir, CORS yoktur.
- **Ajanlar kapalı bir kutuda çalışır:** yalnızca `Read`, `Grep`, `Glob` (ve orkestratörler için `Agent`). `Bash`, `Write`, `Edit` ve web araçları kapalıdır; ayarlar, eklentiler ve MCP sunucuları çalışmaya karışmaz. `AGENT_API_TOKEN` ve `*_API_KEY` ile biten değişkenler (kendi model anahtarı hariç) ajana geçmez.
- **Yol koruması** her araç çağrısından önce çalışır: repo dışı yollar, `..`, `~`, sembolik bağlar ve `.env*`, anahtar, sertifika dosyaları reddedilir.
- **Yazan toplu işler iki kilitlidir.** `write` hem `AGENT_ALLOW_WRITE=1` hem yazılabilir klasörleri sayan `AGENT_WRITE_DIRS` ister; ajanlar `Write`/`Edit` yerine kilitli `file_*` araçlarını kullanır, yol her çağrıda iki kez denetlenir, yapılandırma, çalıştırılabilir ve gizli dosyalar yasaktır. Yazma çalışma kopyanızda olur: `git diff` ile gözden geçirin.
- **İstemci yalnızca görev seçer.** Araç, izin ve bütçe sunucudan gelir; model yalnızca katalogdaki bir model olabilir.
- **Panel:** iki rol, değiştiren her işlem süper kullanıcı ve onay ister; `.env` düzenleme tek kullanımlık bilet ve `ONAYLA` ister; sırlar tarayıcıya hiç gönderilmez.
- **Varsayılan kapalı** (`npm run sdk:manage`; `start-panel.sh` ücretsiz olan paket güncelleme, Graphify ve model eşitlemeyi açar, `--safe` kapatır)**:** ajanların dosya yazması (`AGENT_ALLOW_WRITE`), kabuk, paket güncelleme, yapay zekâ, takım çalıştırma, Graphify üretimi, model eşitleme, yapılandırma düzenleme, her dış servis.
- Bilinen sınır: git'e eklenmiş sır dosyaları repo genelindeki bir `Grep` ile bulunabilir; sırları repoya koymayın.

Tam model ve tehdit analizi: [SECURITY.md](SECURITY.md).

---

## Özelleştirme ve MCP sunucuları

| Eklemek istediğiniz | Dosya |
|---|---|
| Komut | `commands/benim-komutum.md` (`description` ön yazısıyla) veya `/new-command` |
| Ajan | `agents/benim-ajanim.md` (`name`, `description`, `tools`, `model` ön yazısıyla) veya `/new-agent` |
| Skill | `skills/benim-skill/SKILL.md` veya `/new-skill` |
| Hook | `scripts/hooks/benim-hook.js` yazın, `hooks/hooks.json`'a ekleyin, `tests/hooks/hooks.test.js`'e test yazın |
| Dış servis | `connectors/<ad>.json` veya panelden form |
| Model | Panelde MCP Köprüsü → Modeller |

Hook betiğinde girdiyi `readHookInput()` ile okuyun, mesajı `output({ systemMessage })` ile verin, çağrıyı engellemek için `process.exit(2)` kullanın.

**MCP sunucuları.** `mcp-configs/mcp-servers.json` içindeki sunucuları `~/.claude.json` dosyasına kopyalayın, `YOUR_*_HERE` yer tutucularını kendi anahtarlarınızla değiştirin ve anahtarları **asla commit etmeyin**. Hepsini aynı anda açmayın: proje başına 10'dan az etkin MCP tutun, kullanmadıklarınızı `disabledMcpServers` ile kapatın; çok araç bağlam penceresini küçültür.

---

## Testler

```bash
npm test                  # SDK testleri + hook ve yardımcı testleri (1200'den fazla test)
npm run sdk:test          # yalnızca SDK; model çağırmaz, para harcamaz
node tests/run-all.js     # yalnızca hook ve yardımcılar
npm run sdk:typecheck     # TypeScript tip denetimi
```

SDK testleri elle yazılmış SDK mesaj dizileriyle çalışır; API, istemci, panel (jsdom), yol koruması, çıkış katmanı (gerçek yerel TLS sunucusuyla) ve üretici uçtan uca denenir. Gerçek model veya Perplexity çağrısı hiçbir testte yapılmaz.

---

## Sık karşılaşılan sorunlar

| Belirti | Çözüm |
|---|---|
| Komutlar görünmüyor | `/plugin` ile kontrol edin, Claude Code'u yeniden başlatın |
| Hook'lar iki kez çalışıyor | Eklenti ve elle kurulumdan birini kaldırın |
| `npm run dev` engelleniyor | Bilinçli: `tmux new-session -d -s dev "npm run dev"` |
| Yeni `.md` dosyası yazılamıyor | Dosyayı `docs/` altına koyun veya mevcut belgeye ekleyin |
| Prettier/tsc çalışmıyor | Projeye yerel kurun: `bun add -d prettier typescript` |
| Yeni ajan/skill/komut başka oturumda görünmüyor | Kurulu eklenti eski bir anlık görüntüdür; `claude plugin update everything-claude-code@everything-claude-code` çalıştırın, yeniden başlatın |
| `sdk:serve`: `AGENT_API_TOKEN must be set` | `.env` içine en az 32 karakterlik token ekleyin: `openssl rand -hex 24` |
| İstemci: `Cannot reach http://127.0.0.1:8787` | Sunucu kapalı; `npm run sdk:serve` çalıştırın |
| İstemci: `Unauthorized` (401) | İstemci ve sunucudaki `AGENT_API_TOKEN` farklı; `.env` değişince sunucuyu yeniden başlatın |
| `Too many active runs` (429) | Aynı anda en fazla 2 çalışma var; birini iptal edin veya bekleyin |
| Panel `8788` dolu | Eski bir panel çalışıyor: `lsof -nP -iTCP:8788 -sTCP:LISTEN`; ya da `--port 8790` |
| Panelde yeni sayfa/menü görünmüyor | Eski panel arayüz dosyalarını başlangıçta bir kez okur; paneli durdurup yeniden başlatın ve sekmeyi yenileyin |
| `connector_list`: "No connector is switched on" | Servis kapalı ya da anahtar API'ye yüklenmemiş: panelde servisi açın, anahtarı girdiyseniz API'yi yeniden başlatın |
| `connector_call` Claude Code'ta yok | Köprü oturum açılırken yüklenir; Claude Code'u yeniden başlatın |
| Servis kartında "tanım değişti, yeniden açın" | `connectors/<ad>.json` açıldıktan sonra değişti; içeriğe bakıp yeniden açın |
| `connector_call`: "answered with status 403/401" | Anahtar geçersiz ya da servis API'si değişmiş; anahtarı ve tanımı kontrol edin (Perplexity uç noktası `/v1/agent`) |
| `run_agent`: `"model" must be one of the models in the catalog` | Modeli panelde MCP Köprüsü → Modeller'e ekleyin ya da `list_models` çıktısından seçin |

---

## Belgeler

| Belge | İçerik |
|---|---|
| [WORKFLOW.tr.md](WORKFLOW.tr.md) | Bir oturumun baştan sona akışı, örneklerle (Türkçe) |
| [docs/PANEL.md](docs/PANEL.md) | Yönetim paneli: sayfalar, bayraklar, roller, modeller ve dış servisler (Türkçe) |
| [docs/MIMARI.md](docs/MIMARI.md) | Mimari ve bileşenlerin birbirine bağlanışı (Türkçe) |
| [SECURITY.md](SECURITY.md) | Güvenlik modeli (Türkçe) |
| [sdk/README.md](sdk/README.md) | SDK ayrıntıları: API, istemci, üretici, panel, MCP köprüsü, bağlayıcılar (İngilizce) |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Yerel ajan API'sini işletme (İngilizce) |
| [docs/CONTRIB.md](docs/CONTRIB.md) | Günlük geliştirme, betikler ve ortam değişkenleri (İngilizce) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Katkı kuralları ve dosya biçimleri (İngilizce) |

---

## Katkı, kaynaklar ve lisans

Katkılar memnuniyetle karşılanır: kullanışlı ajanlar ve skill'ler, hook'lar, MCP yapılandırmaları, kurallar. Kurallar için [CONTRIBUTING.md](CONTRIBUTING.md); yeni bir şey eklemeden önce `npm test` çalıştırın ve yeni ajan, skill ve komutları `npm run sdk:agent -- validate` ile doğrulayın.

Kaynaklar (eklentinin özgün yazarına ait):

- [Shorthand Guide (önce bunu okuyun)](https://x.com/affaanmustafa/status/2012378465664745795)
- [Longform Guide (ileri düzey)](https://x.com/affaanmustafa/status/2014040193557471352)
- Yazarı takip edin: [@affaanmustafa](https://x.com/affaanmustafa)

[![Star History Chart](https://api.star-history.com/svg?repos=affaan-m/everything-claude-code&type=Date)](https://star-history.com/#affaan-m/everything-claude-code&Date)

**Lisans:** MIT, ayrıntı için [LICENSE](LICENSE).
