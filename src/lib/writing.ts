import { getCollection, type CollectionEntry } from 'astro:content';
import themesData from '../data/writing-themes.json';
import popularSlugs from '../data/writing-popular.json';

export type Issue = CollectionEntry<'writing'>;
type PieceLink = { slug: string; start?: string };
type Piece = { title: string; issues: PieceLink[] };
type Theme = { title: string; slug: string; pieces: Piece[] };

export const SUBSTACK_URL = 'https://stratscraps.substack.com/';

// The pieces from stratscraps.net, grouped by theme. `start` is the piece's opening words in that issue.
export const themes = themesData as Theme[];

// Every mirrored issue, newest first.
export async function getIssues(): Promise<Issue[]> {
  const issues = await getCollection('writing');
  return issues.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export const getPopular = (issues: Issue[]): Issue[] =>
  popularSlugs.flatMap((slug) => issues.find((i) => i.slug === slug) ?? []);

export const issuePath = (issue: Issue) => `/writing/${issue.slug}/`;

// Links to a piece inside an issue. The text fragment scrolls to its opening words;
// browsers without support for it open the issue at the top.
export const piecePath = ({ slug, start }: PieceLink) =>
  `/writing/${slug}/${start ? `#:~:text=${encodeURIComponent(start).replace(/-/g, '%2D')}` : ''}`;

const isIssueNumber = (s: string) => /^(vol(ume)?|v|no|#)?\.?\s*\d+\.?$/i.test(s);

// Issue titles are variations on "STRAT_SCRAPS v43"; the subtitle is what tells them apart.
export function headline(issue: Issue): string {
  const subtitle = issue.data.subtitle.trim();
  return subtitle && !isIssueNumber(subtitle) ? subtitle : issue.data.title.trim();
}

// The line that goes with the headline: the newsletter's own title for the issue.
export function label(issue: Issue): string {
  const title = issue.data.title.trim();
  const subtitle = issue.data.subtitle.trim();
  if (headline(issue) !== title) return title;
  return isIssueNumber(subtitle) ? subtitle : '';
}

export function issueNumber(issue: Issue): string {
  const match = /(\d+)(?!.*\d)/.exec(`${issue.data.title} ${isIssueNumber(issue.data.subtitle.trim()) ? issue.data.subtitle : ''}`);
  return match ? String(Number(match[1])) : '';
}

// Themed pieces that appear in this issue, and up to `max` others from the same themes.
export function themesFor(issue: Issue, max = 5) {
  return themes
    .filter((theme) => theme.pieces.some((p) => p.issues.some((i) => i.slug === issue.slug)))
    .map((theme) => {
      const others = theme.pieces.filter((p) => !p.issues.some((i) => i.slug === issue.slug));
      const from = Math.max(0, theme.pieces.findIndex((p) => p.issues.some((i) => i.slug === issue.slug)));
      const offset = others.length ? from % others.length : 0;
      return { theme, more: [...others.slice(offset), ...others.slice(0, offset)].slice(0, max) };
    });
}

export const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

// Body text with markup removed, for search and feeds.
export function plainText(markdown: string): string {
  return markdown
    .replace(/```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\^[^\]]+\]:?/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>~|])/g, '$1')
    .replace(/[*_`#>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
