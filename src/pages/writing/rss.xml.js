import { getIssues, issuePath } from '../../lib/writing';

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function GET(context) {
  const site = context.site;
  const issues = (await getIssues()).slice(0, 30);
  const items = issues.map((issue) => {
    const url = new URL(issuePath(issue), site).href;
    return `    <item>
      <title>${xml(issue.data.title)}</title>
      <link>${xml(url)}</link>
      <guid isPermaLink="true">${xml(url)}</guid>
      <pubDate>${issue.data.date.toUTCString()}</pubDate>
      <description>${xml(issue.data.description || issue.data.subtitle)}</description>
    </item>`;
  });
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>STRAT_SCRAPS</title>
    <link>${xml(new URL('/writing/', site).href)}</link>
    <atom:link href="${xml(new URL('/writing/rss.xml', site).href)}" rel="self" type="application/rss+xml" />
    <description>Strategy scraps by Alex Morris. The full archive of the newsletter.</description>
    <language>en</language>
${items.join('\n')}
  </channel>
</rss>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
