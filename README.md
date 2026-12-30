# Alex Morris Website

Split-screen portfolio site with Public Works (dark) and Private Works (light) sections.

## Quick Start

```bash
# Install dependencies
npm install

# Run development server
npm run dev

# Build for production
npm run build
```

## Deploy to Vercel

### First Time Setup

1. **Push to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/alex-morris-website.git
   git push -u origin main
   ```

2. **Connect to Vercel:**
   - Go to [vercel.com](https://vercel.com)
   - Click "Add New Project"
   - Import your GitHub repository
   - Vercel auto-detects Astro — click "Deploy"

3. **Add Custom Domain:**
   - In Vercel dashboard → Settings → Domains
   - Add your domain and follow DNS instructions

### Pushing Updates

After making changes:

```bash
git add .
git commit -m "Update content"
git push
```

Vercel automatically rebuilds and deploys on every push to `main`.

---

## Editing Content

### Public Works Links

Edit `src/data/public-works.json`, or use `/admin`. Builds live in `src/data/builds.json`;
put new ones first. `/builds` redirects to that section. Each work looks like:

```json
{
  "name": "Signal",
  "url": "https://example.com",
  "description": "One line.",
  "image": "/works/photos/camera-pigeon.webp",
  "alt": "A pigeon with camera lenses for an eye",
  "preview": "/works/previews/camera-pigeon.webp",
  "imageSource": "https://www.are.na/block/15238741"
}
```

The photo should not illustrate the title; the title should explain the photo. Use one at
least 800px wide, in any shape: rows are worked out from the photos' proportions when the
site builds. `preview` replaces the photo on hover: a screenshot of the linked page, cropped to
the photo's shape. It is optional, and has to be retaken when that page changes. `imageSource` records where the photo came from and is not shown yet.

### Private Works Accordions

Edit `src/pages/private-works/index.astro`:

```javascript
const sections = [
  {
    id: 'clients',
    title: 'Past Clients',
    content: `<p>Your HTML content here</p>`
  },
  // Add more sections...
];
```

### Logo

Replace `public/logo.svg` with your actual logo file.

### Colors

Edit `src/styles/global.css`:

```css
:root {
  --color-dark: #1a1a1a;
  --color-light: #fafafa;
  --color-accent: #4CAF7C;
}
```

---

## Project Structure

```
alex-morris-website/
├── public/
│   ├── logo.svg
│   └── favicon.svg
├── src/
│   ├── layouts/
│   │   └── Layout.astro
│   ├── pages/
│   │   ├── index.astro          # Homepage (split screen)
│   │   ├── public-works/
│   │   │   └── index.astro      # Public Works page
│   │   └── private-works/
│   │       └── index.astro      # Private Works page
│   └── styles/
│       └── global.css
├── astro.config.mjs
└── package.json
```

---

## Workflow Summary

1. Edit `.astro` files or CSS
2. Test locally with `npm run dev`
3. Commit and push: `git add . && git commit -m "message" && git push`
4. Vercel deploys automatically

Built with [Astro](https://astro.build) • Deployed on [Vercel](https://vercel.com)

---

## Newsletter Archive (`/writing`)

Every free STRAT_SCRAPS issue is mirrored from Substack into this repo, so the
archive keeps working whatever happens to Substack.

- `src/content/writing/<slug>.md` holds one issue per file (Markdown plus front matter).
- `public/writing/img/<slug>/` holds that issue's images, saved at the size Substack displays them.
- `src/pages/writing/` renders the index, the issue pages, the RSS feed and the search index.

### How visitors find things

- **Start here** lists the six most-liked issues. The monthly sync keeps
  `src/data/writing-popular.json` current.
- **Browse by theme** comes from `src/data/writing-themes.json`, a copy of the themes and
  pieces on stratscraps.net. It is edited by hand: the sync does not sort new issues into
  themes. `slug` is the issue; `start` is the piece's opening words, copied exactly, so
  the link can scroll to them.
- **All issues** leads with each issue's subtitle, because the titles are nearly identical.
- **Search** covers the full text, or jumps to an issue by number ("43", "v43").

### Keeping it in sync

A scheduled Claude task, "Sync STRAT_SCRAPS archive", runs on the 1st of each month. It copies any
new issue, re-checks the five newest for edits, builds and verifies the site, and pushes
to `main`, which triggers the normal deploy. Pause or edit it in Claude's scheduled tasks.

It does not run on GitHub Actions because Substack refuses requests from GitHub's servers.

To run it yourself:

```bash
npm run sync            # new issues, plus a re-check of the newest five
npm run sync -- --all   # re-convert every issue
npm run sync -- --files # also copy attached files (PDFs etc.) into public/writing/files
npm run build && npm run verify
```

`npm run verify` checks the built site: every issue has a page, every image is
served from this site, no archive link is broken, and no page is shorter than
Substack's own word count.

### What is not mirrored

- Paid issues. This repo is public, so they are skipped.
- Attached files, unless `--files` is passed. Their links still point at Substack.
- Polls and subscribe/share buttons, which only work on Substack.
