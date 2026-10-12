import { autoModel, defaultEndpoint, exhaustedCode, exhaustedMessage, freeModels, isFreeModel, providers,
  responseTokenLimits, servedHeaders, unavailableMessage, type ProviderId } from '../chat/provider.ts';

const maxBodyBytes = 256 * 1024;
const fields = new Set(['model', 'messages', 'stream', 'max_tokens', 'temperature', 'top_p', 'stop',
  'tools', 'tool_choice', 'stream_options']);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };

class Rejection extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function failure(status: number, message: string, extra: HeadersInit = {}, code = `http_${status}`): Response {
  return Response.json({ error: { message, type: 'relay_error', code } },
    { status, headers: { ...headers, ...Object.fromEntries(new Headers(extra)) } });
}

async function boundedJSON(body: ReadableStream<Uint8Array> | null, signal: AbortSignal, limit: number): Promise<unknown> {
  if (!body) throw new Rejection(400, 'A JSON body is required.');
  const reader = body.getReader();
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (signal.aborted) throw signal.reason;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new Rejection(413, 'The request is too large.');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new Rejection(400, 'The request must contain valid JSON.'); }
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
}

function completion(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || Object.keys(value).some(key => !fields.has(key))) {
    throw new Rejection(400, 'Unsupported chat parameters.');
  }
  if (value.model !== autoModel.value && !isFreeModel(value.model)) throw new Rejection(400, 'Only the listed free models are allowed.');
  const maxTokens = value.max_tokens ?? 2048;
  if (value.stream !== true || !Number.isInteger(maxTokens) || Number(maxTokens) < 1 ||
      Number(maxTokens) > Math.max(...responseTokenLimits)) throw new Rejection(400, 'Use streaming and at most 4096 response tokens.');
  if (!Array.isArray(value.messages) || !value.messages.length || value.messages.length > 256 ||
      value.messages.some(message => !isRecord(message) ||
        !['system', 'developer', 'user', 'assistant', 'tool'].includes(String(message.role)) ||
        (message.content != null && typeof message.content !== 'string'))) {
    throw new Rejection(400, 'A text conversation is required.');
  }
  // Function schemas are forwarded; execution always belongs to the browser.
  if (value.tools !== undefined && (!Array.isArray(value.tools) || value.tools.length > 16 ||
      value.tools.some(tool => !isRecord(tool) || tool.type !== 'function' || !isRecord(tool.function)))) {
    throw new Rejection(400, 'Only browser function tools are allowed.');
  }
  return { ...value, max_tokens: maxTokens };
}

export type RelayKeys = Partial<Record<ProviderId, string | undefined>>;
/** The AI SDK echoes earlier reasoning as `reasoning_content`; Groq rejects it and tools do not need it. */
function withoutReasoning(message: Record<string, unknown>): Record<string, unknown> {
  const { reasoning_content: _content, reasoning: _reasoning, reasoning_details: _details, ...rest } = message;
  return rest;
}
interface Failure { status: number; retry: number }
const retrySeconds = (value: string | null) => {
  const seconds = Math.ceil(Number(value));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 0;
};
/** A provider may answer 200 and then send only an error event; that is still before any content. */
const errorEvent = (chunk: Uint8Array) => {
  const text = new TextDecoder().decode(chunk);
  return /^data:\s*\{\s*"error"/m.test(text) && !text.includes('"choices"');
};
function exhausted(failures: Failure[]): Response {
  const limited = failures.filter(item => item.status === 429);
  if (limited.length) {
    const waits = limited.map(item => item.retry).filter(Boolean);
    return failure(429, exhaustedMessage, waits.length ? { 'retry-after': String(Math.min(...waits)) } : {}, exhaustedCode);
  }
  if (failures.every(item => item.status === 413)) return failure(413, 'The conversation is too large for the free models.');
  if (failures.every(item => item.status === 504)) return failure(504, 'The free providers did not respond in time.');
  return failure(502, 'The free providers could not be reached.');
}

/**
 * Chain of free upstreams only. Keys come from the environment, are sent only to their own provider
 * and never reach a response, error or log. No transcript, database or tool execution exists here.
 */
export function createChatRelay(options: {
  fetcher?: typeof fetch;
  /** Deadline for the first streamed byte across the whole chain. */
  headerTimeoutMs?: number;
  /** Deadline for one upstream attempt before falling through to the next. */
  attemptTimeoutMs?: number;
  streamTimeoutMs?: number;
  /** Read per request; a provider without a key is skipped. */
  keys?: RelayKeys | (() => RelayKeys);
} = {}): (request: Request) => Promise<Response> {
  const fetcher = options.fetcher ?? fetch;
  return async request => {
    const url = new URL(request.url);
    const models = url.pathname === `${defaultEndpoint}/models`;
    const chat = url.pathname === `${defaultEndpoint}/chat/completions`;
    if ((!models && !chat) || url.search) return failure(404, 'Unknown chat endpoint.');
    const method = models ? 'GET' : 'POST';
    if (request.method !== method) return failure(405, 'Unsupported method.', { allow: method });
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return failure(403, 'Use the chat endpoint on this site.');
    if (chat && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return failure(415, 'Use application/json.');
    }
    if (chat && Number(request.headers.get('content-length')) > maxBodyBytes) return failure(413, 'The request is too large.');
    const keys = typeof options.keys === 'function' ? options.keys() : options.keys ?? {};
    const key = (provider: ProviderId) => keys[provider]?.trim() || '';
    const available = freeModels.filter(model => key(model.provider));
    if (models) return Response.json({ data: available.length ? [{ id: autoModel.value }, ...available.map(model => ({ id: model.value }))] : [],
      inference_available: available.length > 0, ...(available.length ? {} : { reason: unavailableMessage }) }, { headers });
    if (!available.length) return failure(503, unavailableMessage, {}, 'cccc_free_unavailable');

    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort(request.signal.reason);
    const timeout = () => { timedOut = true; controller.abort(new DOMException('Chat relay timed out.', 'TimeoutError')); };
    request.signal.addEventListener('abort', abort, { once: true });
    if (request.signal.aborted) abort();
    // Netlify Edge requires response headers within 40 seconds.
    let timer = setTimeout(timeout, options.headerTimeoutMs ?? 35000);
    let streamCleanup = () => {};
    const cleanup = () => { clearTimeout(timer); request.signal.removeEventListener('abort', abort); streamCleanup(); };
    try {
      const payload = completion(await boundedJSON(request.body, controller.signal, maxBodyBytes));
      const chain = available.filter(model => payload.model === autoModel.value || model.value === payload.model);
      if (!chain.length) throw new Rejection(400, 'That model is not available.');
      if (controller.signal.aborted) throw controller.signal.reason;
      const failures: Failure[] = [];
      for (const candidate of chain) {
        // Fall through only before the first streamed byte; after that the stream is never switched.
        const attempt = new AbortController();
        const stop = () => attempt.abort(controller.signal.reason);
        controller.signal.addEventListener('abort', stop, { once: true });
        if (controller.signal.aborted) stop();
        const attemptTimer = setTimeout(() => attempt.abort(new DOMException('Upstream attempt timed out.', 'TimeoutError')), options.attemptTimeoutMs ?? 15000);
        const release = () => { clearTimeout(attemptTimer); controller.signal.removeEventListener('abort', stop); };
        const lost = new Promise<never>((_, reject) => attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true }));
        lost.catch(() => {});
        try {
          const pending = fetcher(`${providers[candidate.provider].base}/chat/completions`, {
            method: 'POST', credentials: 'omit', redirect: 'manual', signal: attempt.signal,
            headers: { accept: 'text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${key(candidate.provider)}` },
            body: JSON.stringify({ ...payload, messages: (payload.messages as Record<string, unknown>[]).map(withoutReasoning),
              model: candidate.value, ...(candidate.effort ? { reasoning_effort: candidate.effort } : {}) }),
          });
          pending.catch(() => {});
          const upstream = await Promise.race([pending, lost]);
          if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
            void upstream.body?.cancel().catch(() => {});
            failures.push({ status: upstream.ok ? 502 : upstream.status, retry: retrySeconds(upstream.headers.get('retry-after')) });
            release(); continue;
          }
          const reader = upstream.body.getReader();
          const first = await Promise.race([reader.read(), lost]);
          if (first.done || errorEvent(first.value)) {
            void reader.cancel().catch(() => {});
            failures.push({ status: 502, retry: 0 });
            release(); continue;
          }
          clearTimeout(attemptTimer);
          clearTimeout(timer);
          timer = setTimeout(timeout, options.streamTimeoutMs ?? 120000);
          let output!: ReadableStreamDefaultController<Uint8Array>;
          const interrupt = () => {
            cleanup();
            void reader.cancel(controller.signal.reason).catch(() => {});
            output.error(new DOMException('Chat stream interrupted.', 'AbortError'));
          };
          streamCleanup = () => { controller.signal.removeEventListener('abort', interrupt); release(); };
          // Preserve bytes and backpressure while propagating client Stop and stream deadlines.
          const body = new ReadableStream<Uint8Array>({
            start(stream) { output = stream; stream.enqueue(first.value); },
            async pull(stream) {
              try {
                const { done, value } = await reader.read();
                if (controller.signal.aborted) throw controller.signal.reason;
                if (done) { cleanup(); stream.close(); reader.releaseLock(); }
                else stream.enqueue(value);
              } catch { cleanup(); stream.error(new DOMException('Chat stream interrupted.', 'AbortError')); }
            },
            async cancel(reason) { controller.abort(reason); cleanup(); await reader.cancel(reason); },
          });
          controller.signal.addEventListener('abort', interrupt, { once: true });
          return new Response(body, { status: 200, headers: { ...headers, 'content-type': 'text/event-stream',
            [servedHeaders.provider]: candidate.provider, [servedHeaders.model]: candidate.value } });
        } catch (error) {
          attempt.abort(); release();
          if (controller.signal.aborted) throw error;
          failures.push({ status: attempt.signal.reason instanceof DOMException && attempt.signal.reason.name === 'TimeoutError' ? 504 : 502, retry: 0 });
        }
      }
      cleanup();
      return exhausted(failures);
    } catch (error) {
      cleanup(); controller.abort();
      if (timedOut) return failure(504, 'The free providers did not respond before the connection deadline.');
      if (request.signal.aborted) return failure(499, 'The chat request was cancelled.');
      return error instanceof Rejection ? failure(error.status, error.message) : failure(502, 'The free providers could not be reached.');
    }
  };
}
