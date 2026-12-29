#!/usr/bin/env node
// Mirrors the public Substack archive into this repo.
//
//   node scripts/sync-substack.mjs            new posts + re-check the newest few
//   node scripts/sync-substack.mjs --all      re-convert every post
//   node scripts/sync-substack.mjs --files    also copy attached files (PDFs etc.)
//   node scripts/sync-substack.mjs --cache d  read/write raw API responses in dir d
//
// Each free post becomes src/content/writing/<slug>.md. Its images and cover
// are downloaded into public/writing/ so the page does not depend on
// Substack's servers. Paid posts are skipped. Attached files keep their
// Substack link unless --files is passed, because this repo is public and
// some attachments are other people's work.

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const PUB = 'https://stratscraps.substack.com';
const PUB_HOST = new URL(PUB).host;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'src/content/writing');
const PUBLIC_DIR = path.join(ROOT, 'public');
const POPULAR_FILE = path.join(ROOT, 'src/data/writing-popular.json');
const POPULAR_COUNT = 6;
const IMG_BASE = '/writing/img';
const FILE_BASE = '/writing/files';
const RECHECK_NEWEST = 5;
const IMG_WIDTH = 1456; // the widest size Substack itself serves in a post
const UA = 'Mozilla/5.0 (compatible; archive-sync)';

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const MIRROR_FILES = args.includes('--files');
const MAX_FILE_BYTES = 50 * 1024 * 1024; // GitHub rejects files over 100 MB and warns from 50 MB
const cacheDir = args.includes('--cache') ? path.resolve(args[args.indexOf('--cache') + 1]) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, { tries = 6 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow' });
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
      if (![429, 500, 502, 503, 504].includes(res.status)) throw lastErr;
    } catch (err) {
      lastErr = err;
      if (/HTTP 4(0[0-9]|1[0-9])/.test(String(err.message)) && !/HTTP 429/.test(String(err.message))) throw err;
    }
    await sleep(2000 * (i + 1));
  }
  throw lastErr;
}

async function getJson(url, cacheName) {
  const cacheFile = cacheDir && cacheName ? path.join(cacheDir, cacheName) : null;
  if (cacheFile && existsSync(cacheFile)) return JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  const data = await (await request(url)).json();
  if (cacheFile) await fs.writeFile(cacheFile, JSON.stringify(data));
  await sleep(350);
  return data;
}

async function listArchive() {
  const posts = [];
  let cursor = null;
  do {
    const url = `${PUB}/api/v1/archive?sort=new&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page = await (await request(url)).json();
    posts.push(...page.posts);
    cursor = page.posts.length ? page.nextCursor : null;
    await sleep(300);
  } while (cursor);
  return posts;
}

// ---------- assets ----------

const EXT_BY_TYPE = {
  'image/webp': '.webp', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
  'image/avif': '.avif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'application/epub+zip': '.epub',
};

const safeName = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'file';

// The original upload behind a Substack CDN url.
function originalImageUrl(src) {
  let url = src;
  for (let i = 0; i < 3; i++) {
    const m = /\/image\/fetch\/[^/]*\/(https?(?:%3A|:).+)$/i.exec(url);
    if (!m) break;
    url = /^https?%3A/i.test(m[1]) ? decodeURIComponent(m[1]) : m[1];
  }
  return url;
}

const cdnUrl = (original, transform) =>
  `https://substackcdn.com/image/fetch/${transform}/${encodeURIComponent(original)}`;

// Downloads url to <dir>/<base><ext>, reusing an earlier download of the same base name.
async function saveAsset(url, dirAbs, base, counters, maxBytes = 0) {
  await fs.mkdir(dirAbs, { recursive: true });
  const existing = (await fs.readdir(dirAbs)).find((f) => f.slice(0, f.lastIndexOf('.')) === base);
  if (existing) return existing;
  const res = await request(url);
  if (maxBytes && Number(res.headers.get('content-length') || 0) > maxBytes) {
    await res.body?.cancel();
    throw new Error(`larger than ${Math.round(maxBytes / 1e6)} MB`);
  }
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const ext = EXT_BY_TYPE[type] || path.extname(new URL(url).pathname) || '.bin';
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(path.join(dirAbs, base + ext), buf);
  counters.downloaded++;
  counters.bytes += buf.length;
  return base + ext;
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  }));
}

// ---------- html -> markdown ----------

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrsOf = ($el) => { try { return JSON.parse($el.attr('data-attrs') || '{}'); } catch { return {}; } };

function localPostLink(href, slugs) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.host !== PUB_HOST) return null;
  const m = /^\/p\/([^/]+)\/?$/.exec(u.pathname);
  if (!m || !slugs.has(m[1])) return null;
  return `/writing/${m[1]}/`;
}

const isSubstackChrome = (href) => {
  let u;
  try { u = new URL(href); } catch { return false; }
  const own = u.host === PUB_HOST || (u.host === 'open.substack.com' && u.pathname.startsWith('/pub/stratscraps'));
  return own && (/\/subscribe|\/comments|\/chat/.test(u.pathname) || /action=share/.test(u.search) || u.pathname === '/');
};

async function convert(post, slugs, counters, notes) {
  const slug = post.slug;
  const $ = cheerio.load(`<div id="root">${post.body_html || ''}</div>`, null, false);
  const root = $('#root');
  const imgDirAbs = path.join(PUBLIC_DIR, IMG_BASE, slug);
  const jobs = [];
  const raw = (html) => `<div data-raw="1">${html}</div>`;
  const note = (what) => { notes.push(`${slug}: ${what}`); };

  // Substack-only widgets that have no meaning off-platform.
  root.find('.subscription-widget-wrap-editor, .subscription-widget-wrap, .community-chat').remove();
  root.find('label.hide-text').remove();

  root.find('.poll-embed').each((_, el) => {
    note('poll removed (lives only on Substack)');
    $(el).replaceWith(`<p><em>[A reader poll ran here in the <a href="${esc(post.canonical_url)}">original issue</a>.]</em></p>`);
  });

  root.find('.captioned-button-wrap').each((_, el) => {
    const $el = $(el);
    const btn = $el.find('a.button').first();
    if (!btn.length || isSubstackChrome(btn.attr('href') || '')) $el.remove();
    else $el.replaceWith(`${$el.find('.preamble').html() || ''}<p><a href="${esc(btn.attr('href'))}">${esc(btn.text().trim())}</a></p>`);
  });

  root.find('p.button-wrapper').each((_, el) => {
    const $el = $(el);
    const a = attrsOf($el);
    const href = a.url || $el.find('a').attr('href') || '';
    const text = (a.text || $el.text()).trim();
    if (!href || isSubstackChrome(href)) $el.remove();
    else $el.replaceWith(`<p><strong><a href="${esc(href)}">${esc(text)} &rarr;</a></strong></p>`);
  });

  // Images.
  const figure = (a, $img, caption, link) => {
    const original = originalImageUrl(a.src || $img.attr('src') || '');
    let base = safeName(path.basename(new URL(original).pathname).replace(/\.[a-z0-9]+$/i, ''));
    // Two different images must never share a file name.
    const clash = jobs.find((j) => j.base === base && j.original !== original);
    if (clash) base = `${base.slice(0, 60)}-${createHash('sha1').update(original).digest('hex').slice(0, 8)}`;
    let w = Number($img.attr('width') || a.width) || null;
    let h = Number($img.attr('height') || a.height) || null;
    if (w && h && w > IMG_WIDTH) { h = Math.round((h * IMG_WIDTH) / w); w = IMG_WIDTH; }
    const token = `@@IMG${jobs.length}@@`;
    jobs.push({ token, original, url: cdnUrl(original, `w_${IMG_WIDTH},c_limit,f_webp,q_auto:good,fl_progressive:steep`), base });
    const img = `<img src="${token}" alt="${esc(a.alt || $img.attr('alt') || '')}"${w && h ? ` width="${w}" height="${h}"` : ''} loading="lazy" decoding="async">`;
    const body = link ? `<a href="${esc(link)}">${img}</a>` : img;
    return `<figure>${body}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  };

  root.find('.captioned-image-container').each((_, el) => {
    const $el = $(el);
    const $img = $el.find('img').first();
    if (!$img.length) { $el.remove(); return; }
    const a = attrsOf($img);
    const caption = ($el.find('figcaption').html() || '').trim();
    const link = a.href ? localPostLink(a.href, slugs) || a.href : null;
    $el.replaceWith(raw(figure(a, $img, caption, link)));
  });

  root.find('.image-gallery-embed').each((_, el) => {
    const $el = $(el);
    const g = attrsOf($el).gallery || {};
    const figs = (g.images || []).map((im) => figure({ src: originalImageUrl(im.src) }, $('<img>'), '', null));
    const cap = g.caption ? `<p class="gallery-caption">${esc(g.caption)}</p>` : '';
    $el.replaceWith(raw(`<div class="gallery">${figs.join('')}</div>${cap}`));
  });

  // Attached files.
  root.find('.file-embed-wrapper').each((_, el) => {
    const $el = $(el);
    const href = $el.find('a.file-embed-button').first().attr('href');
    const title = $el.find('.file-embed-details-h1').text().trim() || 'Attachment';
    const meta = $el.find('.file-embed-details-h2').text().trim();
    if (!href) { $el.remove(); return; }
    let token = href;
    if (MIRROR_FILES) {
      token = `@@FILE${jobs.length}@@`;
      jobs.push({ token, url: href, base: safeName(title), file: true });
    } else {
      counters.filesLeftRemote++;
    }
    $el.replaceWith(`<p><strong><a href="${token}">${esc(title)}</a></strong>${meta ? ` <em>(${esc(meta)})</em>` : ''}</p>`);
  });

  // Embeds from other services stay as embeds; Substack-native cards become plain links.
  const frame = (src, cls, title) => raw(`<div class="embed ${cls}"><iframe src="${esc(src)}" title="${esc(title)}" loading="lazy" allowfullscreen></iframe></div>`);
  root.find('.youtube-wrap').each((_, el) => {
    const id = attrsOf($(el)).videoId;
    $(el).replaceWith(frame(`https://www.youtube-nocookie.com/embed/${id}`, 'embed-video', 'YouTube video'));
  });
  root.find('.vimeo-wrap').each((_, el) => {
    const id = attrsOf($(el)).videoId;
    $(el).replaceWith(frame(`https://player.vimeo.com/video/${id}`, 'embed-video', 'Vimeo video'));
  });
  root.find('iframe.spotify-wrap').each((_, el) => {
    $(el).replaceWith(frame($(el).attr('src'), 'embed-audio', attrsOf($(el)).title || 'Spotify'));
  });
  root.find('.apple-podcast-container').each((_, el) => {
    const $f = $(el).find('iframe').first();
    const a = attrsOf($f);
    $(el).replaceWith(frame(a.url || $f.attr('src'), 'embed-audio', a.title || 'Apple Podcasts'));
  });
  root.find('.twitter-embed').each((_, el) => {
    const a = attrsOf($(el));
    $(el).replaceWith(`<blockquote><p>${esc(a.full_text || '').replace(/\n+/g, '<br>')}</p><p>&mdash; <a href="${esc(a.url)}">${esc(a.name || a.username || 'Tweet')}</a></p></blockquote>`);
  });
  root.find('.instagram-embed-wrap').each((_, el) => {
    const a = attrsOf($(el));
    $(el).replaceWith(`<p><a href="https://www.instagram.com/p/${esc(a.instagram_id)}/">${esc(a.title || 'Instagram post')}</a></p>`);
  });
  root.find('.embedded-post-wrap').each((_, el) => {
    const a = attrsOf($(el));
    const href = localPostLink(a.url || '', slugs) || a.url;
    const teaser = (a.truncated_body_text || '').trim();
    $(el).replaceWith(`<blockquote><p><strong><a href="${esc(href)}">${esc(a.title || href)}</a></strong>${a.publication_name ? ` &middot; ${esc(a.publication_name)}` : ''}</p>${teaser ? `<p>${esc(teaser)}</p>` : ''}</blockquote>`);
  });
  root.find('.digest-post-embed').each((_, el) => {
    const a = attrsOf($(el));
    const href = localPostLink(a.canonical_url || a.url || '', slugs) || a.canonical_url || a.url;
    if (!href) { note('linked-post card without a url removed'); $(el).remove(); return; }
    $(el).replaceWith(`<blockquote><p><strong><a href="${esc(href)}">${esc(a.title || href)}</a></strong></p>${a.caption ? `<p>${esc(a.caption)}</p>` : ''}</blockquote>`);
  });
  root.find('.embedded-publication-wrap').each((_, el) => {
    const a = attrsOf($(el));
    $(el).replaceWith(`<blockquote><p><strong><a href="${esc(a.base_url)}">${esc(a.name)}</a></strong>${a.author_name ? ` &middot; ${esc(a.author_name)}` : ''}</p>${a.hero_text ? `<p>${esc(a.hero_text)}</p>` : ''}</blockquote>`);
  });
  root.find('div.comment').each((_, el) => {
    const a = attrsOf($(el));
    const c = a.comment || {};
    if (!c.body) { $(el).remove(); return; }
    $(el).replaceWith(`<blockquote><p>${esc(c.body).replace(/\n+/g, '<br>')}</p>${c.name ? `<p>&mdash; ${esc(c.name)}</p>` : ''}</blockquote>`);
  });
  root.find('.mention-wrap').each((_, el) => {
    const a = attrsOf($(el));
    const next = el.next && el.next.type === 'text' ? el.next.data : '';
    const gap = /^[\p{L}\p{N}]/u.test(next) ? ' ' : '';
    $(el).replaceWith((a.url ? `<a href="${esc(a.url)}">${esc(a.name)}</a>` : esc(a.name || '')) + gap);
  });
  root.find('.pullquote, .callout-block').each((_, el) => {
    $(el).replaceWith(`<blockquote>${$(el).html()}</blockquote>`);
  });
  root.find('iframe').each((_, el) => {
    if ($(el).closest('[data-raw]').length) return;
    note(`unrecognised iframe kept as a link: ${$(el).attr('src')}`);
    $(el).replaceWith(`<p><a href="${esc($(el).attr('src'))}">${esc($(el).attr('src'))}</a></p>`);
  });

  // Preformatted blocks are used as spaced text boxes, often with links and emphasis inside.
  // They stay as raw <pre> so the spacing and the links both survive.
  root.find('pre').each((_, el) => {
    const $el = $(el);
    const $code = $el.children('code');
    const inner = $code.length === 1 && $el.contents().length === 1 ? $code.html() : $el.html();
    $el.replaceWith(raw(`<pre>${inner}</pre>`));
  });

  // Footnotes.
  root.find('a.footnote-anchor').each((_, el) => {
    // The number is kept as text because the converter discards empty elements.
    const n = esc($(el).text().trim());
    $(el).replaceWith(`<span data-fnref="${n}">${n}</span>`);
  });
  root.find('div.footnote').each((_, el) => {
    const $el = $(el);
    const n = $el.find('a.footnote-number').first().text().trim();
    $el.replaceWith(`<div data-fn="${esc(n)}">${$el.find('.footnote-content').html() || ''}</div>`);
  });

  // Links between issues stay inside the archive.
  root.find('a[href]').each((_, el) => {
    const local = localPostLink($(el).attr('href'), slugs);
    if (local) $(el).attr('href', local);
  });

  // The page title is the h1, so body headings move down one level.
  for (let level = 5; level >= 1; level--) {
    root.find(`h${level}`).each((_, el) => { el.tagName = `h${level + 1}`; });
  }

  // Anything still pointing at a Substack-hosted image that the rules above missed.
  root.find('img').each((_, el) => {
    if ($(el).closest('[data-raw]').length) return;
    const src = $(el).attr('src') || '';
    if (!src) { $(el).remove(); return; }
    $(el).replaceWith(raw(figure({ src: originalImageUrl(src) }, $(el), '', null)));
  });
  root.find('image, svg, button, form, input').remove();

  // Download every asset, then swap the placeholders for local paths.
  let html = root.html();
  const fileDirAbs = path.join(PUBLIC_DIR, FILE_BASE, slug);
  await pool(jobs, 6, async (job) => {
    try {
      const name = await saveAsset(job.url, job.file ? fileDirAbs : imgDirAbs, job.base, counters, job.file ? MAX_FILE_BYTES : 0);
      job.local = `${job.file ? FILE_BASE : IMG_BASE}/${slug}/${name}`;
    } catch (err) {
      job.local = job.url;
      counters.failed++;
      note(`asset not downloaded, still remote: ${job.url} (${err.message})`);
    }
  });
  for (const job of jobs) html = html.split(job.token).join(job.local);

  const td = new TurndownService({ headingStyle: 'atx', hr: '---', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  td.use(gfm);
  // Literal angle brackets and entities in the text must not turn into markup.
  const escapeMarkdown = td.escape.bind(td);
  td.escape = (text) => escapeMarkdown(text)
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/^(\s*\d+)\) /gm, '$1\\) '); // "1) ..." typed by hand is text, not a list
  td.addRule('raw', {
    filter: (node) => node.nodeName === 'DIV' && node.getAttribute('data-raw') === '1',
    replacement: (_c, node) => `\n\n${node.innerHTML}\n\n`,
  });
  td.addRule('fnref', {
    filter: (node) => node.nodeName === 'SPAN' && node.hasAttribute('data-fnref'),
    replacement: (_c, node) => `[^${node.getAttribute('data-fnref')}]`,
  });
  td.addRule('fn', {
    filter: (node) => node.nodeName === 'DIV' && node.hasAttribute('data-fn'),
    replacement: (content, node) => `\n\n[^${node.getAttribute('data-fn')}]: ${content.trim().replace(/\n/g, '\n    ') || '&nbsp;'}\n\n`,
  });
  td.addRule('colour', {
    filter: (node) => node.nodeName === 'SPAN' && node.hasAttribute('data-color'),
    replacement: (content, node) => (content.trim() ? `<span style="color:${node.getAttribute('data-color')}">${content}</span>` : content),
  });
  td.addRule('mark', {
    filter: 'mark',
    replacement: (content) => (content.trim() ? `<mark>${content}</mark>` : content),
  });
  td.keep(['sup', 'sub']);

  const markdown = td.turndown(html).replace(/\n{3,}/g, '\n\n').trim() + '\n';
  const imageJobs = jobs.filter((j) => !j.file);
  return {
    markdown,
    images: imageJobs.length,
    distinctImages: new Set(imageJobs.map((j) => j.original)).size,
    files: jobs.filter((j) => j.file).length,
  };
}

// ---------- write ----------

const yamlValue = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));

async function writePost(listed, slugs, counters, notes) {
  const slug = listed.slug;
  const post = await getJson(`${PUB}/api/v1/posts/${slug}`, `${slug}.json`);
  if (!post.body_html) { notes.push(`${slug}: no public body, skipped`); return false; }

  const { markdown, images, distinctImages, files } = await convert(post, slugs, counters, notes);

  let cover = null;
  if (post.cover_image) {
    try {
      const name = await saveAsset(
        cdnUrl(originalImageUrl(post.cover_image), 'w_1200,c_limit,f_jpg,q_auto:good'),
        path.join(PUBLIC_DIR, IMG_BASE, slug), 'cover', counters,
      );
      cover = `${IMG_BASE}/${slug}/${name}`;
    } catch (err) {
      counters.failed++;
      notes.push(`${slug}: cover not downloaded (${err.message})`);
    }
  }

  const front = {
    title: post.title || slug,
    subtitle: post.subtitle || '',
    slug,
    date: post.post_date,
    updated: post.updated_at || post.post_date,
    description: (post.description || post.truncated_body_text || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    cover,
    tags: (listed.postTags || []).map((t) => String(t.name).trim()).filter(Boolean),
    wordcount: post.wordcount || 0,
    images,
    distinctImages,
    attachments: files,
    substackId: post.id,
    substackUrl: post.canonical_url || `${PUB}/p/${slug}`,
  };
  const yaml = Object.entries(front).map(([k, v]) => `${k}: ${yamlValue(v)}`).join('\n');
  const out = `---\n${yaml}\n---\n\n${markdown}`;
  const file = path.join(CONTENT_DIR, `${slug}.md`);
  const before = existsSync(file) ? await fs.readFile(file, 'utf8') : null;
  if (before === out) return false;
  await fs.writeFile(file, out);
  return true;
}

async function main() {
  await fs.mkdir(CONTENT_DIR, { recursive: true });
  if (cacheDir) await fs.mkdir(cacheDir, { recursive: true });

  const listing = await listArchive();
  const free = listing.filter((p) => p.audience === 'everyone');
  const paid = listing.filter((p) => p.audience !== 'everyone');
  const slugs = new Set(free.map((p) => p.slug));

  const todo = free.filter((p, i) => ALL || i < RECHECK_NEWEST || !existsSync(path.join(CONTENT_DIR, `${p.slug}.md`)));
  const counters = { downloaded: 0, bytes: 0, failed: 0, filesLeftRemote: 0 };
  const notes = [];
  let written = 0;

  for (const [i, p] of todo.entries()) {
    if (await writePost(p, slugs, counters, notes)) written++;
    if ((i + 1) % 20 === 0) console.log(`  ${i + 1}/${todo.length} checked`);
  }

  // The most-liked issues, for the "start here" list. Only the slugs are stored, so the
  // file (and the site) changes when the line-up changes, not on every new like.
  const popular = [...free]
    .sort((a, b) => (b.reaction_count || 0) - (a.reaction_count || 0) || b.post_date.localeCompare(a.post_date))
    .slice(0, POPULAR_COUNT)
    .map((p) => p.slug);
  await fs.writeFile(POPULAR_FILE, `${JSON.stringify(popular, null, 2)}\n`);

  console.log(`Archive lists ${listing.length} posts: ${free.length} free, ${paid.length} paid (skipped).`);
  console.log(`Checked ${todo.length}, wrote ${written}. Assets downloaded: ${counters.downloaded} (${(counters.bytes / 1e6).toFixed(1)} MB), failed: ${counters.failed}.`);
  if (counters.filesLeftRemote) console.log(`Attached files left on Substack: ${counters.filesLeftRemote} (pass --files to copy them).`);
  if (paid.length) console.log(`Paid, not mirrored: ${paid.map((p) => p.slug).join(', ')}`);
  if (notes.length) console.log(`Notes:\n${notes.map((n) => `  - ${n}`).join('\n')}`);
  if (counters.failed) process.exitCode = 1;
}

main().catch((err) => { console.error(err); process.exit(1); });
