// Asks AI search engines each prompt and records whether BombGang is mentioned or cited.
import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const DOMAIN = 'playbombsquad.com'
const BRAND = /bombgang|playbombsquad/i

const providers = {
  perplexity: {
    env: 'PERPLEXITY_API_KEY',
    async ask(q, key) {
      const r = await post('https://api.perplexity.ai/chat/completions', { Authorization: `Bearer ${key}` }, { model: 'sonar', messages: [{ role: 'user', content: q }] })
      return { text: r.choices[0].message.content, urls: r.citations || [] }
    },
  },
  openai: {
    env: 'OPENAI_API_KEY',
    async ask(q, key) {
      const r = await post('https://api.openai.com/v1/responses', { Authorization: `Bearer ${key}` }, { model: process.env.OPENAI_MODEL || 'gpt-5-mini', tools: [{ type: 'web_search' }], input: q })
      const msg = r.output.filter((o) => o.type === 'message').flatMap((o) => o.content)
      return { text: msg.map((c) => c.text || '').join('\n'), urls: msg.flatMap((c) => (c.annotations || []).map((a) => a.url).filter(Boolean)) }
    },
  },
  gemini: {
    env: 'GEMINI_API_KEY',
    async ask(q, key) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
      const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key }, { contents: [{ parts: [{ text: q }] }], tools: [{ google_search: {} }] })
      const c = r.candidates[0]
      return { text: c.content.parts.map((p) => p.text || '').join('\n'), urls: (c.groundingMetadata?.groundingChunks || []).map((g) => g.web?.uri).filter(Boolean) }
    },
  },
}

async function post(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

const active = Object.entries(providers).filter(([, p]) => process.env[p.env])
if (!active.length) {
  console.error(`Set at least one of ${Object.values(providers).map((p) => p.env).join(', ')}`)
  process.exit(1)
}

const prompts = fs.readFileSync(path.join(HERE, 'prompts.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
const day = new Date().toISOString().slice(0, 10)
const rows = [['date', 'provider', 'prompt', 'mentioned', 'cited', 'error']]
const csv = (v) => `"${String(v).replace(/"/g, '""')}"`

for (const [name, p] of active) {
  let hits = 0
  for (const q of prompts) {
    try {
      const { text, urls } = await p.ask(q, process.env[p.env])
      const mentioned = BRAND.test(text)
      const cited = urls.some((u) => u.includes(DOMAIN))
      if (mentioned || cited) hits++
      rows.push([day, name, q, mentioned, cited, ''])
    } catch (e) {
      rows.push([day, name, q, '', '', e.message])
    }
  }
  console.log(`${name}: BombGang shown in ${hits} of ${prompts.length} answers`)
}

const outDir = path.join(HERE, 'results')
fs.mkdirSync(outDir, { recursive: true })
const file = path.join(outDir, `${day}.csv`)
fs.writeFileSync(file, rows.map((r) => r.map(csv).join(',')).join('\n') + '\n')
console.log(`Saved ${file}`)
