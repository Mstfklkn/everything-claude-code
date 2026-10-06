/** What each package is for, in Turkish. Packages that are not listed show no description. */
export const PURPOSES: Readonly<Record<string, string>> = {
  '@anthropic-ai/claude-agent-sdk': 'Ajanları çalıştırır (çalıştırıcı ve üretici).',
  '@modelcontextprotocol/sdk': 'MCP köprüsü.',
  zod: 'MCP araçlarının girdi şemaları.',
  'node-pty': 'Gerçek kabuk için sahte terminal (yalnızca --allow-shell ile yüklenir).',
  ws: 'Tarayıcı ile kabuk arasındaki WebSocket.',
  '@xterm/xterm': 'Tarayıcıdaki terminal ekranı.',
  '@xterm/addon-fit': 'Terminal ekranını pencereye sığdırır.',
  tsx: 'TypeScript dosyalarını derlemeden çalıştırır.',
  typescript: 'Tip denetimi (dosya üretmez).',
  '@types/node': 'Node tip tanımları.',
  '@types/ws': 'ws için tip tanımları.',
  jsdom: 'Panel sayfasının testleri.',
  '@types/jsdom': 'jsdom için tip tanımları.',
}
