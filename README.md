# Everything Claude Code

**🌐 Language / Dil:** [English](#table-of-contents) · [Türkçe](#türkçe-kullanım-kılavuzu)

[![Stars](https://img.shields.io/github/stars/affaan-m/everything-claude-code?style=flat)](https://github.com/affaan-m/everything-claude-code/stargazers)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Shell](https://img.shields.io/badge/-Shell-4EAA25?logo=gnu-bash&logoColor=white)
![TypeScript](https://img.shields.io/badge/-TypeScript-3178C6?logo=typescript&logoColor=white)
![Markdown](https://img.shields.io/badge/-Markdown-000000?logo=markdown&logoColor=white)

**The complete collection of Claude Code configs from an Anthropic hackathon winner.**

Production-ready agents, skills, hooks, commands, rules, and MCP configurations evolved over 10+ months of intensive daily use building real products.

---

## Table of Contents

- [The Guides](#the-guides)
- [Cross-Platform Support](#cross-platform-support)
- [What's Inside](#whats-inside)
- [Installation](#installation)
- [Key Concepts](#key-concepts)
- [Running Tests](#running-tests)
- [Contributing](#contributing)
- [Background](#background)
- [Important Notes](#important-notes)
- [Türkçe Kullanım Kılavuzu](#türkçe-kullanım-kılavuzu)
- [Star History](#star-history)
- [Links](#links)
- [License](#license)

---

## The Guides

This repo is the raw code only. The guides explain everything.

<table>
<tr>
<td width="50%">
<a href="https://x.com/affaanmustafa/status/2012378465664745795">
<img src="https://github.com/user-attachments/assets/1a471488-59cc-425b-8345-5245c7efbcef" alt="The Shorthand Guide to Everything Claude Code" />
</a>
</td>
<td width="50%">
<a href="https://x.com/affaanmustafa/status/2014040193557471352">
<img src="https://github.com/user-attachments/assets/c9ca43bc-b149-427f-b551-af6840c368f0" alt="The Longform Guide to Everything Claude Code" />
</a>
</td>
</tr>
<tr>
<td align="center"><b>Shorthand Guide</b><br/>Setup, foundations, philosophy. <b>Read this first.</b></td>
<td align="center"><b>Longform Guide</b><br/>Token optimization, memory persistence, evals, parallelization.</td>
</tr>
</table>

| Topic | What You'll Learn |
|-------|-------------------|
| Token Optimization | Model selection, system prompt slimming, background processes |
| Memory Persistence | Hooks that save/load context across sessions automatically |
| Continuous Learning | Auto-extract patterns from sessions into reusable skills |
| Verification Loops | Checkpoint vs continuous evals, grader types, pass@k metrics |
| Parallelization | Git worktrees, cascade method, when to scale instances |
| Subagent Orchestration | The context problem, iterative retrieval pattern |

---

## Cross-Platform Support

This plugin now fully supports **Windows, macOS, and Linux**. All hooks and scripts have been rewritten in Node.js for maximum compatibility.

### Package Manager Detection

The plugin automatically detects your preferred package manager (npm, pnpm, yarn, or bun) with the following priority:

1. **Environment variable**: `CLAUDE_PACKAGE_MANAGER`
2. **Project config**: `.claude/package-manager.json`
3. **package.json**: `packageManager` field
4. **Lock file**: Detection from package-lock.json, yarn.lock, pnpm-lock.yaml, or bun.lockb
5. **Global config**: `~/.claude/package-manager.json`
6. **Fallback**: First available package manager

To set your preferred package manager:

```bash
# Via environment variable
export CLAUDE_PACKAGE_MANAGER=pnpm

# Via global config
node scripts/setup-package-manager.js --global pnpm

# Via project config
node scripts/setup-package-manager.js --project bun

# Detect current setting
node scripts/setup-package-manager.js --detect
```

Or use the `/setup-pm` command in Claude Code.

---

## What's Inside

This repo is a **Claude Code plugin** - install it directly or copy components manually.

```
everything-claude-code/
|-- .claude-plugin/   # Plugin and marketplace manifests
|   |-- plugin.json         # Plugin metadata and component paths
|   |-- marketplace.json    # Marketplace catalog for /plugin marketplace add
|
|-- agents/           # Specialized subagents for delegation
|   |-- planner.md           # Feature implementation planning
|   |-- architect.md         # System design decisions
|   |-- tdd-guide.md         # Test-driven development
|   |-- code-reviewer.md     # Quality and security review
|   |-- security-reviewer.md # Vulnerability analysis
|   |-- build-error-resolver.md
|   |-- e2e-runner.md        # Playwright E2E testing
|   |-- refactor-cleaner.md  # Dead code cleanup
|   |-- doc-updater.md       # Documentation sync
|
|-- skills/           # Workflow definitions and domain knowledge
|   |-- coding-standards/           # Language best practices
|   |-- backend-patterns/           # API, database, caching patterns
|   |-- frontend-patterns/          # React, Next.js patterns
|   |-- continuous-learning/        # Auto-extract patterns from sessions (Longform Guide)
|   |-- strategic-compact/          # Manual compaction suggestions (Longform Guide)
|   |-- tdd-workflow/               # TDD methodology
|   |-- security-review/            # Security checklist
|   |-- eval-harness/               # Verification loop evaluation (Longform Guide)
|   |-- verification-loop/          # Continuous verification (Longform Guide)
|
|-- commands/         # Slash commands for quick execution
|   |-- tdd.md              # /tdd - Test-driven development
|   |-- plan.md             # /plan - Implementation planning
|   |-- e2e.md              # /e2e - E2E test generation
|   |-- code-review.md      # /code-review - Quality review
|   |-- build-fix.md        # /build-fix - Fix build errors
|   |-- refactor-clean.md   # /refactor-clean - Dead code removal
|   |-- learn.md            # /learn - Extract patterns mid-session (Longform Guide)
|   |-- checkpoint.md       # /checkpoint - Save verification state (Longform Guide)
|   |-- verify.md           # /verify - Run verification loop (Longform Guide)
|   |-- setup-pm.md         # /setup-pm - Configure package manager (NEW)
|   |-- new-agent.md        # /new-agent, /new-skill, /new-command - Generate agents, skills and commands
|
|-- sdk/              # Agent SDK code: local agent API, CLI client, agent/skill/command generator,
|                     # management web console (opt-in sandboxed shell), MCP bridge (see sdk/README.md)
|
|-- rules/            # Always-follow guidelines (copy to ~/.claude/rules/)
|   |-- security.md         # Mandatory security checks
|   |-- coding-style.md     # Immutability, file organization
|   |-- testing.md          # TDD, 80% coverage requirement
|   |-- git-workflow.md     # Commit format, PR process
|   |-- agents.md           # When to delegate to subagents
|   |-- performance.md      # Model selection, context management
|
|-- hooks/            # Trigger-based automations
|   |-- hooks.json                # All hooks config (PreToolUse, PostToolUse, Stop, etc.)
|   |-- memory-persistence/       # Session lifecycle hooks (Longform Guide)
|   |-- strategic-compact/        # Compaction suggestions (Longform Guide)
|
|-- scripts/          # Cross-platform Node.js scripts (NEW)
|   |-- lib/                     # Shared utilities
|   |   |-- utils.js             # Cross-platform file/path/system utilities
|   |   |-- package-manager.js   # Package manager detection and selection
|   |-- hooks/                   # Hook implementations
|   |   |-- session-start.js     # Load context on session start
|   |   |-- session-end.js       # Save state on session end
|   |   |-- pre-compact.js       # Pre-compaction state saving
|   |   |-- suggest-compact.js   # Strategic compaction suggestions
|   |   |-- evaluate-session.js  # Extract patterns from sessions
|   |   |-- pre-bash.js          # Dev server/tmux/git push guards
|   |   |-- doc-blocker.js       # Block stray .md files
|   |   |-- post-bash.js         # PR URL after gh pr create
|   |   |-- post-edit.js         # Prettier, tsc, console.log checks
|   |   |-- stop-check.js        # console.log audit after each response
|   |-- setup-package-manager.js # Interactive PM setup
|
|-- tests/            # Test suite (NEW)
|   |-- lib/                     # Library tests
|   |-- hooks/                   # Hook tests
|   |-- run-all.js               # Run all tests
|
|-- contexts/         # Dynamic system prompt injection contexts (Longform Guide)
|   |-- dev.md              # Development mode context
|   |-- review.md           # Code review mode context
|   |-- research.md         # Research/exploration mode context
|
|-- examples/         # Example configurations and sessions
|   |-- CLAUDE.md           # Example project-level config
|   |-- user-CLAUDE.md      # Example user-level config
|
|-- mcp-configs/      # MCP server configurations
|   |-- mcp-servers.json    # GitHub, Supabase, Vercel, Railway, etc.
|
|-- marketplace.json  # Self-hosted marketplace config (for /plugin marketplace add)
```

---

## Installation

### Option 1: Install as Plugin (Recommended)

The easiest way to use this repo - install as a Claude Code plugin:

```bash
# Add this repo as a marketplace
/plugin marketplace add affaan-m/everything-claude-code

# Install the plugin
/plugin install everything-claude-code@everything-claude-code
```

Or add directly to your `~/.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "everything-claude-code": {
      "source": {
        "source": "github",
        "repo": "affaan-m/everything-claude-code"
      }
    }
  },
  "enabledPlugins": {
    "everything-claude-code@everything-claude-code": true
  }
}
```

This gives you instant access to all commands, agents, skills, and hooks.

---

### Option 2: Manual Installation

If you prefer manual control over what's installed:

```bash
# Clone the repo
git clone https://github.com/affaan-m/everything-claude-code.git

# Copy agents to your Claude config
cp everything-claude-code/agents/*.md ~/.claude/agents/

# Copy rules
cp everything-claude-code/rules/*.md ~/.claude/rules/

# Copy commands
cp everything-claude-code/commands/*.md ~/.claude/commands/

# Copy skills
cp -r everything-claude-code/skills/* ~/.claude/skills/
```

#### Add hooks to settings.json

Copy the hooks from `hooks/hooks.json` to your `~/.claude/settings.json`.

#### Configure MCPs

Copy desired MCP servers from `mcp-configs/mcp-servers.json` to your `~/.claude.json`.

**Important:** Replace `YOUR_*_HERE` placeholders with your actual API keys.

---

## Key Concepts

### Agents

Subagents handle delegated tasks with limited scope. Example:

```markdown
---
name: code-reviewer
description: Reviews code for quality, security, and maintainability
tools: Read, Grep, Glob, Bash
model: opus
---

You are a senior code reviewer...
```

### Skills

Skills are workflow definitions invoked by commands or agents:

```markdown
# TDD Workflow

1. Define interfaces first
2. Write failing tests (RED)
3. Implement minimal code (GREEN)
4. Refactor (IMPROVE)
5. Verify 80%+ coverage
```

### Hooks

Hooks fire on tool events. Example - warn about console.log:

```json
{
  "matcher": "tool == \"Edit\" && tool_input.file_path matches \"\\\\.(ts|tsx|js|jsx)$\"",
  "hooks": [{
    "type": "command",
    "command": "#!/bin/bash\ngrep -n 'console\\.log' \"$file_path\" && echo '[Hook] Remove console.log' >&2"
  }]
}
```

### Rules

Rules are always-follow guidelines. Keep them modular:

```
~/.claude/rules/
  security.md      # No hardcoded secrets
  coding-style.md  # Immutability, file limits
  testing.md       # TDD, coverage requirements
```

---

## Running Tests

The plugin includes a comprehensive test suite:

```bash
# Run all tests (SDK suite first, then the hook and utils tests)
npm test

# Hook and utils tests only
node tests/run-all.js

# Run individual test files
node tests/lib/utils.test.js
node tests/lib/package-manager.test.js
node tests/hooks/hooks.test.js
```

---

## Contributing

**Contributions are welcome and encouraged.**

This repo is meant to be a community resource. If you have:
- Useful agents or skills
- Clever hooks
- Better MCP configurations
- Improved rules

Please contribute! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

### Ideas for Contributions

- Language-specific skills (Python, Go, Rust patterns)
- Framework-specific configs (Django, Rails, Laravel)
- DevOps agents (Kubernetes, Terraform, AWS)
- Testing strategies (different frameworks)
- Domain-specific knowledge (ML, data engineering, mobile)

---

## Background

I've been using Claude Code since the experimental rollout. Won the Anthropic x Forum Ventures hackathon in Sep 2025 building [zenith.chat](https://zenith.chat) with [@DRodriguezFX](https://x.com/DRodriguezFX) - entirely using Claude Code.

These configs are battle-tested across multiple production applications.

---

## Important Notes

### Context Window Management

**Critical:** Don't enable all MCPs at once. Your 200k context window can shrink to 70k with too many tools enabled.

Rule of thumb:
- Have 20-30 MCPs configured
- Keep under 10 enabled per project
- Under 80 tools active

Use `disabledMcpServers` in project config to disable unused ones.

### Customization

These configs work for my workflow. You should:
1. Start with what resonates
2. Modify for your stack
3. Remove what you don't use
4. Add your own patterns

---

## Türkçe Kullanım Kılavuzu

Bu bölüm repoyu **kurmayı, ilk kez kullanmayı ve günlük işlerde verimli çalışmayı** Türkçe anlatır. Oturumun baştan sona nasıl aktığını örneklerle görmek için: [WORKFLOW.tr.md](WORKFLOW.tr.md). Ajan, skill ve komut üretici ile yerel ajan API'si için: [sdk/README.md](sdk/README.md) (İngilizce).

**İçindekiler**

1. [Gereksinimler](#gereksinimler)
2. [Kurulum](#kurulum)
3. [Kurulumu doğrulama](#kurulumu-doğrulama)
4. [10 dakikada başlangıç](#10-dakikada-başlangıç)
5. [Hangi durumda hangi komut?](#hangi-durumda-hangi-komut)
6. [Ajanlar](#ajanlar)
7. [Ajan, skill ve komut üretici](#ajan-skill-ve-komut-üretici)
8. [Hook'lar: otomatik olanlar](#hooklar-otomatik-olanlar)
9. [SDK ve yerel ajan API'si](#sdk-ve-yerel-ajan-apisi)
10. [MCP sunucuları](#mcp-sunucuları)
11. [Özelleştirme](#özelleştirme)
12. [Sık karşılaşılan sorunlar](#sık-karşılaşılan-sorunlar)

### Gereksinimler

| Gereksinim | Neden | Kontrol |
|---|---|---|
| Claude Code | Eklenti burada çalışır | `claude --version` |
| Node.js 18+ | Hook script'leri Node.js ile yazıldı | `node --version` |
| Node.js 22.9+ (yalnızca `sdk/` için) | SDK, yerel API, istemci ve üretici | `node --version` |
| Git | `stop-check`, `/code-review`, `/checkpoint` kullanır | `git --version` |
| tmux (önerilir) | Dev server komutları tmux dışında engellenir | `tmux -V` |
| GitHub CLI `gh` (isteğe bağlı) | PR akışı için | `gh --version` |

Prettier ve TypeScript hook'ları **projenizdeki yerel kurulumu** kullanır, kendisi indirmez:

```bash
bun add -d prettier typescript     # veya npm i -D / pnpm add -D / yarn add -D
```

### Kurulum

**Eklenti olarak (önerilen).** Claude Code içinde:

```text
/plugin marketplace add affaan-m/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

Ardından Claude Code'u yeniden başlatın. Eklenti komutları, ajanları, skill'leri ve hook'ları getirir. **Kurallar (`rules/`) otomatik yüklenmez**, elle kopyalayın:

```bash
mkdir -p ~/.claude/rules
cp rules/*.md ~/.claude/rules/
```

**Yerel klonu denemek için:**

```bash
git clone https://github.com/affaan-m/everything-claude-code.git
cd everything-claude-code
node tests/run-all.js        # her şey yeşil mi?
```

```text
/plugin marketplace add /tam/yol/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

**Elle kurulum** (parça seçmek için): yukarıdaki [Option 2](#option-2-manual-installation) adımlarını izleyin. Hook'ları elle kurarken `hooks/hooks.json` içindeki `${CLAUDE_PLUGIN_ROOT}` ifadesini repo klasörünün **mutlak yolu** ile değiştirin.

> **Dikkat:** Eklentiyi ve elle kurulumu birlikte yaparsanız komutlar ve hook'lar **iki kez** çalışır. Birini seçin.

### Kurulumu doğrulama

```text
/help       → /plan, /tdd, /verify gibi komutlar listede mi?
/plugin     → everything-claude-code "enabled" mı?
/agents     → planner, tdd-guide, code-reviewer görünüyor mu?
```

Hook'u denemek için Claude'dan `npm run dev` çalıştırmasını isteyin. Şu mesajı görmelisiniz: `[Hook] BLOCKED: Dev server must run in tmux for log access`.

### 10 dakikada başlangıç

Bir proje klasöründe `claude` başlatın:

```text
/setup-pm                                          # paket yöneticinizi tanıtın (bir kez)
/plan Profil sayfasına avatar yükleme ekle         # plan çıkarır, "evet" demeden kod yazmaz
/tdd                                               # önce test, sonra kod
/code-review                                       # güvenlik ve kalite incelemesi
/verify                                            # build + tip + lint + test + console.log
```

```bash
git commit -m "feat: add avatar upload"
```

### Hangi durumda hangi komut?

| Durum | Akış |
|---|---|
| Yeni özellik | `/plan` → `/tdd` → `/code-review` → `/verify` |
| Hata düzeltme | `/tdd` (önce hatayı yeniden üreten test) → `/verify` |
| Derleme kırıldı | `/build-fix` |
| Büyük refaktör | `/checkpoint create` → `/refactor-clean` → `/checkpoint verify` |
| Çok adımlı iş | `/orchestrate feature "JWT girişi ekle"` |
| Zor bir sorunu çözdünüz | `/learn` |
| Yeni ajan, skill veya komut tasarlamak | `/new-agent`, `/new-skill`, `/new-command` ([üretici](#ajan-skill-ve-komut-üretici)) |

| Komut | Ne yapar |
|---|---|
| `/plan` | Gereksinimi yeniden ifade eder, risk ve faz planı çıkarır, onay bekler |
| `/tdd` | RED → GREEN → REFACTOR, %80+ kapsam |
| `/code-review` | Değişen dosyalarda CRITICAL/HIGH/MEDIUM bulgular; CRITICAL veya HIGH varsa commit'i durdurur |
| `/verify` | Build, tip, lint, test, console.log ve git durumunu sırayla kontrol eder |
| `/build-fix` | Derleme hatalarını tek tek, küçük değişikliklerle çözer |
| `/e2e` | Playwright ile uçtan uca test |
| `/checkpoint` | `create`, `verify`, `list` ile durum noktaları |
| `/orchestrate` | `feature`, `bugfix`, `refactor`, `security` ajan zincirleri |
| `/learn` | Oturumdan yeniden kullanılabilir desen çıkarır (`~/.claude/skills/learned/`) |
| `/new-agent`, `/new-skill`, `/new-command` | Görüşme yapar, önizleme gösterir, onayınızla yeni ajan, skill veya komut dosyası oluşturur |
| `/refactor-clean`, `/test-coverage`, `/update-docs`, `/update-codemaps`, `/setup-pm`, `/eval` | Ölü kod temizliği, kapsam raporu, doküman ve kod haritası, paket yöneticisi, değerlendirme |

### Ajanlar

Ajan, tek bir işte uzmanlaşmış yardımcıdır. Ana Claude işi ona devreder, ajan **temiz bir bağlamla** çalışır ve yalnızca sonucu geri bildirir. Böylece uzun araştırmalar ana sohbetinizi şişirmez. Ajanlar `agents/` klasöründedir; her biri `name`, `description`, `tools` ve `model` ön yazısı taşıyan bir Markdown dosyasıdır. Hepsi `opus` modelini kullanır.

#### Nasıl çağrılır?

| Yol | Örnek | Ne zaman |
|---|---|---|
| Normal cümle | `"Yazdığım login koduna güvenlik açısından bak"` | En kolayı: Claude uygun ajanı `description` alanına bakarak kendisi seçer |
| Ajanı adıyla isteme | `"code-reviewer ajanıyla son değişiklikleri incele"` | Hangi ajanın çalışacağını kesin belirtmek istediğinizde |
| Slash komutu | `/plan`, `/tdd`, `/e2e` | Ajanı hazır bir akışla çalıştırır (aşağıdaki tabloda hangi komutun hangi ajanı çağırdığı yazıyor) |
| Paralel | `"Aynı anda: (1) security-reviewer auth.ts'i, (2) code-reviewer utils.ts'i incele"` | Birbirinden bağımsız işleri aynı anda yaptırmak için |
| Zincir | `/orchestrate feature "JWT girişi ekle"` | Ajanları sırayla çalıştırır, her biri sonucunu sonrakine devreder |

> **İpucu:** Ajan sohbetinizi görmez. İsteğinize dosya adını, sorunu ve beklentinizi yazın; "şunu düzelt" yerine "`src/auth.ts` içindeki token doğrulamasını incele, süresi dolmuş token'ları reddediyor mu?" deyin. Küçük, tek dosyalık düzeltmeler için ajana gerek yoktur; doğrudan Claude'a söylemek daha hızlıdır.

#### Hangi ajan hangi işe?

| Ajan | Dosya değiştirebilir mi? | Çağıran komut | Bir cümleyle |
|---|---|---|---|
| `planner` | Hayır (`Read`, `Grep`, `Glob`) | `/plan` | Kod yazmadan önce adım adım uygulama planı çıkarır |
| `architect` | Hayır (`Read`, `Grep`, `Glob`) | yok (doğrudan isteyin) | Sistem tasarımı ve ölçekleme kararlarında artı/eksi karşılaştırır |
| `tdd-guide` | Evet | `/tdd` | Önce test, sonra kod; %80+ kapsam |
| `code-reviewer` | Hayır (`Read`, `Grep`, `Glob`, `Bash`) | yok (doğrudan isteyin) | Değişen kodu kalite ve güvenlik açısından inceler |
| `security-reviewer` | Evet | yok (doğrudan isteyin) | Güvenlik açıklarını ve sızan sırları bulur, düzeltir |
| `build-error-resolver` | Evet | yok (doğrudan isteyin) | Derleme ve tip hatalarını en küçük değişiklikle çözer |
| `e2e-runner` | Evet | `/e2e` | Playwright ile kullanıcı akışı testleri yazar ve çalıştırır |
| `refactor-cleaner` | Evet | yok (doğrudan isteyin) | Ölü ve tekrarlanan kodu güvenle temizler |
| `doc-updater` | Evet | yok (doğrudan isteyin) | Doküman ve kod haritalarını koda göre günceller |

Not: `/code-review`, `/build-fix`, `/refactor-clean`, `/update-docs` ve `/update-codemaps` komutları kendi adımlarını izler; ilgili ajanı kendiliğinden çağırdıklarını varsaymayın, ajanın uzmanlığını istiyorsanız adıyla isteyin.

#### `planner`: planlayıcı

- **Ne yapar:** Gereksinimi yeniden ifade eder, mevcut kodu inceler, işi fazlara ve adımlara böler, bağımlılıkları ve riskleri çıkarır. Plan; Genel Bakış, Gereksinimler, Mimari Değişiklikler, fazlara bölünmüş Uygulama Adımları ve Test Stratejisi başlıklarından oluşur.
- **Ne zaman kullanılır:** Birden çok dosyaya dokunan yeni özellik, mimari değişiklik veya karmaşık refaktör başlamadan önce.
- **Nasıl çağrılır:** `/plan şifre sıfırlama özelliği ekle`. `/plan` komutu, siz "evet" veya "devam" diyene kadar **kod yazmaz**. Değiştirmek istediğiniz adımı söylemeniz yeterlidir ("adım 3'ü atla").
- **Kullanmayın:** Tek satırlık düzeltmeler için.

#### `architect`: mimar

- **Ne yapar:** Mevcut mimariyi inceler, işlevsel ve işlevsel olmayan gereksinimleri (performans, güvenlik, ölçek) toplar, tasarım önerir. Her karar için **artılar, eksiler, alternatifler ve gerekçeli seçim** yazar.
- **Ne zaman kullanılır:** "Bunun için hangi yapıyı seçmeliyiz?" sorularında: yeni servis eklemek, veri modelini değiştirmek, önbellek veya kuyruk eklemek, büyük bir modülü bölmek.
- **Nasıl çağrılır:** `"architect ajanıyla bildirim sistemi için tasarım öner; günde 100 bin kullanıcı bekliyoruz"`. `/orchestrate refactor` ve `/orchestrate security` zincirlerinde de yer alır.
- **Fark:** `planner` "nasıl yapılır" adımlarını verir, `architect` "hangi yaklaşım seçilmeli" sorusunu karara bağlar. Önce `architect`, sonra `planner` kullanmak mantıklı bir sıradır.

#### `tdd-guide`: test önce rehberi

- **Ne yapar:** Önce **başarısız** bir test yazdırır (RED), çalıştırıp başarısız olduğunu doğrular, en az kodla geçirir (GREEN), sonra temizler (REFACTOR) ve kapsamı doğrular. Birim, entegrasyon ve kritik akışlar için E2E testlerini ister; dış bağımlılıklar için mock örnekleri bilir.
- **Ne zaman kullanılır:** Yeni özellik, hata düzeltme ve refaktörde. Hata düzeltmede önce hatayı yeniden üreten bir test yazılır.
- **Nasıl çağrılır:** `/tdd e-posta doğrulama fonksiyonu ekle` veya `"tdd-guide ajanıyla bu hatayı düzelt: ..."`.
- **Kural:** Testi geçirmek için testi değiştirmez; önce uygulamayı düzeltir (testin kendisi yanlışsa istisna).

#### `code-reviewer`: kod inceleyici

- **Ne yapar:** `git diff` ile değişen dosyaları bulur ve inceler. Bulguları önem sırasıyla verir: **CRITICAL** (güvenlik: sabit yazılmış anahtar, injection), **HIGH** (kod kalitesi: büyük fonksiyon, eksik hata yönetimi), **MEDIUM** (performans, en iyi uygulamalar). Her bulguda dosya:satır, sorun ve düzeltme önerisi bulunur.
- **Karar:** CRITICAL veya HIGH yoksa onay; yalnızca MEDIUM varsa dikkatle birleştirilebilir; CRITICAL veya HIGH varsa **engeller**.
- **Ne zaman kullanılır:** Kod yazdıktan veya değiştirdikten hemen sonra, commit öncesinde.
- **Nasıl çağrılır:** `"code-reviewer ajanıyla son değişikliklerimi incele"`. Kod değiştirmez, yalnızca rapor verir.

#### `security-reviewer`: güvenlik uzmanı

- **Ne yapar:** OWASP Top 10 kontrolü yapar; sabit yazılmış sırları (API anahtarı, parola, token), SQL ve komut injection'ı, XSS, SSRF, zayıf kimlik doğrulama ve yetkilendirmeyi, güvenli olmayan kriptoyu ve zafiyetli bağımlılıkları arar (`npm audit`, `eslint-plugin-security`, `trufflehog`, `semgrep` gibi araçları kullanabilir). Bulduklarını düzeltebilir.
- **Ne zaman kullanılır:** Kullanıcı girdisi, giriş/yetkilendirme, API uç noktası, ödeme veya hassas veri işleyen kod yazdıktan sonra; her commit'ten önce.
- **Nasıl çağrılır:** `"security-reviewer ajanıyla src/api/ klasörünü incele"`.
- **Önemli:** Gerçek bir sır sızdırdıysanız önce o sırrı **iptal edip yenileyin**; koddan silmek yetmez, git geçmişinde kalır.

#### `build-error-resolver`: derleme hatası çözücü

- **Ne yapar:** Tüm derleme ve TypeScript hatalarını toplar, tek tek **en küçük değişiklikle** çözer ve her düzeltmeden sonra derlemeyi yeniden çalıştırır. Mimariye, tasarıma veya çalışan koda dokunmaz.
- **Ne zaman kullanılır:** `npm run build` veya `tsc` hata verdiğinde, bağımlılık güncellemesinden sonra tipler bozulduğunda.
- **Nasıl çağrılır:** `"build-error-resolver ajanıyla derleme hatalarını çöz"` veya `/build-fix`.
- **Kullanmayın:** Hatanın nedeni tasarım sorunuysa (o zaman `architect` veya `refactor-cleaner`).

#### `e2e-runner`: uçtan uca test uzmanı

- **Ne yapar:** Playwright ile kritik kullanıcı akışlarını (giriş, arama, ödeme gibi) test eder. Sayfa nesnesi (Page Object) düzeniyle test yazar, ekran görüntüsü, video ve trace toplar, kararsız (flaky) testleri karantinaya alır, HTML ve JUnit raporu üretir.
- **Ne zaman kullanılır:** Para veya veriyle ilgili kritik akışları korumak istediğinizde, arayüz değiştikten sonra testleri güncellerken.
- **Nasıl çağrılır:** `/e2e kullanıcı kayıt akışını test et` veya `"e2e-runner ajanıyla ödeme akışına test yaz"`.
- **Not:** Playwright'ın projede kurulu olması gerekir.

#### `refactor-cleaner`: ölü kod temizleyici

- **Ne yapar:** `knip`, `depcheck` ve `ts-prune` ile kullanılmayan dosya, dışa aktarma, bağımlılık ve tekrarlanan kodu bulur. Her öğeyi risk seviyesine ayırır (**SAFE**, **CAREFUL**, **RISKY**), kategori kategori siler, her adımdan sonra testleri çalıştırır ve silinenleri `DELETION_LOG.md` dosyasına yazar.
- **Ne zaman kullanılır:** Proje şişince, bağımlılıklar birikince, büyük bir özellik bittikten sonra temizlik için.
- **Nasıl çağrılır:** `"refactor-cleaner ajanıyla kullanılmayan kodu temizle"`. Büyük temizlikten önce `/checkpoint create` ile geri dönüş noktası alın.
- **Dikkat:** Dinamik import'lar ve dışarıya açık API'ler yanlışlıkla "kullanılmıyor" görünebilir; RISKY öğeleri elle doğrulayın.

#### `doc-updater`: doküman ve kod haritası

- **Ne yapar:** TypeScript AST'ini (`ts-morph`) ve import/export ilişkilerini analiz ederek `docs/CODEMAPS/` altında kısa mimari haritalar (mimari, ana modüller, veri akışı, dış bağımlılıklar) üretir; README ve kılavuzları koda göre günceller.
- **Ne zaman kullanılır:** Önemli bir özellikten sonra, yeni katılan biri için projeyi özetlemek istediğinizde, dokümanlar koddan sapınca.
- **Nasıl çağrılır:** `"doc-updater ajanıyla kod haritalarını güncelle"`; ilgili komutlar `/update-docs` ve `/update-codemaps`.

#### Hazır akışlar

| Durum | Önerilen sıra |
|---|---|
| Yeni özellik | `planner` → `tdd-guide` → `code-reviewer` → `security-reviewer` (`/orchestrate feature "..."`) |
| Hata düzeltme | önce hatayı yeniden üreten test (`tdd-guide`) → düzeltme → `code-reviewer` |
| Derleme kırıldı | `build-error-resolver` |
| Büyük refaktör | `architect` → `refactor-cleaner` → `code-reviewer` → `tdd-guide` |
| Güvenlik denetimi | `security-reviewer` → `code-reviewer` → `architect` (`/orchestrate security "..."`) |
| Temizlik sonrası | `doc-updater` |

`/orchestrate bugfix` zincirinin ilk adımı olan `explorer` bu klasörde tanımlı bir ajan değildir; o zincirde bu adımı Claude kendisi yürütür.

### Ajan, skill ve komut üretici

Yeni bir ajan, skill veya slash komutunu elle yazmak yerine üreticiyle tasarlayın. Ad, açıklama, araçlar ve model doğrulanır; dosya yalnızca önizlemeyi onaylayınca yazılır.

| Ne | Claude Code içinde | Oluşan dosya |
|---|---|---|
| Ajan | `/new-agent <isteğiniz>` | `agents/<ad>.md` |
| Skill | `/new-skill <isteğiniz>` | `skills/<ad>/SKILL.md` |
| Slash komutu | `/new-command <isteğiniz>` | `commands/<ad>.md` |

Komutlar kısa bir görüşme yapar, **önce önizleme** gösterir, siz onaylayınca kaydeder. Eklenti adıyla tam yazım `/everything-claude-code:new-agent` biçimindedir. Aynı iş terminalden de yapılır:

```bash
npm install                                          # bir kez, repo kökünde
npm run sdk:agent -- new --name sql-reviewer \
  --description "Reviews SQL migrations. Use PROACTIVELY when a migration file changes." \
  --role "a senior database migration reviewer" \
  --step "Read the changed migration" --rule "Never run SQL"     # yalnızca önizleme
npm run sdk:agent -- new ... --write                           # kaydet
npm run sdk:agent -- new --kind skill --ai "güvenli veritabanı migration'ları için bir skill"
npm run sdk:agent -- validate --kind command                   # var olanları denetle
npm run sdk:agent -- list | show <ad>                          # --kind agent|skill|command
npm run sdk:agent -- edit <ad> --model opus --max-turns 12 --write   # yalnızca ön yazı; gövdeye dokunmaz (önce diff gösterir)
npm run sdk:agent -- improve <ad> --ai "kilitler konusunda daha sıkı ol"   # model gövdeyi yeniden yazar; diff önizlemesi
npm run sdk:agent -- new --like <ad> --name <yeni-ad> --description "..."  # var olanın kopyası
npm run sdk:agent -- validate --strict --json                      # uyarılar da hata sayılır; makine okunur çıktı
```

- **Dil:** Şablon İngilizce üretilir (`You are <role>.`, `## Process` ...). Mevcut ajanlarınızla tutarlı olması için `--role`, `--step`, `--rule` ve `--description` değerlerini İngilizce yazın; `description` içinde ne zaman kullanılacağını (`Use PROACTIVELY when ...`) belirtin, Claude ajanı buna bakarak seçer.
- **Güvenli varsayılanlar:** `--write` olmadan hiçbir şey yazılmaz; var olan bir öğe `--force` olmadan değişmez. Adlar tür başına benzersizdir.
- **En az yetki:** Ajanlar varsayılan olarak salt okunurdur (`Read`, `Grep`, `Glob`). `Write`, `Edit`, `Bash`, `NotebookEdit` ve web araçları `--allow-risky-tools` ister ve her zaman uyarı üretir. Skill ve komutlardaki `allowed-tools`, aracı **izin sormadan** çalıştırır, bu yüzden varsayılan olarak boştur.
- **Doğrulama:** kebab-case ad, tek satırlı ön yazı değerleri (enjeksiyon engeli), bilinen araç ve model, sır taraması, ad çakışması, zayıf açıklama ve eksik adım uyarıları. Metni kabuk komutlarına (`git diff` gibi) dayanan ama `Bash` aracı olmayan ajan uyarılır.
- **`--ai` modu:** Taslak metni bir model yazar (araçsız, küçük harcama sınırıyla). Model araç, izin veya model adı **seçemez**; çıktı aynı doğrulamadan geçmeden hiçbir şey kaydedilmez. Claude Code girişinizle çalışır ve kullanım limitinizden harcar.
- **Yeni alanlar ve `--ai`:** Ajanlar `disallowedTools`, `maxTurns`, `skills`, `effort` alanlarını da alabilir (`--disallow-tools`, `--max-turns`, `--skill`, `--effort`); verilmezse çıktı değişmez. `--ai`, geçersiz yanıtı bir kez düzeltmeye çalışır, var olan öğeleri görür (aynı işi yapan açıklama uyarı üretir), `--lang tr|en` ve `--draft-model` kabul eder. `edit` ve `improve` her zaman önce diff gösterir, `--write` olmadan yazmaz; yeni riskli araç vermek `--allow-risky-tools` ister.
- **`validate` bulguları:** Bilinmeyen araç veya model, sır ve ad uyuşmazlığı hatadır. Ön yazısı veya `description` alanı olmayan skill ya da komut yalnızca uyarıdır: çalışır ama Claude Code açıklaması olmayan komutu listelemez. Bu repoda 18 komutun 11'inde ön yazı yok; `npm run sdk:agent -- validate --kind command` bunları gösterir.

> **Dikkat:** `/new-*` komutları `npm run sdk:agent` çalıştırır, yani bu reponun klonunda `npm install` yapılmış olmalıdır. Eklentiyi başka bir projeye kursanız bile üretici o projede çalışmaz. Üretilen öğe de diğer oturumlarda ancak eklenti güncellenince görünür (kurulu kopya bir önbellek anlık görüntüsüdür).

### Hook'lar: otomatik olanlar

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
| Her yanıt biter | `stop-check.js` | Değişen dosyalarda console.log uyarısı (`tests/` ve `scripts/` hariç) |
| Oturum biter | `session-end.js` | Oturum notu yazılır |

```bash
export COMPACT_THRESHOLD=80          # compact önerisi eşiği (varsayılan 50)
export CLAUDE_PACKAGE_MANAGER=bun    # paket yöneticisini sabitle
```

### SDK ve yerel ajan API'si

`sdk/` klasörü ajanlarınızı Claude Code dışında, başsız (headless) çalıştırır. Altı parçası vardır:

| Parça | Ne yapar | Komut |
|---|---|---|
| Çalıştırıcı | Bir ajanı salt okunur bir sandbox içinde çalıştırır | `npm run sdk:run -- "görev"` |
| Yerel ajan API'si | `127.0.0.1` üzerinde çalışan HTTP sunucusu: çalıştırma başlatır, olayları akıtır, iptal eder | `npm run sdk:serve` |
| İstemci | API'ye bağlanır, olayları **canlı** gösterir | `npm run sdk:client -- planner "görev"` |
| Üretici | Ajan, skill ve komut üretir ([yukarıda](#ajan-skill-ve-komut-üretici)) | `npm run sdk:agent -- new ...` |
| Yönetim konsolu | Google Cloud Console tarzı web konsolu: ajan, skill, komut, çalışma, ajan API süreci, MCP kaydı, npm bağımlılıkları ve `.env` ayarları; isteğe bağlı sandbox'lı gerçek kabuk (root yok) | `npm run sdk:manage` |
| MCP köprüsü | Başka bir projedeki Claude Code'un bu ajanları araç olarak çağırmasını sağlar | `npm run sdk:mcp` (Claude Code başlatır) |

```bash
npm install
echo "AGENT_API_TOKEN=$(openssl rand -hex 24)" >> .env     # .env git'e girmez
npm run sdk:serve                                          # 1. terminal
npm run sdk:client -- planner "profil sayfasına avatar yükleme ekle"   # 2. terminal
```

İstemci çıktısı olayları oluştukları anda yazar (`[status] running`, `[tool] Read`, `[text]` ...), sonunda sonucu verir. `Ctrl+C` çalışmayı sunucuda da iptal eder. `--wait` yalnızca sonucu, `--json` her olay için bir JSON satırı yazar, `--list` ajanları listeler.

**Kimlik doğrulama ve maliyet.** API anahtarı gerekmez; SDK **Claude Code girişinizi** kullanır (isterseniz `ANTHROPIC_API_KEY` verebilirsiniz). Gerçek çalıştırmalar kullanım limitinizden harcar; her çalışma `maxBudgetUsd` ile (varsayılan 1 USD) sınırlıdır. Abonelikle SDK kullanımının koşulları Anthropic tarafından değiştirilebiliyor; kullanmadan önce [destek sayfasına](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) ve [kullanım koşullarına](https://code.claude.com/docs/en/legal-and-compliance) bakın. Bu depo kendi yerel kullanımınız içindir.

**Güvenlik özeti:**

- Yalnızca `127.0.0.1`'e bağlanır; en az 32 karakterlik token zorunludur; yerel olmayan `Host` başlığı reddedilir; CORS yoktur. Token'sız istekler `/health` dışında 401 alır.
- İstemciler araç, izin veya model **seçemez**, yalnızca görev gönderir. Çağrılabilir ajanlar `agents/` klasöründen okunur (9 depo ajanı) ve Claude Code'un yerleşik `builtin-explore`, `builtin-plan`, `builtin-general-purpose` ajanları eklenir; hepsi **salt okunur** çalışır (Write, Edit, Bash dosyalarında yazsa bile kapalıdır). Yeni bir ajan dosyası sunucuyu yeniden başlatmadan görünür.
- Sandbox: model yalnızca `Read`, `Grep`, `Glob` ve `Agent` araçlarını görür; `Bash`, `Write`, `Edit` ve web araçları kapalıdır; kullanıcı ve proje ayarları, eklentiler ve MCP sunucuları çalışmaya karışmaz; `AGENT_API_TOKEN` ajana geçmez.
- Yol koruması her araç çağrısından önce çalışır: repo dışı yollar, `..`, `~`, sembolik bağlar ve `.env*`, anahtar, sertifika gibi hassas dosyalar reddedilir; her ret loglanır.
- Sınırlar: en fazla 2 eşzamanlı çalışma, 5 dakika zaman aşımı, dakikada 120 istek (token'sızlar için ayrıca 20). Çalışmalar bellekte tutulur, sunucu kapanınca silinir.
- Bilinen sınır: git'e eklenmiş sır dosyaları repo genelindeki bir `Grep` ile bulunabilir. Sırları repoya koymayın veya `.gitignore`'da tutun.

**Yönetim konsolu.** `npm run sdk:manage`, Google Cloud Console tarzında yerel bir web konsolu açar (`127.0.0.1:8788`): üst çubukta arama ve durum, solda gezinti, liste ve ayrıntı sayfaları, iletişim kutuları, açık/koyu tema ve altta Cloud Shell benzeri bir terminal çekmecesi. Ajanlar, skiller, komutlar, çalışmalar, ajan API süreci, MCP köprüsü, npm bağımlılıkları ve `.env` ayarları tek yerden yönetilir.

```bash
npm run sdk:manage                       # konsol
npm run sdk:manage -- --allow-shell      # + sandbox'lı gerçek kabuk (macOS)
npm run sdk:manage -- --allow-install    # + Bağımlılıklar sayfasından paket güncelleme
```

**Tek komutla aç.** Adresi elle kopyalamak istemezseniz kökteki [`start-panel.sh`](start-panel.sh) bu README'deki adımları sizin yerinize yapar: Node sürümünü denetler (22.9 ve üstü), `node_modules` yoksa `npm ci` çalıştırır, `.env` yoksa `.env.example`'dan rastgele bir `AGENT_API_TOKEN` ile oluşturur (izin 600; yalnızca git `.env`'i yok sayıyorsa, var olan `.env`'e asla dokunmaz), paneli başlatır ve anahtarlı adresi tarayıcıda açar. `Ctrl+C` paneli ve başlattığı her şeyi durdurur.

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

Terminalde yazılan adres en fazla üç anahtar taşır: `#token=...&admin=...&shell=...`. Adresin tamamını tarayıcıda açın; sayfa anahtarları oturum belleğine alır ve adres çubuğundan siler. Paneli durdurunca hepsi geçersiz olur. `token` kaynakları düzenlemeye ve çalıştırmaya, **`admin`** ayarlara, süreç denetimine, MCP kaydına ve paket güncellemeye, `shell` kabuğa izin verir.

- **Genel Bakış:** kaynak sayıları, ajan API durumu, git ve eklenti durumu, son çalışmalar, hızlı eylemler ve uyarılar (token yok, `.env` git tarafından yok sayılmıyor, eklenti kopyası eski, API çalışmıyor).
- **Ajanlar / Skiller / Komutlar:** süzülebilir tablo; ayrıntıda Genel, Düzenle ve Git farkı sekmeleri. Açıklama, araçlar, model, renk ve talimat metni düzenlenir; yeni öğe oluşturulur. Silme düğmesi bilerek yoktur (git kullanın).
- **Çalışmalar:** ajan API'sindeki çalışmalar; 12 ajanın (9 depo ajanı ve Claude'un `builtin-explore`, `builtin-plan`, `builtin-general-purpose` ajanları) hepsiyle yeni çalışma başlatılır, hepsi **salt okunur** çalışır. Çalışma terminal çekmecesinde canlı akar. web-fetch, claude-code-guide ve statusline-setup burada çalışmaz, sayfa nedenini yazar.
- **Bağlantılar:** ajan API'si (durum, **başlat / durdur / yeniden başlat**, günlük), MCP köprüsü (durum, **kaydet / kaldır**), Claude Code eklenti kopyasının depoyla karşılaştırması ve git durumu.
- **Bağımlılıklar:** her npm paketi, aralığı, kurulu sürümü ve ne işe yaradığı; "Güncellemeleri denetle" (`npm outdated` ve `npm audit`, yalnızca okur). `--allow-install` ile paket başına "Güncelle" ve bir "tip denetimi ve testler" işi.
- **Ayarlar:** `.env` içindeki beş değer (`AGENT_API_TOKEN`, `AGENT_API_PORT`, `AGENT_API_URL`, `MANAGE_PORT`, `ANTHROPIC_API_KEY`); her birinin hangi servisi etkilediği yazılıdır.
- **Terminal çekmecesi:** çalışma çıktısı canlı akar. Altında küçük bir **komut satırı** vardır (`help`, `agents`, `run <ajan> <görev>`, `cancel`, `list [tür]`, `show <tür> <ad>`, `clear`). Bu bir kabuk **değildir**: başka her giriş reddedilir, işletim sistemine hiçbir şey gönderilmez. Ok tuşları geçmişte gezer, Tab tamamlar; sayfa değişince çekmece açık kalır, sekmeyi kapatmak çalışmayı iptal etmez.

**Ayarlar ve yönetici işlemleri için ek güvenlik katmanları.** Bunlar makineyi değiştirdiği için `admin` anahtarı gerekir, tehlikeli olanlar daha fazlasını ister:

- **`.env` düzenleme:** yalnızca bilinen beş anahtar değişir, dosyadaki yorumlar ve diğer satırlar korunur, değerler doğrulanır. **Gizli değerler yalnızca yazılır**: token ve API anahtarı tarayıcıya hiç gönderilmez, maskelenmiş halde bile; yalnızca "ayarlı / ayarlı değil" görünür. Yeni değeri yazarsınız ya da "Üret" ile sunucudan çıkmayan rastgele bir token üretirsiniz. Kaydetmek için sırayla şunlar gerekir: yönetici anahtarı, **60 saniyelik tek kullanımlık bilet** (her denemede harcanır, yakalanan bir istek yeniden gönderilemez), onay bayrağı ve listelenen değişikliklerin yanında **`ONAYLA` yazılan** bir iletişim kutusu. Dosya atomik olarak 600 izniyle yazılır (sembolik bağ reddedilir), önceki sürüm `.env.bak` (600) olarak kalır, log yalnızca anahtar adlarını ve eylemi yazar, değer yazmaz.
- **Yeniden başlatma:** değişiklik çalışan süreçlere kendiliğinden yansımaz; sayfa hangi servisin yeniden başlatılması gerektiğini söyler. Panelin başlattığı ajan API'si `.env`'i taze okur (panel, düzenlenebilir anahtarları alt sürece geçirmez).
- **Ajan API süreci:** sabit tek komut çalışır, tarayıcıdan gelen hiçbir şey argüman olmaz. Panel yalnızca kendi başlattığını durdurur (terminalde başlatılmış API "panel dışında" diye gösterilir ve dokunulmaz), günlük son 500 satırdır ve anahtar benzeri metinler `••••` olarak gizlenir, panel kapanınca süreç de kapanır. Durdurma ve yeniden başlatma onay ister.
- **MCP kaydı:** `claude mcp add/remove` sabit argümanlarla, kullanıcı kapsamında; depo yolu sunucuda hesaplanır, onay ister.
- **Paket güncelleme:** `--allow-install`, yönetici anahtarı ve onay gerekir; yalnızca `package.json` içinde tanımlı paketler, `npm update <ad> --ignore-scripts --no-audit --no-fund` ile (betik çalışmaz) tek seferde bir iş olarak güncellenir. Geri alma düğmesi yoktur (`git checkout -- package.json package-lock.json && npm ci` sizin kendi değişikliklerinizi de silerdi); sayfa komutu gösterir.
- Her şey mevcut kapılarla gelir: `Host`/`Origin` denetimi, JSON içerik türü, hız sınırları, sıkı içerik güvenlik ilkesi, metinlerin yalnızca `textContent` ile eklenmesi. Anahtarlar çerezde değil başlıkta gider, bu yüzden başka bir site tarayıcınıza işlem yaptıramaz.

**Gerçek kabuk (isteğe bağlı, macOS).** `--allow-shell` ile başlatırsanız terminal çekmecesindeki **Kabuk** sekmesi çalışır (bayraksız başlatılırsa sekme görünür ama yalnızca nasıl açılacağını anlatır; **Çıktı** sekmesi ise kabuk değil, `help` ile listelenen küçük bir komut dilidir ve `ls`/`git` gibi komutlara bunu söyler): gerçek bir `zsh -l` oturumu (`~/.zshrc` çalışır, ev dizininde başlar), xterm.js ile çizilir. **Adresi bilen herkes bu Mac'te sizin adınıza komut çalıştırabilir**; bu yüzden: varsayılan kapalıdır, iki anahtar ve tek kullanımlık bilet ister, `Host` ve `Origin` kontrol edilir, en fazla 2 oturum açılır, 30 dakika işlem olmazsa kapanır, bağlantı kopunca kabuk ve arka plan işleri sonlandırılır, tuş vuruşları loglanmaz.

- **Kabuktan root'a çıkılamaz.** Kabuk bir macOS sandbox profili içinde çalışır: `sudo`, `su`, `login`, yetkilendirme yardımcıları ve `osascript` çalıştırılamaz; macOS sandbox içinde setuid-root hiçbir programı da çalıştırmaz (bu yüzden `ps`, `top`, `crontab` çalışmaz; `pgrep`, `lsof`, `htop` kullanın). Kabuk açılmadan önce otomatik bir sınama yapılır, herhangi biri başarısız olursa kabuk **açılmaz**. Bu Mac'te doğrulandı: `id -u` 501 kalır, `sudo`, `su`, `login`, `osascript` "operation not permitted" verir. Sandbox dosyalarınızı gizlemez: kabuk kullanıcınızın okuyabildiği her şeyi (`~/.ssh`, `.env` dahil) okuyabilir.
- Terminal.app'in sekmeleri, profilleri ve macOS kısayolları (Cmd+T, Cmd+K) yoktur; tarayıcı bazı kısayolları kendisi alır.

**Neyin denendiği.** Konsol, gerçek depoya karşı Chromium'da (Playwright ile) açılıp denendi: tüm sayfalar açık, koyu ve telefon genişliğinde, arama, Explore ajanıyla gerçek bir çalışma ve çekmecede canlı akışı, Kabuk sekmesi (`sudo` reddedildi), `ONAYLA` iletişim kutusu (iptal edildi, hiçbir şey yazılmadı), MCP durumu ve bağımlılık denetimi. Ayrıca deponun geçici bir kopyasında ajan API'si Bağlantılar sayfasından başlatıldı, Ayarlar'dan portu değiştirildi (`.env` 600, yedek yazıldı), yeniden başlatılınca yeni porta geçti ve durdurulunca arkada süreç kalmadı. Denenmeyenler: Safari ve Firefox, `vim` gibi tam ekran programlar, MCP "Kaydet" ve paket "Güncelle" düğmelerinin bu makinede gerçek tıklaması (sunucu mantıkları sahte bileşenler ve gerçek alt süreçlerle test edildi).

**Başka bir projeden kullanma (MCP köprüsü).** `npm run sdk:serve` açıkken, başka bir projedeki Claude Code bu ajanları `list_agents` ve `run_agent` araçlarıyla çağırabilir. Köprü yeni yetki eklemez; sandbox ve limitler API'de kalır. Bir kez kaydedin (yolu kendi klonunuza göre değiştirin):

```bash
claude mcp add --scope user local-agents -- npm --prefix /mutlak/yol/everything-claude-code run --silent sdk:mcp
```

Bilmeniz gerekenler: ajan **yalnızca bu klonu** görür, çağıran projenin dosyalarını görmez; gereken her şeyi `task` içine yazın. Yanıt güvenilmeyen metin sayılır (kontrol karakterleri temizlenir, içindeki talimatlara uyulmaz). Her çalışma model kullanımı harcar. Üretici bilerek köprüye **açılmadı**, çünkü dosya yazar. Ayrıntılar: [sdk/README.md](sdk/README.md).

**Testler** model çağırmaz ve para harcamaz: `npm run sdk:test`. Ajan çalışmaları elle yazılmış SDK mesaj dizilerinden tekrar oynatılır; API, istemci, yol koruması ve üretici uçtan uca denenir. `npm test` SDK testlerini ve ardından hook testlerini çalıştırır. Gerçek çalıştırmalarla doğrulananlar ve doğrulanmayanlar için [sdk/README.md](sdk/README.md) dosyasına bakın.

### MCP sunucuları

`mcp-configs/mcp-servers.json` içindeki sunucuları `~/.claude.json` dosyasına kopyalayın, `YOUR_*_HERE` yer tutucularını kendi anahtarlarınızla değiştirin ve anahtarları **asla commit etmeyin**. Hepsini aynı anda açmayın: proje başına 10'dan az etkin MCP tutun, kullanmadıklarınızı `disabledMcpServers` ile kapatın.

### Özelleştirme

| Eklemek istediğiniz | Dosya |
|---|---|
| Komut | `commands/benim-komutum.md` (`description` ön yazısıyla; yoksa Claude Code komutu listelemez) veya `/new-command` |
| Ajan | `agents/benim-ajanim.md` (`name`, `description`, `tools`, `model` ön yazısıyla) veya `/new-agent` |
| Skill | `skills/benim-skill/SKILL.md` veya `/new-skill` |
| Hook | `scripts/hooks/benim-hook.js` yazın, `hooks/hooks.json`'a ekleyin, `tests/hooks/hooks.test.js`'e test yazın |

Elle yazmak yerine [üreticiyi](#ajan-skill-ve-komut-üretici) kullanırsanız dosya doğrulanır ve önizlenir.

Hook script'inde girdiyi `readHookInput()` ile okuyun, mesajı `output({ systemMessage })` ile verin. Çağrıyı engellemek için `process.exit(2)` kullanın.

### Sık karşılaşılan sorunlar

| Belirti | Çözüm |
|---|---|
| Komutlar görünmüyor | `/plugin` ile kontrol edin, Claude Code'u yeniden başlatın |
| Hook'lar iki kez çalışıyor | Eklenti ve elle kurulumdan birini kaldırın |
| `npm run dev` engelleniyor | Bilinçli: `tmux new-session -d -s dev "npm run dev"` |
| Yeni `.md` dosyası yazılamıyor | Dosyayı `docs/` altına koyun veya mevcut dokümana ekleyin |
| Prettier/tsc çalışmıyor | Projeye yerel kurun: `bun add -d prettier typescript` |
| Önceki oturum notu gelmiyor | Not 7 günden eski veya proje yolu farklı; `~/.claude/session-notes/` altına bakın |
| Bağlam çabuk doluyor | Gereksiz MCP'leri kapatın, mantıklı noktada `/compact` kullanın |
| Hook hiç çalışmıyor | `node --version` ve elle kurulumda mutlak yolu kontrol edin |
| Yeni ajan, skill veya komut başka oturumda görünmüyor | Kurulu eklenti eski bir anlık görüntüdür; `/plugin` ile güncelleyin ve Claude Code'u yeniden başlatın |
| Komut `/help` listesinde yok | `description` ön yazısı eksik olabilir: `npm run sdk:agent -- validate --kind command` |
| `sdk:serve`: `AGENT_API_TOKEN must be set` | `.env` içine en az 32 karakterlik token ekleyin: `openssl rand -hex 24` |
| İstemci: `Cannot reach http://127.0.0.1:8787` | Sunucu kapalı; başka bir terminalde `npm run sdk:serve` çalıştırın |
| İstemci: `Unauthorized` (401) | İstemcideki ve sunucudaki `AGENT_API_TOKEN` farklı; sunucuyu `.env` değiştikten sonra yeniden başlatın |
| Port dolu | `.env` içinde `AGENT_API_PORT` değiştirin |
| `Too many active runs` (429) | Aynı anda en fazla 2 çalışma var; birini iptal edin veya bitmesini bekleyin |

Testleri çalıştırmak için: `node tests/run-all.js` (hook ve yardımcılar), `npm run sdk:test` (SDK, model çağırmaz) veya ikisi birden: `npm test`.

---

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=affaan-m/everything-claude-code&type=Date)](https://star-history.com/#affaan-m/everything-claude-code&Date)

---

## Links

- **Shorthand Guide (Start Here):** [The Shorthand Guide to Everything Claude Code](https://x.com/affaanmustafa/status/2012378465664745795)
- **Longform Guide (Advanced):** [The Longform Guide to Everything Claude Code](https://x.com/affaanmustafa/status/2014040193557471352)
- **Follow:** [@affaanmustafa](https://x.com/affaanmustafa)
- **zenith.chat:** [zenith.chat](https://zenith.chat)

---

## License

MIT - Use freely, modify as needed, contribute back if you can.

---

**Star this repo if it helps. Read both guides. Build something great.**
