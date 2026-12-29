import { getIssues, plainText } from '../../lib/writing';

// Body text per issue, loaded by the archive page the first time someone searches.
export async function GET() {
  const issues = await getIssues();
  const index = Object.fromEntries(issues.map((issue) => [issue.slug, plainText(issue.body)]));
  return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
