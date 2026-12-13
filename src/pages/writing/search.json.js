import { getIssues, plainText } from '../../lib/writing';

// Lower-cased body text per issue, loaded by the archive page the first time someone searches.
export async function GET() {
  const issues = await getIssues();
  const index = Object.fromEntries(issues.map((issue) => [issue.slug, plainText(issue.body).toLowerCase()]));
  return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
