import { defaultEndpoint, directEndpoint, freeModels, responseTokenLimits,
  freeRestrictionCode, freeRestrictionMessage, isFreeRestriction } from '../chat/provider.ts';

const maxBodyBytes = 256 * 1024;
const fields = new Set(['model', 'messages', 'stream', 'max_tokens', 'temperature', 'top_p', 'stop',
  'tools', 'tool_choice', 'stream_options']);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const free = (model: unknown): model is string => freeModels.some(item => item.value === model);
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
  if (!free(value.model)) throw new Rejection(400, 'Only the listed OpenCode Free models are allowed.');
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

/** Fixed-upstream transport only: no credentials, database, transcript or tool execution. */
export function createChatRelay(options: {
  fetcher?: typeof fetch;
  headerTimeoutMs?: number;
  streamTimeoutMs?: number;
  /** Disabled while OpenCode explicitly restricts anonymous Free inference to its app. */
  inferenceAvailable?: boolean;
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
    if (chat && !options.inferenceAvailable) return failure(403, freeRestrictionMessage, {}, freeRestrictionCode);
    if (models && !options.inferenceAvailable) return Response.json({ data: [], inference_available: false,
      reason: freeRestrictionMessage }, { headers });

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
      const payload = chat ? completion(await boundedJSON(request.body, controller.signal, maxBodyBytes)) : undefined;
      if (controller.signal.aborted) throw controller.signal.reason;
      const upstream = await fetcher(`${directEndpoint}/${models ? 'models' : 'chat/completions'}`, {
        method, headers: { accept: models ? 'application/json' : 'text/event-stream', ...(chat ? { 'content-type': 'application/json' } : {}) },
        body: payload ? JSON.stringify(payload) : undefined, credentials: 'omit', redirect: 'manual', signal: controller.signal,
      });
      if (controller.signal.aborted) throw controller.signal.reason;
      if (!upstream.ok) {
        let restricted = false;
        if (upstream.status === 403 && upstream.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
          try { restricted = isFreeRestriction(await boundedJSON(upstream.body, controller.signal, 64 * 1024)); }
          catch (error) { if (controller.signal.aborted) throw error; }
        } else void upstream.body?.cancel().catch(() => {});
        cleanup();
        const status = upstream.status >= 400 ? upstream.status : 502;
        const retry = upstream.headers.get('retry-after');
        return restricted ? failure(403, freeRestrictionMessage, {}, freeRestrictionCode)
          : failure(status, `OpenCode Free returned HTTP ${upstream.status}.`, retry ? { 'retry-after': retry } : {});
      }
      if (models) {
        let value: unknown;
        try { value = await boundedJSON(upstream.body, controller.signal, 512 * 1024); }
        catch (error) { if (error instanceof Rejection) throw new Rejection(502, 'OpenCode returned an invalid model list.'); throw error; }
        if (!isRecord(value) || !Array.isArray(value.data)) throw new Rejection(502, 'OpenCode returned an invalid model list.');
        cleanup();
        return Response.json({ data: value.data.filter(model => isRecord(model) && free(model.id)).map(model => ({ id: model.id })),
          inference_available: options.inferenceAvailable === true,
          ...(!options.inferenceAvailable ? { reason: freeRestrictionMessage } : {}) }, { headers });
      }
      if (!upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream') || !upstream.body) {
        void upstream.body?.cancel().catch(() => {});
        throw new Rejection(502, 'OpenCode did not return a response stream.');
      }
      clearTimeout(timer);
      timer = setTimeout(timeout, options.streamTimeoutMs ?? 120000);
      const reader = upstream.body.getReader();
      let output!: ReadableStreamDefaultController<Uint8Array>;
      const interrupt = () => {
        cleanup();
        void reader.cancel(controller.signal.reason).catch(() => {});
        output.error(new DOMException('OpenCode stream interrupted.', 'AbortError'));
      };
      streamCleanup = () => controller.signal.removeEventListener('abort', interrupt);
      // Preserve bytes and backpressure while propagating client Stop and stream deadlines.
      const body = new ReadableStream<Uint8Array>({
        start(stream) { output = stream; },
        async pull(stream) {
          try {
            const { done, value } = await reader.read();
            if (controller.signal.aborted) throw controller.signal.reason;
            if (done) { cleanup(); stream.close(); reader.releaseLock(); }
            else stream.enqueue(value);
          } catch { cleanup(); stream.error(new DOMException('OpenCode stream interrupted.', 'AbortError')); }
        },
        async cancel(reason) { controller.abort(reason); cleanup(); await reader.cancel(reason); },
      });
      controller.signal.addEventListener('abort', interrupt, { once: true });
      return new Response(body, { status: upstream.status, headers: { ...headers, 'content-type': 'text/event-stream' } });
    } catch (error) {
      cleanup(); controller.abort();
      if (timedOut) return failure(504, 'OpenCode Free did not respond before the connection deadline.');
      if (request.signal.aborted) return failure(499, 'The chat request was cancelled.');
      return error instanceof Rejection ? failure(error.status, error.message) : failure(502, 'OpenCode Free could not be reached.');
    }
  };
}
