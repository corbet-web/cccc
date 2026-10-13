import {SITE_URL} from '../../strings.ts';

export const prerender = true;

const AI_CRAWLERS = ['GPTBot', 'ChatGPT-User', 'ClaudeBot', 'anthropic-ai', 'CCBot', 'Google-Extended', 'PerplexityBot', 'Applebot-Extended', 'cohere-ai', 'Meta-WebIndexer'];

export async function GET() {
  const lines = ['User-agent: *', 'Allow: /', ''];
  for (const crawler of AI_CRAWLERS) lines.push(`User-agent: ${crawler}`, 'Allow: /', '');
  lines.push(`Sitemap: ${SITE_URL}/sitemap.xml`, '');
  return new Response(lines.join('\n'), {
    headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600'},
  });
}
