import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

export default defineConfig({
  integrations: [mdx()],
  site: 'https://www.stratscraps.com',
  // Newsletter issues are mirrored as written; don't restyle their punctuation.
  markdown: { smartypants: false },
});
