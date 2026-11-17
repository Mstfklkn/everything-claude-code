# Everything Claude Code — Akış Rehberi

Bu dosya, eklentinin bir oturumda **baştan sona nasıl çalıştığını** örneklerle anlatır: hangi komut hangi ajanı çağırır, hook'lar ne zaman devreye girer, oturumlar arası bilgi nasıl taşınır.

## İçindekiler

1. [Büyük resim](#1-büyük-resim)
2. [Oturum yaşam döngüsü](#2-oturum-yaşam-döngüsü)
3. [Hook akışları](#3-hook-akışları)
4. [Geliştirme akışı: plan → TDD → inceleme → commit](#4-geliştirme-akışı)
5. [Komut ve ajan eşleşmeleri](#5-komut-ve-ajan-eşleşmeleri)
6. [Orkestrasyon akışları](#6-orkestrasyon-akışları)
7. [Hafıza ve sürekli öğrenme akışı](#7-hafıza-ve-sürekli-öğrenme-akışı)
8. [Stratejik compact akışı](#8-stratejik-compact-akışı)
9. [Uçtan uca örnek senaryo](#9-uçtan-uca-örnek-senaryo)
10. [Sorun giderme](#10-sorun-giderme)

---~/.claude/rules/

## 1. Büyük resim

```
                    ┌──────────────────────────────────────────┐
                    │            Claude Code oturumu            │
                    └──────────────────────────────────────────┘
                                         │
      ┌──────────────┬───────────────┬───┴──────────┬──────────────────┐
      ▼              ▼               ▼              ▼                  ▼
  commands/       agents/         skills/        rules/             hooks/
  (/plan, /tdd)   (planner,       (bilgi         (her zaman         (olaylara tepki:
  kullanıcı       tdd-guide…)     paketleri)     geçerli kurallar)  Node.js script'leri)
  tetikler        işi yapar       gerektiğinde   bağlama girer      otomatik çalışır
                                  yüklenir
```

| Parça | Kim tetikler? | Ne zaman? |
|---|---|---|
| **Komut** (`commands/*.md`) | Siz, `/komut` yazarak | İstediğiniz an |
| **Ajan** (`agents/*.md`) | Komut veya Claude kendisi | Karmaşık/uzmanlık gerektiren iş |
| **Skill** (`skills/*/SKILL.md`) | Claude, konu eşleşince | Görev bir skill'in alanına girince |
| **Kural** (`rules/*.md`) | Otomatik | Her oturumda |
| **Hook** (`hooks/hooks.json`) | Claude Code olayları | Araç çağrısı, oturum başı/sonu, compact |

---

## 2. Oturum yaşam döngüsü

```
SessionStart ──► [çalışma: PreToolUse → araç → PostToolUse] ──► Stop (her yanıttan sonra)
     │                         │                                      │
     │                    PreCompact                                  ▼
     │              (context sıkıştırılmadan önce)                SessionEnd
     ▼                                                                │
 Önceki oturum notunu,                                                ▼
 öğrenilmiş skill'leri,                                     Oturum notunu yaz,
 paket yöneticisini yükle                                   öğrenme değerlendirmesi yap
```

Her aşamayı hangi script yönetiyor:

| Olay | Script | Görevi |
|---|---|---|
| `SessionStart` | `session-start.js` | Aynı proje için son oturum notunu, öğrenilmiş skill'leri ve paket yöneticisini bağlama ekler |
| `PreToolUse` (Bash) | `pre-bash.js` | Dev server'ı tmux dışında engeller, push öncesi hatırlatır |
| `PreToolUse` (Write) | `doc-blocker.js` | Gereksiz `.md` dosyalarını engeller |
| `PreToolUse` (Edit/Write) | `suggest-compact.js` | Belli sayıda araç çağrısından sonra `/compact` önerir |
| `PostToolUse` (Bash) | `post-bash.js` | `gh pr create` sonrası PR URL'sini gösterir |
| `PostToolUse` (Edit/Write) | `post-edit.js` | Prettier, `tsc`, console.log uyarısı |
| `PreCompact` | `pre-compact.js` | Compact olayını kaydeder |
| `Stop` | `stop-check.js` | Değişen dosyalarda console.log arar |
| `SessionEnd` | `session-end.js` + `evaluate-session.js` | Oturum notu yazar, öğrenmeye değer mi diye bakar |

---

## 3. Hook akışları

Hook'lar stdin'den JSON alır. Çıkış koduna göre davranış değişir:

| Çıkış | Anlamı |
|---|---|
| `exit 0` | Devam et. İsteğe bağlı olarak `systemMessage` JSON'u basılır |
| `exit 2` | **Araç çağrısını engelle**, stderr Claude'a gösterilir |

### 3.1 `pre-bash.js` — Bash komutu öncesi

```
Claude bir Bash komutu çalıştırmak istiyor
        │
        ├─ "npm run dev" / "pnpm dev" / "yarn dev" / "bun run dev" var mı, tmux yok mu?
        │        └─ EVET → exit 2 (ENGELLE)
        │
        ├─ npm install/test, cargo build, docker, pytest, vitest, playwright… tmux dışında mı?
        │        └─ EVET → "tmux kullanmayı düşün" hatırlatması
        │
        └─ "git push" var mı?
                 └─ EVET → "Push öncesi değişiklikleri gözden geçir" hatırlatması
```

**Örnekler:**

```bash
# ENGELLENİR (exit 2):
npm run dev

# İZİN VERİLİR (tmux içinde):
tmux new-session -d -s dev "npm run dev"
tmux attach -t dev

# İZİN VERİLİR, hatırlatma gelir:
pnpm test
# → [Hook] Consider running in tmux for session persistence

# İZİN VERİLİR, hatırlatma gelir:
git push -u origin fix/hooks
# → [Hook] Review changes before push
```

### 3.2 `doc-blocker.js` — Yeni `.md` dosyası engeli

Yalnızca **yeni** `.md` dosyalarını engeller. Var olan dosyayı yeniden yazmak serbesttir.

İzin verilen adlar: `README`, `CLAUDE`, `AGENTS`, `CONTRIBUTING`, `CHANGELOG`, `LICENSE`, `SKILL`.
İzin verilen klasörler: `.claude`, `docs`, `skills`, `commands`, `agents`, `rules`, `contexts`, `session-notes`.

```text
notlar.md                    → ENGELLENİR (kökte, serbest ad değil)
src/todo.md                  → ENGELLENİR
README.md                    → izinli (serbest ad)
docs/AKIS.md                 → izinli (docs/ klasörü)
skills/yeni-skill/SKILL.md   → izinli
```

Engellenirse Claude'a şu yönde mesaj gider: dokümanı mevcut bir dosyada ya da `docs/` altında topla.

### 3.3 `post-edit.js` — Dosya düzenlendikten sonra

Yalnızca JS/TS dosyalarında çalışır (zaman aşımı 120 sn). Araçları **indirmez**; sadece projede kurulu olanı kullanır (`npx --no`).

```
Dosya düzenlendi (örn. src/api/user.ts)
        │
        ├─ 1) Prettier ile biçimlendir
        ├─ 2) .ts/.tsx ise: en yakın tsconfig.json'u bul → tsc çalıştır
        │      └─ sadece DÜZENLENEN dosyanın hatalarını raporla
        └─ 3) console.log varsa uyar
                 │
                 ▼
        Bulgular Claude'a ek bağlam olarak döner → Claude hemen düzeltir
```

**Örnek çıktı:**

```text
[Hook] src/api/user.ts:42 - error TS2322: Type 'string' is not assignable to type 'number'
[Hook] WARNING: console.log found in src/api/user.ts
```

### 3.4 `post-bash.js` — PR oluşturma sonrası

```bash
gh pr create --title "fix: hook'ları Node.js'e taşı" --body "..."
```

Çıktıdaki `https://github.com/<owner>/<repo>/pull/<no>` yakalanır ve şu mesaj gösterilir:

```text
[Hook] PR created: https://github.com/klkn/everything-claude-code/pull/12
[Hook] To review: gh pr review 12 --repo klkn/everything-claude-code
```

### 3.5 `stop-check.js` — Her yanıttan sonra

```
Claude yanıtı bitirdi
   └─ git diff --name-only HEAD  →  .ts/.tsx/.js/.jsx dosyaları
          └─ içinde "console.log" geçen var mı?
                 └─ EVET → "[Hook] WARNING: console.log found in <dosya>"
```

Git deposu değilse sessizce çıkar.

---

## 4. Geliştirme akışı

Önerilen standart akış (kurallar `rules/git-workflow.md` içinde):

```
 /plan ──► onay ──► /tdd ──► /code-review ──► /verify ──► commit ──► PR
   │                  │           │               │
 planner          tdd-guide   code-reviewer    build+tip+lint+test
 ajanı             ajanı      (+security-       +console.log+git durumu
                               reviewer)
```

### Adım 1 — `/plan`

```text
Siz:    /plan Piyasalar sonuçlandığında kullanıcılara gerçek zamanlı bildirim ekle

planner ajanı:
  ## Gereksinimlerin Yeniden İfadesi
  - İzlenen piyasa çözülünce bildirim gönder
  ## Fazlar
  1. Veri modeli (notifications tablosu)
  2. WebSocket kanalı
  3. UI bileşeni
  ## Riskler
  - Yüksek bağlantı sayısında ölçekleme
  Karmaşıklık: ORTA

  Devam edeyim mi? (evet / değiştir / hayır)
```

> `/plan` **onayınızı bekler**. Siz "evet" demeden kod yazılmaz.

### Adım 2 — `/tdd`

```
RED       → Önce başarısız test yaz       ✗ 3 test başarısız
GREEN     → Testi geçirecek minimum kod   ✓ 3 test geçti
REFACTOR  → Temizle, testler yeşil kalsın ✓
KONTROL   → Kapsam %80 ve üzeri mi?
```

**Örnek:**

```typescript
// 1) RED — önce test
it('piyasa çözülünce abonelere bildirim gönderir', async () => {
  const sent = await notifyMarketResolved(market, [user])
  expect(sent).toHaveLength(1)
})
// Çalıştır → FAIL (notifyMarketResolved henüz yok)

// 2) GREEN — minimum uygulama
export async function notifyMarketResolved(market: Market, users: User[]) {
  return users.map(user => ({ userId: user.id, marketId: market.id }))
}
// Çalıştır → PASS

// 3) REFACTOR — gerçek gönderim, hata yönetimi, tip güvenliği ekle; testler hâlâ yeşil
```

Hata düzeltirken de aynı döngü geçerli: önce hatayı yeniden üreten test yazılır.

### Adım 3 — `/code-review`

`git diff --name-only HEAD` ile değişen dosyalar taranır:

| Seviye | Örnekler |
|---|---|
| **CRITICAL** | Sabit yazılmış API anahtarı, SQL injection, XSS, eksik girdi doğrulama |
| **HIGH** | 50 satırı aşan fonksiyon, 800 satırı aşan dosya, 4+ iç içe seviye, eksik hata yönetimi, console.log |
| **MEDIUM** | Mutasyon (immutable yerine), yeni kod için eksik test, erişilebilirlik |

CRITICAL veya HIGH bulgu varsa **commit engellenir**.

### Adım 4 — `/verify`

Sırayla çalışır, ilk başarısızlıkta durur:

```
1. Build      2. Tip kontrolü   3. Lint
4. Test       5. console.log    6. Git durumu

VERIFICATION: PASS
Build:  OK   Types: OK   Lint: OK   Tests: 42/42 (%86 kapsam)
```

### Adım 5 — Commit ve PR

Commit biçimi: `<type>: <açıklama>` (feat, fix, refactor, docs, test, chore, perf, ci).

```bash
git add scripts/hooks/doc-blocker.js tests/hooks/hooks.test.js
git commit -m "feat: add doc-blocker hook"
git push -u origin fix/hooks      # pre-bash.js: "Review changes before push"
gh pr create --title "..." --body "..."   # post-bash.js: PR URL'sini gösterir
```

---

## 5. Komut ve ajan eşleşmeleri

| Komut | Çağırdığı ajan | Ne yapar |
|---|---|---|
| `/plan` | planner | Gereksinim, risk, faz planı; onay bekler |
| `/tdd` | tdd-guide | RED → GREEN → REFACTOR, %80+ kapsam |
| `/code-review` | code-reviewer | Güvenlik ve kalite taraması |
| `/e2e` | e2e-runner | Playwright ile uçtan uca test, ekran görüntüsü/video/trace |
| `/build-fix` | build-error-resolver | Derleme/tip hatalarını tek tek, küçük farklarla düzeltir |
| `/refactor-clean` | refactor-cleaner | Ölü kod temizliği (knip, depcheck, ts-prune) |
| `/update-docs` | doc-updater | Dokümanları günceller |
| `/update-codemaps` | doc-updater | `docs/CODEMAPS/*` üretir |
| `/test-coverage` | — | Kapsam raporu |
| `/verify` | — | Build + tip + lint + test + console.log + git durumu |
| `/checkpoint` | — | Doğrulanmış durum noktası oluşturur/karşılaştırır |
| `/learn` | — | Oturumdan yeniden kullanılabilir desen çıkarır |
| `/orchestrate` | birden çok | Ajanları zincirler (bölüm 6) |
| `/setup-pm` | — | Paket yöneticisi tercihini ayarlar |
| `/eval` | — | Değerlendirme akışı (eval-harness skill'i) |

Ek ajanlar: **architect** (mimari kararlar) ve **security-reviewer** (güvenlik analizi). Bunlar çoğunlukla `/orchestrate` zincirlerinde veya Claude'un kendi kararıyla devreye girer.

### `/build-fix` örneği

```text
npm run build  →  7 hata

Hata 1/7  src/lib/market.ts:18  TS2345
  Bağlam (öncesi/sonrası 5 satır) …
  Sorun : string beklenen yerde number geçilmiş
  Düzeltme uygulandı → build tekrar çalıştı → hata çözüldü ✓

Dur: düzeltme yeni hata üretirse, aynı hata 3 denemede çözülmezse veya siz isterseniz.
Her seferinde yalnızca bir hata düzeltilir.
```

### `/checkpoint` örneği

```text
/checkpoint create auth-bitti
  → /verify quick çalışır → git stash/commit → .claude/checkpoints.log'a satır eklenir
    2026-10-06-17:20 | auth-bitti | 432485b

/checkpoint verify auth-bitti
  CHECKPOINT COMPARISON: auth-bitti
  Files changed: 6
  Tests: +4 passed / -0 failed
  Coverage: +3% / -0%
  Build: PASS

/checkpoint list
```

---

## 6. Orkestrasyon akışları

`/orchestrate <tür> <görev>` ajanları sırayla çalıştırır. Her ajanın çıktısı bir **devir belgesi** olarak sonrakine geçer, sonda tek rapor üretilir.

| Tür | Zincir |
|---|---|
| `feature` | planner → tdd-guide → code-reviewer → security-reviewer |
| `bugfix` | explorer → tdd-guide → code-reviewer |
| `refactor` | architect → code-reviewer → tdd-guide |
| `security` | security-reviewer → code-reviewer → architect |

```text
/orchestrate feature "JWT ile kullanıcı girişi ekle"

 planner ──► plan + riskler
    └─► tdd-guide ──► testler + uygulama
           └─► code-reviewer ──► kalite bulguları
                  └─► security-reviewer ──► güvenlik bulguları
                         └─► Nihai rapor
```

**Paralel çalıştırma:** Birbirinden bağımsız işler (örn. auth.ts güvenlik analizi, cache performans incelemesi, utils.ts tip kontrolü) aynı anda ayrı ajanlara verilmelidir. Sırayla çalıştırmak gereksiz zaman kaybıdır.

---

## 7. Hafıza ve sürekli öğrenme akışı

Oturumlar arası bilgi dosya tabanlı taşınır:

```
 Oturum 1                                         Oturum 2 (aynı proje)
 ────────                                         ─────────────────────
 çalışma ──► SessionEnd                           SessionStart
               │                                      │
               ▼                                      ▼
   ~/.claude/session-notes/                  Son 7 günün notlarına bak,
   <tarih>-<kısa-id>.tmp          ─────►     **Project:** yolu aynı olan en
   • Project: <cwd>                          yeniyi bağlama ekle (en fazla 3000 karakter)
   • transcript yolu                         + öğrenilmiş skill'ler
   • son kullanıcı istekleri                 + paket yöneticisi
   • öğrenmeye değer mi?
   • "Notes for Next Session"
```

**Önemli:** Notun yalnızca `<!-- auto:start -->` ile `<!-- auto:end -->` arasındaki kısmı yeniden üretilir. "Notes for Next Session" altına elle yazdıklarınız korunur.

```markdown
<!-- auto:start -->
**Project:** /Users/klkn/Documents/git/everything-claude-code
**Last requests:** hook'ları Node.js'e taşı; testleri güncelle
<!-- auto:end -->

## Notes for Next Session
- stop-check.js için Windows yolu testi eksik   ← elle yazdınız, silinmez
```

### Sürekli öğrenme (`continuous-learning`)

1. `session-end.js`, `evaluate-session.js`'i çağırır.
2. Oturum yeterince uzunsa (varsayılan **10+ kullanıcı mesajı**, `skills/continuous-learning/config.json` ile değişir) not "öğrenmeye değer" diye işaretlenir.
3. Sonraki oturumda bu bilgi yüzeye çıkar. Siz `/learn` çalıştırınca desen şuraya yazılır:

```text
~/.claude/skills/learned/<desen-adi>.md
  • Problem  • Çözüm  • Örnek  • Ne zaman kullanılır
```

**`/learn` ile neler çıkarılır:** hata çözüm kalıpları, hata ayıklama teknikleri, kütüphane tuhaflıkları için çözümler, projeye özgü kurallar.

---

## 8. Stratejik compact akışı

Otomatik compact rastgele bir anda, çoğu zaman görevin ortasında olur. Bunun yerine `suggest-compact.js` araç çağrılarını sayar ve eşiğe gelince mantıklı bir noktada **elle** compact önerir.

```
Edit/Write çağrıları ──► sayaç (geçici dosya, oturuma özel)
                              │
              eşik doldu (varsayılan 50, COMPACT_THRESHOLD ile değişir)
                              ▼
                  "Mantıklı bir noktaysa /compact düşün"
```

**Ne zaman compact yapmalı:**

| Durum | Compact? |
|---|---|
| Araştırma/keşif bitti, uygulamaya geçilecek | ✅ Evet |
| Bir kilometre taşı tamamlandı, sıradaki başlıyor | ✅ Evet |
| Bir hatayı ortasında ayıklıyorsunuz | ❌ Hayır |
| Testler yarım, uygulama yarım | ❌ Hayır |

Compact öncesi `pre-compact.js` olayı `compaction-log.txt`'e yazar ve oturum notuna işler.

```bash
# Eşiği değiştirmek için:
export COMPACT_THRESHOLD=80
```

---

## 9. Uçtan uca örnek senaryo

**Hedef:** Projeye `/api/health` uç noktası eklemek.

```text
09:00  claude başlat
       └ SessionStart: dünkü not yüklendi, paket yöneticisi: bun

09:02  /plan /api/health uç noktası ekle
       └ planner: 3 faz, risk: düşük → "evet" dedim

09:05  /tdd
       └ RED:   health.test.ts yazıldı → FAIL
         GREEN: health.ts yazıldı       → PASS
         └ post-edit: Prettier uyguladı, tsc temiz
         └ post-edit: "console.log found in health.ts" → Claude sildi

09:20  Claude "bun run dev" çalıştırmak istedi
       └ pre-bash: ENGELLENDİ (tmux yok)
       └ Claude: tmux new-session -d -s dev "bun run dev"  → izinli

09:30  /code-review
       └ HIGH bulgu yok, 1 MEDIUM (JSDoc eksik) → düzeltildi

09:35  /verify
       └ VERIFICATION: PASS  (%84 kapsam)

09:40  git commit -m "feat: add health endpoint"
       git push -u origin feat/health
       └ pre-bash: "Review changes before push"
       gh pr create …
       └ post-bash: PR URL ve inceleme komutu gösterildi

09:45  Oturumu kapat
       └ SessionEnd: not yazıldı, oturum "öğrenmeye değer" işaretlendi
       └ Sonraki oturumda: /learn ile desen çıkarılabilir
```

---

## 10. Sorun giderme

| Belirti | Olası neden | Çözüm |
|---|---|---|
| `npm run dev` engelleniyor | `pre-bash.js` tmux zorunlu kılıyor | `tmux new-session -d -s dev "npm run dev"` kullanın |
| Yeni `.md` dosyası oluşturulamıyor | `doc-blocker.js` | Dosyayı `docs/` altına koyun veya mevcut bir dokümana ekleyin |
| `post-edit` tip hatası göstermiyor | Projede `tsconfig.json` veya yerel `tsc` yok | Yerel olarak `typescript` kurun; hook indirme yapmaz |
| Prettier çalışmıyor | Yerel kurulu değil | `bun add -d prettier` |
| Önceki oturum notu yüklenmiyor | Not 7 günden eski veya `Project:` yolu farklı | `~/.claude/session-notes/` içindeki `*.tmp` dosyalarını kontrol edin |
| Çok sık compact önerisi geliyor | Eşik düşük | `COMPACT_THRESHOLD` değerini artırın |
| Hook hiç çalışmıyor | `${CLAUDE_PLUGIN_ROOT}` yanlış veya `node` PATH'te yok | `node --version` ve eklenti kurulumunu kontrol edin |
| Paket yöneticisi yanlış seçiliyor | Öncelik sırası | Sıra: `CLAUDE_PACKAGE_MANAGER` ortam değişkeni → `.claude/package-manager.json` → `package.json` `packageManager` → lock dosyası. `/setup-pm` ile ayarlayın |

### Hook testleri

```bash
node tests/run-all.js
```

Bu komut `tests/hooks/` ve `tests/lib/` altındaki testlerin hepsini çalıştırır.
