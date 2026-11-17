#!/usr/bin/env bash
# Starts the management console (the same panel as `npm run sdk:manage`) and opens it in the browser.
#
# It follows the README: Node 22.9 or newer, installed dependencies, a git-ignored .env with a random
# AGENT_API_TOKEN, then the panel. The panel prints its address (a plain one: people sign in with a user
# name and a password) and, when no password is set in .env, the passwords made up for this start; this script
# reads the address and opens it.
#
# Written for bash 3.2 (the macOS default): no associative arrays, no mapfile, no ${var,,}.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

MIN_NODE_MAJOR=22
MIN_NODE_MINOR=9
DEFAULT_PORT=8788
# The address is the only thing on its line; a JSON log line that names the url does not end like this.
ADDRESS_PATTERN='http://127\.0\.0\.1:[0-9]{1,5}/$'

LOG_FILE=""
PANEL_PID=""
ADDRESS=""
stopping=0
open_browser=1
port=""
panel_flags=()
safe_mode=0

say() { printf '%s\n' "$*" >&2; }
die() { say "Hata: $1"; exit "${2:-1}"; }

usage() {
  cat <<'EOF'
Kullanım: ./start-panel.sh [seçenekler]

Yönetim konsolunu başlatır ve tarayıcıda açar (npm run sdk:manage ile aynı panel).

Seçenekler:
  --shell       gerçek kabuğu da aç (--allow-shell, yalnızca macOS)
  --install     Bağımlılıklar sayfasından paket güncellemeyi aç (--allow-install; --safe olmadan zaten açık)
  --ai          yapay zekâ ile taslak ve yeniden yazma özelliklerini aç (--allow-ai). Ücretli: her istek model kullanımı harcar
  --config      kanca (hooks) ve MCP yapılandırmasını sayfadan düzenlemeye izin ver (--allow-config-edit). Bu dosyalar komut çalıştırır
  --teams       Takımlar sayfasından takım planlamayı ve çalıştırmayı aç (--allow-teams). Ücretli: her koşu model kullanımı harcar (üst sınır TEAM_MAX_COST_USD)
  --models-sync MCP Köprüsü sayfasından Anthropic'in model listesini sorgulamayı aç (--allow-models-sync). api.anthropic.com'a ağ isteği yapar (ANTHROPIC_API_KEY ile); yalnızca öneri üretir. --safe olmadan zaten açık
  --graphify    Graphify sayfasından grafik üretmeyi aç (--allow-graphify). Yalnızca kod analizi: model, ağ ve anahtar kullanmaz. git_repo/.venv-graphify kurulu olmalı. --safe olmadan zaten açık
  --superuser   kabuğu (--shell) ve ücretli özellikleri (--ai, --teams) birlikte aç; yapılandırma düzenleme için ayrıca --config gerekir. Kabuk bu Mac'te komut çalıştırır, ücretliler model kullanımı harcar
  --safe        varsayılan olarak açık gelenleri de kapat (paket güncelleme, Graphify, model eşitleme); yalnızca yazdığınız seçenekler açılır
  --all         --shell, --install ve --config birlikte (--ai ve --teams dahil değildir; onlar için --superuser)
  --no-omniroute panel girişinden sonra OmniRoute'u (yerel yapay zekâ ağ geçidi) başlatma. Varsayılan: ilk girişten sonra, kuruluysa 127.0.0.1:20128'de başlar; panel kapanınca durur
  --no-open     tarayıcıyı açma; adres yine terminalde yazılır (adres artık anahtar taşımaz, `ps` çıktısında görünmesi bir sır sızdırmaz; giriş şifreleri yalnızca terminalde yazılır)
  --port N      panel portu (varsayılan 8788; .env içindeki MANAGE_PORT'u geçersiz kılar)
  -h, --help    bu yardım

Varsayılan olarak paket güncelleme, Graphify ve model eşitleme açıktır (yalnızca superuser oturumu kullanır). Kabuk, yapay zekâ, takım çalıştırma ve yapılandırma düzenleme (komut çalıştıran dosyaları değiştirir; --config ile açılır) kapalıdır; panel hiç ücretli çağrı yapmadan çalışır. Hepsi için --superuser --config. Durdurmak için Ctrl+C.
EOF
}

add_flag() {
  local flag
  for flag in ${panel_flags[@]+"${panel_flags[@]}"}; do
    [ "$flag" = "$1" ] && return 0
  done
  panel_flags+=("$1")
}

valid_port() {
  case "$1" in '' | *[!0-9]*) return 1 ;; esac
  [ "${#1}" -le 5 ] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --shell) add_flag --allow-shell ;;
      --install) add_flag --allow-install ;;
      --ai) add_flag --allow-ai ;;
      --teams) add_flag --allow-teams ;;
      --graphify) add_flag --allow-graphify ;;
      --models-sync) add_flag --allow-models-sync ;;
      --config) add_flag --allow-config-edit ;;
      --all)
        add_flag --allow-shell
        add_flag --allow-install
        add_flag --allow-config-edit
        ;;
      --superuser)
        add_flag --allow-shell
        add_flag --allow-ai
        add_flag --allow-teams
        ;;
      --safe) safe_mode=1 ;;
      --no-open) open_browser=0 ;;
      --no-omniroute) add_flag --no-omniroute ;;
      --port)
        [ $# -ge 2 ] || { say "--port bir sayı ister."; exit 2; }
        port="$2"
        shift
        ;;
      --port=*) port="${1#--port=}" ;;
      -h | --help) usage; exit 0 ;;
      *) say "Bilinmeyen seçenek: $1"; usage >&2; exit 2 ;;
    esac
    shift
  done
  if [ "$safe_mode" -eq 0 ]; then
    # Free of charge and without a shell: on by default, and still only usable from a superuser session.
    # Config editing is never a default: hooks and the MCP catalog define commands that run on this machine.
    add_flag --allow-install
    add_flag --allow-graphify
    add_flag --allow-models-sync
  fi
  if [ -n "$port" ] && ! valid_port "$port"; then
    say "Geçersiz port: $port (1 ile 65535 arasında bir sayı olmalı)."
    exit 2
  fi
}

check_tools() {
  command -v node >/dev/null 2>&1 || die "Node.js bulunamadı. Node $MIN_NODE_MAJOR.$MIN_NODE_MINOR veya daha yenisini kurun: https://nodejs.org"
  command -v npm >/dev/null 2>&1 || die "npm bulunamadı (Node.js ile birlikte gelir)."
  local version major minor
  version="$(node -p 'process.versions.node')"
  IFS=. read -r major minor _ <<<"$version"
  if [ "$major" -lt "$MIN_NODE_MAJOR" ] || { [ "$major" -eq "$MIN_NODE_MAJOR" ] && [ "$minor" -lt "$MIN_NODE_MINOR" ]; }; then
    die "Node $MIN_NODE_MAJOR.$MIN_NODE_MINOR veya daha yenisi gerekli (bulunan: $version)."
  fi
}

ensure_dependencies() {
  [ -x node_modules/.bin/tsx ] && return 0
  say "Bağımlılıklar yükleniyor (npm ci)…"
  npm ci --no-audit --no-fund >&2
}

random_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
  fi
}

# Creates .env from .env.example only when there is none. An existing .env is never changed, and no
# secret is ever printed. It is created only where git would ignore it, so it cannot reach a commit.
ensure_env() {
  if [ -e .env ] || [ -L .env ]; then
    if ! grep -Eq '^AGENT_API_TOKEN=.{32,}$' .env 2>/dev/null; then
      say "Not: .env içinde AGENT_API_TOKEN boş; panel açılır ama ajan çalıştırma kapalı kalır. Ayarlar sayfasından ya da 'openssl rand -hex 24' ile doldurun."
    fi
    return 0
  fi
  [ -f .env.example ] || die ".env.example bulunamadı; .env oluşturulamıyor."
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && ! git check-ignore -q .env 2>/dev/null; then
    die "'.env' oluşturulmadı: git .env dosyasını yok saymıyor. .gitignore dosyasına '.env' ekleyin, sırlar commit'e girmesin."
  fi
  local token
  token="$(random_token)"
  case "$token" in *[!0-9a-f]* | '') die "Rastgele token üretilemedi." ;; esac
  [ "${#token}" -eq 48 ] || die "Rastgele token üretilemedi."
  (umask 077 && set -o noclobber && sed "s/^AGENT_API_TOKEN=.*/AGENT_API_TOKEN=${token}/" .env.example >.env) || die ".env yazılamadı."
  chmod 600 .env
  grep -Eq '^AGENT_API_TOKEN=[0-9a-f]{48}$' .env || die ".env.example içinde AGENT_API_TOKEN satırı yok."
  say ".env oluşturuldu (izin 600, AGENT_API_TOKEN rastgele üretildi)."
}

resolve_port() {
  if [ -n "$port" ]; then
    printf '%s' "$port"
  elif [ -n "${MANAGE_PORT:-}" ]; then
    printf '%s' "$MANAGE_PORT"
  else
    local from_file
    from_file="$(grep -E '^MANAGE_PORT=[0-9]{1,5}$' .env 2>/dev/null | tail -1 | cut -d= -f2 || true)"
    printf '%s' "${from_file:-$DEFAULT_PORT}"
  fi
}

# Never stops anything: a panel that is already running holds keys this script cannot know.
check_port_free() {
  valid_port "$1" || return 0
  command -v lsof >/dev/null 2>&1 || return 0
  local pid command_line what
  pid="$(lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true)"
  [ -n "$pid" ] || return 0
  command_line="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  case "$command_line" in
    *sdk/src/manage/main.ts*) what="bu projenin yönetim paneli" ;;
    *) what="$(printf '%s' "$command_line" | cut -c1-80)" ;;
  esac
  die "Port $1 kullanımda (PID $pid: $what). Onu durdurun (Ctrl+C ya da 'kill $pid') ve yeniden başlatın; eski bir panel eski sayfayı sunmaya devam eder. Ya da --port ile başka bir port seçin."
}

cleanup() {
  if [ -n "$PANEL_PID" ] && kill -0 "$PANEL_PID" 2>/dev/null; then
    kill -TERM "$PANEL_PID" 2>/dev/null || true
  fi
  if [ -n "$LOG_FILE" ]; then rm -f -- "$LOG_FILE"; fi
}

on_signal() {
  stopping=1
  if [ -n "$PANEL_PID" ]; then kill -TERM "$PANEL_PID" 2>/dev/null || true; fi
}

# Waits until the panel has printed its address; false when the panel died or never printed one.
wait_for_address() {
  local tries=0 found
  while [ "$tries" -lt 240 ]; do
    kill -0 "$PANEL_PID" 2>/dev/null || return 1
    found="$(grep -Eom1 "$ADDRESS_PATTERN" "$LOG_FILE" 2>/dev/null || true)"
    if [ -n "$found" ]; then
      ADDRESS="$found"
      return 0
    fi
    sleep 0.25
    tries=$((tries + 1))
  done
  return 1
}

open_address() {
  local opener="${PANEL_OPEN_CMD:-}"
  if [ -z "$opener" ]; then
    case "$(uname -s)" in Darwin) opener=open ;; *) opener=xdg-open ;; esac
  fi
  if ! command -v "$opener" >/dev/null 2>&1; then
    say "Tarayıcı açıcı ($opener) bulunamadı; yukarıdaki adresi elle açın."
  elif "$opener" "$1" >/dev/null 2>&1; then
    say "Tarayıcıda açıldı. Durdurmak için Ctrl+C."
  else
    say "Tarayıcı açılamadı; yukarıdaki adresi elle açın."
  fi
}

# A run killed with SIGKILL never reaches its EXIT trap and leaves its address file behind.
# Only my own files older than a day are removed, so a panel that is still running keeps its file.
remove_stale_address_files() {
  find "${TMPDIR:-/tmp}" -maxdepth 1 -type f -name 'panel-address.*' -user "$(id -un)" -mtime +0 -exec rm -f {} + 2>/dev/null || true
}

start_panel() {
  remove_stale_address_files
  if [ -n "$port" ]; then export MANAGE_PORT="$port"; fi
  # mktemp creates the file with mode 600: it holds the panel's output, which includes the passwords made up for this start.
  LOG_FILE="$(mktemp "${TMPDIR:-/tmp}/panel-address.XXXXXX")"
  trap on_signal INT TERM
  trap cleanup EXIT
  say "Panel başlatılıyor…"
  if [ "${#panel_flags[@]}" -gt 0 ]; then
    npm run sdk:manage -- "${panel_flags[@]}" 2> >(tee "$LOG_FILE" >&2) &
  else
    npm run sdk:manage 2> >(tee "$LOG_FILE" >&2) &
  fi
  PANEL_PID=$!

  if wait_for_address; then
    if [ "$open_browser" -eq 1 ]; then open_address "$ADDRESS"; fi
  fi

  local status=0
  wait "$PANEL_PID" || status=$?
  # A trapped signal interrupts wait while the panel is still shutting down: keep waiting for it.
  while kill -0 "$PANEL_PID" 2>/dev/null; do wait "$PANEL_PID" || status=$?; done

  if [ "$stopping" -eq 1 ]; then
    say "Panel durduruldu."
    exit 0
  fi
  if [ "$status" -ne 0 ]; then
    say "Panel beklenmedik şekilde kapandı (çıkış kodu $status)."
    exit "$status"
  fi
}

parse_args "$@"
check_tools
ensure_dependencies
ensure_env
check_port_free "$(resolve_port)"
start_panel
