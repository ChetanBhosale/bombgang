// Small Markdown and front matter reader for blog posts.

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function inline(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => `<a href="${href}">${text}</a>`)
}

/** Heading text to a URL anchor. */
export function slugify(s) {
  return String(s).toLowerCase().replace(/[`*]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** Question and answer pairs from the `## Frequently asked questions` section (### per question). */
export function extractFaq(md) {
  const sec = md.split(/^## /m).find((s) => /^Frequently asked questions/i.test(s))
  if (!sec) return []
  return sec.split(/^### /m).slice(1).map((q) => {
    const [head, ...rest] = q.split('\n')
    return [head.trim(), plain(rest.join(' ').trim())]
  }).filter(([q, a]) => q && a)
}

/** Ranked entries from headings like `### 1. Name`. */
export function extractRanked(md) {
  return [...md.matchAll(/^### (\d+)\.\s+(.+)$/gm)].map((m) => plain(m[2]))
}

const plain = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim()

const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

/** Converts the Markdown used in posts: headings, paragraphs, lists, tables, quotes. */
export function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const h = line.match(/^(#{2,4})\s+(.*)$/)
    if (h) {
      out.push(`<h${h[1].length} id="${slugify(h[2])}">${inline(h[2])}</h${h[1].length}>`)
      i++
      continue
    }
    const img = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/)
    if (img) {
      out.push(`<figure><img src="${escapeHtml(img[2])}" alt="${escapeHtml(img[1])}" loading="lazy" width="1280" height="720"><figcaption>${inline(img[1])}</figcaption></figure>`)
      i++
      continue
    }
    if (/^\|/.test(line) && /^\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
      const head = cells(line)
      i += 2
      const rows = []
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]))
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') +
          '</tbody></table>',
      )
      continue
    }
    const list = line.match(/^(\s*)([-*]|\d+\.)\s+/)
    if (list) {
      const ordered = /\d/.test(list[2])
      const items = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))
        i++
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`)
      continue
    }
    if (/^>\s?/.test(line)) {
      const q = []
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
      out.push(`<blockquote><p>${inline(q.join(' '))}</p></blockquote>`)
      continue
    }
    const para = [lines[i++]]
    while (i < lines.length && lines[i].trim() && !/^(#{2,4}\s|\||>|!\[|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++])
    out.push(`<p>${inline(para.join(' '))}</p>`)
  }
  return out.join('\n')
}

/** Reads `---` front matter (key: value) and the Markdown body. */
export function parsePost(text, slug) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!m) throw new Error(`${slug}: missing front matter`)
  const meta = Object.fromEntries(
    m[1].split('\n').filter(Boolean).map((l) => {
      const k = l.indexOf(':')
      return [l.slice(0, k).trim(), l.slice(k + 1).trim()]
    }),
  )
  for (const key of ['title', 'description', 'date']) {
    if (!meta[key]) throw new Error(`${slug}: front matter needs ${key}`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`${slug}: date must be YYYY-MM-DD`)
  return { slug, author: 'BombGang team', lang: 'en', ...meta, body: m[2] }
}
