import type {Context} from '@netlify/edge-functions';
import {countryCode} from '../../src/preferences.ts';

export default function location(request: Request, context: Context): Response {
  const headers = {'Cache-Control': 'private, no-store', 'Netlify-CDN-Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8'};
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers: {...headers, Allow: 'GET, HEAD'}});
  const country = countryCode(context.geo?.country?.code);
  return new Response(request.method === 'HEAD' ? null : JSON.stringify({country}), {headers});
}
