#!/usr/bin/env node
// Checks the built archive in dist/ against the mirrored issues.
//
//   npm run build && node scripts/verify-archive.mjs
//
// For every issue it confirms that the page was built, that the image count
// matches what the sync recorded, that no image still loads from Substack,
// that every local image and file exists, and that the word count is close to
// the count Substack reports.

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'src/content/writing');
const DIST = path.join(ROOT, 'dist');
const WORD_TOLERANCE = 0.1;

const front = (text, key) => {
  const m = new RegExp(`^${key}: (.*)$`, 'm').exec(text.split('\n---')[0]);
  return m ? JSON.parse(m[1]) : undefined;
};
const words = (s) => s.split(/\s+/).filter(Boolean).length;

const problems = [];
const wordGaps = [];
let pages = 0, images = 0, totalWords = 0, substackWords = 0;

for (const file of (await fs.readdir(CONTENT_DIR)).filter((f) => f.endsWith('.md')).sort()) {
  const text = await fs.readFile(path.join(CONTENT_DIR, file), 'utf8');
  const slug = front(text, 'slug');
  const page = path.join(DIST, 'writing', slug, 'index.html');
  if (!existsSync(page)) { problems.push(`${slug}: page not built`); continue; }
  pages++;

  const $ = cheerio.load(await fs.readFile(page, 'utf8'));
  const article = $('article.prose');
  if (!article.length) { problems.push(`${slug}: no article body`); continue; }

  const imgs = article.find('img');
  images += imgs.length;
  const distinct = new Set(imgs.map((_, el) => $(el).attr('src')).get()).size;
  if (distinct !== front(text, 'distinctImages')) {
    problems.push(`${slug}: ${distinct} different images on the page, ${front(text, 'distinctImages')} in the Substack original`);
  }
  if (imgs.length !== front(text, 'images')) {
    problems.push(`${slug}: ${imgs.length} images on the page, ${front(text, 'images')} recorded by the sync`);
  }
  imgs.each((_, el) => {
    const src = $(el).attr('src') || '';
    if (/^(https?:)?\/\//.test(src)) problems.push(`${slug}: image still remote: ${src.slice(0, 120)}`);
    else if (!existsSync(path.join(DIST, decodeURIComponent(src)))) problems.push(`${slug}: image missing: ${src}`);
  });
  article.find('a[href^="/writing/"]').each((_, el) => {
    const href = decodeURIComponent(($(el).attr('href') || '').split('#')[0]);
    const target = path.join(DIST, href);
    if (!existsSync(target)) problems.push(`${slug}: broken link: ${href}`);
  });

  article.find('.footnotes h2, [data-footnote-backref]').remove();
  const got = words(article.text());
  const want = front(text, 'wordcount') || 0;
  totalWords += got;
  substackWords += want;
  // Substack's count leaves out captions, footnotes and embeds, so the built page runs longer.
  // A page that comes out shorter is the one that signals lost text.
  if (want >= 50 && (want - got) / want > WORD_TOLERANCE) wordGaps.push({ slug, got, want });
}

console.log(`${pages} pages, ${images} images, ${totalWords} words built (Substack reports ${substackWords}).`);
if (wordGaps.length) {
  console.log(`Built text is more than ${WORD_TOLERANCE * 100}% shorter than Substack's count in ${wordGaps.length} issues:`);
  for (const g of wordGaps) console.log(`  - ${g.slug}: ${g.got} built, ${g.want} on Substack`);
}
if (problems.length) {
  console.log(`${problems.length} problems:`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log('No missing pages, missing images, remote images or broken archive links.');
