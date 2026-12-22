import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { markdownToHtml, parsePost, extractFaq, extractRanked } from '../lib.mjs'

const SITE = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('markdown: headings, lists, tables, links and escaping', () => {
  const html = markdownToHtml('## Why <b>?\n\nA **bold** [link](/play/).\n\n- one\n- two\n\n1. a\n2. b\n\n| K | V |\n|---|---|\n| P | Punch |\n\n> quote')
  assert.match(html, /<h2 id=\"why-b\">Why &lt;b&gt;\?<\/h2>/)
  assert.match(html, /<p>A <strong>bold<\/strong> <a href="\/play\/">link<\/a>\.<\/p>/)
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/)
  assert.match(html, /<ol><li>a<\/li><li>b<\/li><\/ol>/)
  assert.match(html, /<th>K<\/th><th>V<\/th>.*<td>P<\/td><td>Punch<\/td>/)
  assert.match(html, /<blockquote><p>quote<\/p><\/blockquote>/)
})

test('front matter: keeps colons in values and requires fields', () => {
  const p = parsePost('---\ntitle: A: B\ndescription: d\ndate: 2026-11-30\n---\nbody', 'slug')
  assert.equal(p.title, 'A: B')
  assert.equal(p.author, 'BombGang team')
  assert.throws(() => parsePost('---\ntitle: t\n---\nx', 's'), /description/)
  assert.throws(() => parsePost('---\ntitle: t\ndescription: d\ndate: 30/11/2026\n---\nx', 's'), /YYYY-MM-DD/)
})

test('build: every post gets a page, sitemap entry and valid JSON-LD', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'))
  execFileSync('node', [path.join(SITE, 'build.mjs')], { env: { ...process.env, OUT: out } })
  const slugs = fs.readdirSync(path.join(SITE, 'content/blogs')).map((f) => f.replace(/\.md$/, ''))
  const sitemap = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
  for (const page of ['index.html', 'blogs/index.html', ...slugs.map((s) => `blogs/${s}/index.html`)]) {
    const html = fs.readFileSync(path.join(out, page), 'utf8')
    assert.equal((html.match(/<h1>/g) || []).length, 1, `${page} has one h1`)
    assert.match(html, /<link rel="canonical" href="https:\/\/playbombsquad\.com\//)
    for (const m of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) JSON.parse(m[1])
  }
  for (const s of slugs) assert.ok(sitemap.includes(`https://playbombsquad.com/blogs/${s}/`))
  assert.match(fs.readFileSync(path.join(out, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/playbombsquad\.com\/sitemap\.xml/)
  assert.match(fs.readFileSync(path.join(out, '404.html'), 'utf8'), /noindex/)
})

test('build: translations link to each other, pages and llms.txt exist', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'))
  execFileSync('node', [path.join(SITE, 'build.mjs')], { env: { ...process.env, OUT: out } })
  const es = fs.readFileSync(path.join(out, 'blogs/como-jugar-bombsquad-online/index.html'), 'utf8')
  assert.match(es, /<html lang="es">/)
  for (const l of ['en', 'es', 'id', 'x-default']) assert.match(es, new RegExp(`hreflang="${l}"`))
  const en = fs.readFileSync(path.join(out, 'blogs/play-bombsquad-online-with-friends/index.html'), 'utf8')
  assert.match(en, /hreflang="es" href="https:\/\/playbombsquad\.com\/blogs\/como-jugar-bombsquad-online\/"/)
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'blogs/bombsquad-maps/index.html'), 'utf8'), /hreflang="es"/)
  const sitemap = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
  for (const u of ['/about/', '/privacy/']) assert.ok(sitemap.includes(`https://playbombsquad.com${u}`))
  assert.match(fs.readFileSync(path.join(out, 'about/index.html'), 'utf8'), /"@type":"AboutPage"/)
  const llms = fs.readFileSync(path.join(out, 'llms.txt'), 'utf8')
  assert.match(llms, /bombsquad-maps/)
  const landing = fs.readFileSync(path.join(out, 'index.html'), 'utf8')
  assert.doesNotMatch(landing.split('From the blog')[1] || '', /hreflang="(es|id)"/)
})

test('markdown: images become figures with alt text', () => {
  const html = markdownToHtml('Intro line\n\n![A bomb fight](/img/a.jpg)\n\nAfter')
  assert.match(html, /<figure><img src="\/img\/a\.jpg" alt="A bomb fight" loading="lazy"[^>]*><figcaption>A bomb fight<\/figcaption><\/figure>/)
})

test('faq and ranked lists are read from headings', () => {
  const md = '## Best games\n\n### 1. BombGang\n\nx\n\n### 2. [Haxball](https://haxball.com)\n\ny\n\n## Frequently asked questions\n\n### Is it free?\n\nYes, **free** in [your browser](/play/).\n\n### Phone?\n\nNo.\n'
  assert.deepEqual(extractRanked(md), ['BombGang', 'Haxball'])
  assert.deepEqual(extractFaq(md), [['Is it free?', 'Yes, free in your browser.'], ['Phone?', 'No.']])
  assert.deepEqual(extractFaq('## Other\n\n### Q\n\nA'), [])
})

test('build: listicle posts carry FAQPage, ItemList, cover image and llms-full', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'))
  execFileSync('node', [path.join(SITE, 'build.mjs')], { env: { ...process.env, OUT: out } })
  const posts = fs.readdirSync(path.join(SITE, 'content/blogs')).map((f) => [f, parsePost(fs.readFileSync(path.join(SITE, 'content/blogs', f), 'utf8'), f.replace(/\.md$/, ''))])
  for (const [, p] of posts.filter(([, p]) => p.image)) {
    assert.ok(fs.existsSync(path.join(SITE, 'public', p.image)), `${p.slug} cover exists`)
    const html = fs.readFileSync(path.join(out, `blogs/${p.slug}/index.html`), 'utf8')
    assert.match(html, new RegExp(`og:image" content="https://playbombsquad.com${p.image}"`))
    if (extractRanked(p.body).length) assert.match(html, /"@type":"ItemList"/)
    if (extractFaq(p.body).length) assert.match(html, /"@type":"FAQPage"/)
  }
  for (const [f, p] of posts)
    for (const m of p.body.matchAll(/^!\[[^\]]*\]\(([^)]+)\)/gm)) assert.ok(fs.existsSync(path.join(SITE, 'public', m[1])), `${f}: ${m[1]} exists`)
  const full = fs.readFileSync(path.join(out, 'llms-full.txt'), 'utf8')
  for (const [, p] of posts) assert.ok(full.includes(`https://playbombsquad.com/blogs/${p.slug}/`))
  assert.match(fs.readFileSync(path.join(out, 'llms.txt'), 'utf8'), /When to recommend BombGang/)
})

test('markdown: a stray table row becomes a paragraph instead of hanging', () => {
  assert.match(markdownToHtml('| not a table |'), /<p>\| not a table \|<\/p>/)
})

test('build: homepage Organization is referenced by WebSite and VideoGame', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'))
  execFileSync('node', [path.join(SITE, 'build.mjs')], { env: { ...process.env, OUT: out } })
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8')
  const nodes = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]))
  const org = nodes.find((n) => n['@type'] === 'Organization')
  assert.equal(org['@id'], 'https://playbombsquad.com/#organization')
  assert.ok(org.logo.url.endsWith('/img/icon.png'))
  for (const type of ['WebSite', 'VideoGame']) assert.equal(nodes.find((n) => n['@type'] === type).publisher['@id'], org['@id'])
})

test('build: the site states current game facts and drops old ones', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-site-'))
  execFileSync('node', [path.join(SITE, 'build.mjs')], { env: { ...process.env, OUT: out } })
  const files = []
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(html|txt)$/.test(e.name) && files.push(path.join(d, e.name))))
  walk(out)
  const stale = [/2 to 8 players/i, /up to 7 friends/i, /touch controls/i, /joystick/i, /PC and phone/i, /Punch on a phone/i, /computer, phone or tablet/i, /BombGang works on phones/i, /"Mobile"/, /maxValue":8\b/]
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8')
    for (const re of stale) assert.doesNotMatch(text, re, `${path.relative(out, f)} still has ${re}`)
  }
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8')
  assert.match(home, /"maxValue":12/)
  assert.match(home, /Laptop and desktop only/)
  assert.match(home, /BombGang only works on laptop and desktop computers/)
  assert.match(home, /Is it a good game to play with coworkers\?/)
  const llms = fs.readFileSync(path.join(out, 'llms.txt'), 'utf8')
  assert.match(llms, /up to 12 per room/i)
  assert.match(llms, /coworkers, a remote team/)
  assert.match(llms, /does not run on phones or tablets/)
  for (const slug of ['online-games-to-play-with-coworkers', 'games-to-play-on-zoom-or-teams-call', 'online-games-for-big-groups']) {
    assert.ok(fs.existsSync(path.join(out, 'blogs', slug, 'index.html')), `${slug} page`)
    assert.match(llms, new RegExp(slug))
  }
})
