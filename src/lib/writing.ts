import { getCollection, type CollectionEntry } from 'astro:content';

export type Issue = CollectionEntry<'writing'>;

export const SUBSTACK_URL = 'https://stratscraps.substack.com/';

// Every mirrored issue, newest first.
export async function getIssues(): Promise<Issue[]> {
  const issues = await getCollection('writing');
  return issues.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export const issuePath = (issue: Issue) => `/writing/${issue.slug}/`;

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
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>~|])/g, '$1')
    .replace(/[*_`#>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
