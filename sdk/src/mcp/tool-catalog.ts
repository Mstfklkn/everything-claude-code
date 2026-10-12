/** What the bridge offers, for the panel's MCP page. A test keeps this list equal to the tools the server registers. */
export interface McpToolInfo {
  readonly name: string
  readonly group: 'agents' | 'graphify' | 'connectors'
  readonly summary: string
  /** What a call spends: nothing, model usage (an agent runs) or the account behind a connector's key. */
  readonly cost: 'free' | 'model' | 'service'
}

export const MCP_TOOLS: readonly McpToolInfo[] = [
  { name: 'list_agents', group: 'agents', summary: 'API\'nin sunduğu ajanları listeler.', cost: 'free' },
  { name: 'list_models', group: 'agents', summary: 'Bir çalıştırmada seçilebilecek modelleri listeler (takma adlar ve panelden eklenenler).', cost: 'free' },
  { name: 'run_agent', group: 'agents', summary: 'Bir ajanı görevle çalıştırır ve yanıtını bekler; isteğe bağlı model seçilebilir (salt okunur, birkaç dakika sürebilir).', cost: 'model' },
  { name: 'run_agents', group: 'agents', summary: 'En çok 8 ajanı birlikte çalıştırır (ortak görev ya da her ajana ayrı görev); isteğe bağlı ortak hedef ve ajanlar arası not panosu. Her ajan için bir blok döner.', cost: 'model' },
  { name: 'connector_list', group: 'connectors', summary: 'Açık ve anahtarı girilmiş dış servisleri (web araması gibi) ve her birinin girdisini listeler.', cost: 'free' },
  { name: 'connector_call', group: 'connectors', summary: 'Bir dış servise sorar (ör. kaynaklı web araması). Servisin hesabından harcar; dakikada ve günde sınırlıdır.', cost: 'service' },
  { name: 'graphify_list', group: 'graphify', summary: 'Graphify grafiklerini listeler.', cost: 'free' },
  { name: 'graphify_search', group: 'graphify', summary: 'Bir grafikte ada göre düğüm arar (en çok 20 sonuç).', cost: 'free' },
  { name: 'graphify_node', group: 'graphify', summary: 'Bir düğümü ve bağlantılarını gösterir (50 bağlantı).', cost: 'free' },
  { name: 'graphify_path', group: 'graphify', summary: 'İki düğüm arasındaki en kısa bağlantı zincirini bulur.', cost: 'free' },
  { name: 'graphify_report', group: 'graphify', summary: 'Grafiğin yazılı raporunu döner (20 000 karakterde kesilir).', cost: 'free' },
]
