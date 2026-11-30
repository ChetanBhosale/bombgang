import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { markdownToHtml, parsePost } from '../lib.mjs'

const SITE = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('markdown: headings, lists, tables, links and escaping', () => {
  const html = markdownToHtml('## Why <b>?\n\nA **bold** [link](/play/).\n\n- one\n- two\n\n1. a\n2. b\n\n| K | V |\n|---|---|\n| P | Punch |\n\n> quote')
  assert.match(html, /<h2>Why &lt;b&gt;\?<\/h2>/)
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
