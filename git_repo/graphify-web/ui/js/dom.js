// Tiny element helper. Text always goes in through textContent, never innerHTML,
// because node labels come from the analysed source code and are untrusted.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value) // CSSOM, allowed by the CSP
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value)
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined))
  return node
}

export const communityColor = (id) => (id < 0 ? 'hsl(0 0% 55%)' : `hsl(${(id * 137.508) % 360} 62% 52%)`)
