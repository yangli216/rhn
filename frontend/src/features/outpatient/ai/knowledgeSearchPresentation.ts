import type { Root, RootContent } from 'hast'
import type { Plugin } from 'unified'

export const highlightKnowledgeQuery: Plugin<[string], Root> = (query) => (tree) => {
  if (!query.trim()) return
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`【(${escaped})】|(${escaped})`, 'gi')
  const visit = (node: Root | RootContent) => {
    if (!('children' in node) || (node.type === 'element' && ['code', 'pre', 'mark'].includes(node.tagName))) return
    node.children = node.children.flatMap((child): RootContent[] => {
      if (child.type !== 'text') { visit(child); return [child] }
      const result: RootContent[] = []
      let position = 0
      pattern.lastIndex = 0
      for (const match of child.value.matchAll(pattern)) {
        const index = match.index
        if (index > position) result.push({ type: 'text', value: child.value.slice(position, index) })
        result.push({ type: 'element', tagName: 'mark', properties: {}, children: [{ type: 'text', value: match[1] || match[2] }] })
        position = index + match[0].length
      }
      if (!result.length) return [child]
      if (position < child.value.length) result.push({ type: 'text', value: child.value.slice(position) })
      return result
    }) as typeof node.children
  }
  visit(tree)
}

export function normalizeKnowledgeExcerpt(value: string) {
  let text = value
  if (/(?:\.\.\.|…)\s*$/.test(text)) {
    const markers = [...text.matchAll(/\*\*/g)]
    if (markers.length % 2 !== 0) {
      const index = markers[markers.length - 1].index
      text = text.slice(0, index) + text.slice(index + 2)
    }
  }
  // 清理残余的 [!CAUTION] / [!WARNING] 等原生标记
  text = text.replace(/\[!(?:CAUTION|WARNING|IMPORTANT|NOTE|TIP)\]\s*/gi, '')
  // 清理双括号 WikiLinks [[Page|Text]] -> Text, [[Page]] -> Page
  text = text.replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
  return text
}
