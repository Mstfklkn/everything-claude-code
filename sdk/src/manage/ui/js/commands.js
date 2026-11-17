'use strict'

// The terminal's command language. Only these commands exist; nothing typed is ever run as a shell command.
globalThis.TerminalCommands = (() => {
  const NAMES = ['help', 'agents', 'run', 'cancel', 'list', 'show', 'clear']
  const KINDS = ['agent', 'skill', 'command']
  const AGENT = /^[a-z][a-z0-9-]{0,63}$/
  const ITEM = /^[a-z0-9][a-z0-9-]*$/
  const MAX_TASK = 10000

  const HELP = [
    'Komutlar:',
    '  help                      bu listeyi gösterir',
    '  agents                    çalıştırılabilir ajanları listeler',
    '  run <ajan> <görev>        ajanı çalıştırır (görev satırın geri kalanıdır)',
    '  cancel                    çalışan işi iptal eder',
    '  list [agent|skill|command]  öğeleri listeler',
    '  show <tür> <ad>           bir öğenin alanlarını ve metnini gösterir',
    '  clear                     ekranı temizler',
    'Tab tamamlar, ok tuşları geçmişte gezer. Burası bir kabuk değildir: yalnızca bu komutlar çalışır.',
  ]

  const fail = (message) => ({ type: 'error', message })

  function parseRun(text) {
    const match = text.match(/^run\s+(\S+)\s+([\s\S]+)$/)
    if (!match) return fail('Kullanım: run <ajan> <görev>')
    if (!AGENT.test(match[1])) return fail(`Geçersiz ajan adı: ${match[1]}`)
    const task = match[2].trim()
    return task.length > MAX_TASK ? fail(`Görev en fazla ${MAX_TASK} karakter olabilir`) : { type: 'run', agent: match[1], task }
  }

  function parseShow(parts) {
    if (parts.length !== 3) return fail('Kullanım: show <agent|skill|command> <ad>')
    if (!KINDS.includes(parts[1])) return fail(`Tür şunlardan biri olmalı: ${KINDS.join(', ')}`)
    return ITEM.test(parts[2]) ? { type: 'show', kind: parts[1], name: parts[2] } : fail(`Geçersiz ad: ${parts[2]}`)
  }

  function parse(line) {
    const text = line.trim()
    if (text === '') return { type: 'empty' }
    const parts = text.split(/\s+/)
    switch (parts[0]) {
      case 'help': case 'agents': case 'cancel': case 'clear':
        return { type: parts[0] }
      case 'run':
        return parseRun(text)
      case 'list':
        return parts[1] && !KINDS.includes(parts[1]) ? fail(`Tür şunlardan biri olmalı: ${KINDS.join(', ')}`) : { type: 'list', kind: parts[1] }
      case 'show':
        return parseShow(parts)
      default:
        return { ...fail(`Bilinmeyen komut: ${parts[0].slice(0, 40)}. Komutlar için "help" yazın.`), unknown: true }
    }
  }

  const matching = (prefix, options) => options.filter((option) => option.startsWith(prefix))

  /** Full-line candidates for the text typed so far. */
  function complete(line, ctx) {
    const parts = line.split(/\s+/)
    const last = parts[parts.length - 1]
    const head = parts.slice(0, -1).join(' ')
    const join = (options) => options.map((option) => (head ? `${head} ${option}` : option))

    if (parts.length === 1) return join(matching(last, NAMES))
    if (parts[0] === 'run' && parts.length === 2) return join(matching(last, ctx.agents))
    if ((parts[0] === 'list' || parts[0] === 'show') && parts.length === 2) return join(matching(last, KINDS))
    if (parts[0] === 'show' && parts.length === 3) {
      return join(matching(last, ctx.items.filter((item) => item.kind === parts[1]).map((item) => item.name)))
    }
    return []
  }

  return { parse, complete, HELP, NAMES, KINDS }
})()
