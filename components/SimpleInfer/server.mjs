// SimpleInfer — shared local inference gateway (OpenAI-compatible).
// Zero third-party dependencies; default off (start manually / by service).
// Backend: Ollama (/api/chat, /api/embeddings). Only loopback by default.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERSION = '0.1.0';

function loadConfig() {
  const defaults = {
    host: '127.0.0.1',
    port: 11435,
    token: '',
    ollamaUrl: 'http://127.0.0.1:11434',
    timeoutMs: 180000,
    maxConcurrent: 1,
    keepAlive: '15m',
    warmupProfiles: ['fast', 'vision'],
    profiles: { fast: 'qwen2.5:1.5b', vision: 'qwen2.5vl:3b', 'vision-hq': 'qwen3-vl:8b', planner: 'qwen3-vl:8b', embed: '' },
  };
  let fileCfg = {};
  try {
    const p = process.env.SIMPLE_INFER_CONFIG || path.join(__dirname, 'config.json');
    if (fs.existsSync(p)) fileCfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.error('[simple-infer] config read warning:', e.message);
  }
  const cfg = { ...defaults, ...fileCfg, profiles: { ...defaults.profiles, ...(fileCfg.profiles || {}) } };
  if (process.env.SIMPLE_INFER_HOST) cfg.host = process.env.SIMPLE_INFER_HOST;
  if (process.env.SIMPLE_INFER_PORT) cfg.port = Number(process.env.SIMPLE_INFER_PORT);
  if (process.env.SIMPLE_INFER_TOKEN) cfg.token = process.env.SIMPLE_INFER_TOKEN;
  if (process.env.SIMPLE_INFER_OLLAMA_URL) cfg.ollamaUrl = process.env.SIMPLE_INFER_OLLAMA_URL;
  if (process.env.SIMPLE_INFER_TIMEOUT_MS) cfg.timeoutMs = Number(process.env.SIMPLE_INFER_TIMEOUT_MS);
  if (process.env.SIMPLE_INFER_MAX_CONCURRENT) cfg.maxConcurrent = Math.max(1, Number(process.env.SIMPLE_INFER_MAX_CONCURRENT) || 1);
  cfg.ollamaUrl = String(cfg.ollamaUrl).replace(/\/+$/, '');
  cfg.host = String(cfg.host || '127.0.0.1');
  cfg.port = Number(cfg.port) || 11435;
  return cfg;
}

const cfg = loadConfig();
const LOG_DIR = process.env.SIMPLE_INFER_LOG_DIR || path.join(__dirname, 'logs');
const USAGE_LOG = path.join(LOG_DIR, 'usage.jsonl');
const stats = { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, startedAt: new Date().toISOString() };
let running = 0;
const queue = []; // {run, priority, enqueuedAt, resolve, reject}
let seq = 0;

function logUsage(entry) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(USAGE_LOG, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch { /* logging must never break inference */ }
}

function verifyAuth(req) {
  if (!cfg.token) return true;
  const h = String(req.headers.authorization || '');
  const expected = 'Bearer ' + cfg.token;
  const a = Buffer.from(h); const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 32 * 1024 * 1024) { reject(Object.assign(new Error('request body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(Object.assign(new Error('invalid JSON body'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function withSlot(priority, fn) {
  return new Promise((resolve, reject) => {
    const item = { priority: priority === 'high' ? 0 : 1, enqueuedAt: Date.now(), run: null };
    item.run = async () => {
      running += 1;
      try { resolve(await fn()); } catch (e) { reject(e); } finally {
        running -= 1;
        drainQueue();
      }
    };
    // high priority first, stable FIFO inside same priority
    const idx = queue.findIndex((q) => q.priority > item.priority);
    if (idx === -1) queue.push(item); else queue.splice(idx, 0, item);
    drainQueue();
  });
}

function drainQueue() {
  while (running < cfg.maxConcurrent && queue.length > 0) {
    const item = queue.shift();
    void item.run();
  }
}

function profileModel(rawModel, headers) {
  const requested = String(headers['x-infer-profile'] || rawModel || 'fast').trim();
  if (cfg.profiles[requested] !== undefined) return { profile: requested, model: cfg.profiles[requested] };
  return { profile: null, model: requested };
}

function convertMessages(messages) {
  const out = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || 'user');
    const content = m.content;
    if (typeof content === 'string') { out.push({ role, content }); continue; }
    if (Array.isArray(content)) {
      const texts = []; const images = [];
      for (const part of content) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
        else if (part.type === 'image_url') {
          const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
          if (typeof url === 'string') {
            const mm = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.*)$/s.exec(url);
            if (mm) images.push(mm[1]);
            else if (/^https?:\/\//i.test(url)) texts.push('[image url omitted by local gateway: ' + url + ']');
          }
        }
      }
      const msg = { role, content: texts.join('\n') };
      if (images.length) msg.images = images;
      out.push(msg);
      continue;
    }
    out.push({ role, content: String(content ?? '') });
  }
  return out;
}

async function ollamaFetch(pathname, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(cfg.ollamaUrl + pathname, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal,
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw Object.assign(new Error('ollama HTTP ' + resp.status + ': ' + text.slice(0, 500)), { status: 502 });
    }
    return resp;
  } finally { clearTimeout(timer); }
}

function usageOf(data) {
  const prompt = Number(data.prompt_eval_count || 0);
  const completion = Number(data.eval_count || 0);
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

async function handleChat(req, res) {
  const body = await readBody(req);
  const profileInfo = profileModel(body.model, req.headers);
  const profile = profileInfo.profile;
  const model = profileInfo.model;
  if (!model) { sendJson(res, 400, { error: { message: 'no model/profile configured', type: 'invalid_request_error' } }); return; }
  if (profile && cfg.profiles[profile] === '') { sendJson(res, 503, { error: { message: `profile '${profile}' has no model configured`, type: 'service_unavailable' } }); return; }
  const messages = convertMessages(body.messages);
  const options = {};
  if (typeof body.temperature === 'number') options.temperature = body.temperature;
  if (typeof body.top_p === 'number') options.top_p = body.top_p;
  if (typeof body.max_tokens === 'number') options.num_predict = body.max_tokens;
  else if (typeof body.max_completion_tokens === 'number') options.num_predict = body.max_completion_tokens;
  const ollamaBody = { model, messages, stream: body.stream === true, think: body.think === undefined ? false : body.think, keep_alive: cfg.keepAlive || '15m' };
  if (Object.keys(options).length) ollamaBody.options = options;
  if (body.response_format?.type === 'json_object') ollamaBody.format = 'json';
  else if (body.response_format?.type === 'json_schema' && body.response_format.json_schema?.schema) ollamaBody.format = body.response_format.json_schema.schema;
  const client = String(req.headers['x-infer-client'] || 'unknown');
  const priority = String(req.headers['x-infer-priority'] || 'normal');
  const started = Date.now();
  const timeoutMs = Math.max(1000, Math.min(Number(body.timeoutMs) || cfg.timeoutMs, 600000));
  stats.requests += 1;
  await withSlot(priority, async () => {
    if (body.stream === true) {
      // Stream OpenAI-compatible SSE chunks from Ollama NDJSON.
      const resp = await ollamaFetch('/api/chat', ollamaBody, timeoutMs);
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const id = 'chatcmpl-' + (++seq);
      const created = Math.floor(Date.now() / 1000);
      let buf = '';
      let usage = null;
      const send = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
            if (!line) continue;
            let j; try { j = JSON.parse(line); } catch { continue; }
            if (j.message) {
              const delta = { role: 'assistant' };
              if (j.message.content) delta.content = j.message.content;
              send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: null }] });
            }
            if (j.done) {
              usage = { prompt_tokens: Number(j.prompt_eval_count || 0), completion_tokens: Number(j.eval_count || 0), total_tokens: Number(j.prompt_eval_count || 0) + Number(j.eval_count || 0) };
              send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage });
            }
          }
        }
        res.write('data: [DONE]\n\n');
        res.end();
      } catch (e) {
        stats.errors += 1;
        try { res.write('data: ' + JSON.stringify({ error: { message: e.message } }) + '\n\n'); res.end(); } catch { /* ignore */ }
      } finally {
        const ms = Date.now() - started;
        logUsage({ client, profile, model, stream: true, ms, usage, priority });
        if (usage) { stats.inputTokens += usage.prompt_tokens; stats.outputTokens += usage.completion_tokens; }
        console.log(`[simple-infer] stream client=${client} profile=${profile || model} ms=${ms}`);
      }
      return;
    }
    const resp = await ollamaFetch('/api/chat', ollamaBody, timeoutMs);
    const data = await resp.json();
    const msg = data.message || {};
    const content = typeof msg.content === 'string' ? msg.content : '';
    const usage = usageOf(data);
    stats.inputTokens += usage.prompt_tokens; stats.outputTokens += usage.completion_tokens;
    const ms = Date.now() - started;
    logUsage({ client, profile, model, stream: false, ms, usage, priority, error: false });
    console.log(`[simple-infer] client=${client} profile=${profile || model} ms=${ms} in=${usage.prompt_tokens} out=${usage.completion_tokens}`);
    const out = {
      id: 'chatcmpl-' + (++seq), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: data.done_reason === 'length' ? 'length' : 'stop' }],
      usage,
      // non-standard extras for local debugging/clients
      profile: profile || undefined, backend: 'ollama', latencyMs: ms,
    };
    if (msg.thinking) out.reasoning_content = msg.thinking;
    sendJson(res, 200, out);
  }).catch((e) => {
    stats.errors += 1;
    const status = e?.status || (e?.name === 'AbortError' ? 504 : 502);
    logUsage({ client, profile, model, ms: Date.now() - started, error: e.message });
    if (!res.headersSent) sendJson(res, status, { error: { message: e.message, type: 'server_error' } });
    else { try { res.end(); } catch { /* ignore */ } }
  });
}

async function handleEmbeddings(req, res) {
  const body = await readBody(req);
  const profileInfo = profileModel(body.model || 'embed', req.headers);
  const model = profileInfo.model;
  if (!model) { sendJson(res, 503, { error: { message: 'no embed model configured (profile embed is empty)', type: 'service_unavailable' } }); return; }
  const input = Array.isArray(body.input) ? body.input : [body.input];
  const resp = await ollamaFetch('/api/embed', { model, input }, cfg.timeoutMs);
  const data = await resp.json();
  const embeddings = Array.isArray(data.embeddings) ? data.embeddings : (data.embedding ? [data.embedding] : []);
  sendJson(res, 200, {
    object: 'list',
    model,
    data: embeddings.map((embedding, index) => ({ object: 'embedding', index, embedding })),
    usage: { prompt_tokens: Number(data.prompt_eval_count || 0), total_tokens: Number(data.prompt_eval_count || 0) },
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true, service: 'simple-infer', version: VERSION, backend: 'ollama', ollamaUrl: cfg.ollamaUrl,
        profiles: cfg.profiles, running, queued: queue.length, maxConcurrent: cfg.maxConcurrent, stats,
      });
      return;
    }
    if (!verifyAuth(req)) { sendJson(res, 401, { error: { message: 'Unauthorized', type: 'authentication_error' } }); return; }
    if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) {
      const data = Object.entries(cfg.profiles).filter(([, m]) => !!m).map(([id, m]) => ({ id, object: 'model', owned_by: 'simple-infer', backend_model: m }));
      sendJson(res, 200, { object: 'list', data });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') { await handleChat(req, res); return; }
    if (req.method === 'POST' && url.pathname === '/v1/embeddings') { await handleEmbeddings(req, res); return; }
    sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } });
  } catch (e) {
    stats.errors += 1;
    if (!res.headersSent) sendJson(res, e?.status || 500, { error: { message: e?.message || String(e), type: 'server_error' } });
    else { try { res.end(); } catch { /* ignore */ } }
  }
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`[simple-infer] listening http://${cfg.host}:${cfg.port} backend=${cfg.ollamaUrl} profiles=${JSON.stringify(cfg.profiles)}`);
  // Warm configured profiles in the background so the first real request does not pay full cold-load latency.
  for (const profile of Array.isArray(cfg.warmupProfiles) ? cfg.warmupProfiles : []) {
    const model = cfg.profiles[profile];
    if (!model) continue;
    ollamaFetch('/api/chat', { model, messages: [{ role: 'user', content: 'OK' }], stream: false, options: { num_predict: 1 }, keep_alive: cfg.keepAlive || '15m' }, 300000)
      .then((r) => r.json())
      .then(() => console.log(`[simple-infer] warmup ok profile=${profile} model=${model}`))
      .catch((e) => console.error(`[simple-infer] warmup failed profile=${profile}: ${e.message}`));
  }
});

function shutdown() { try { server.close(); } catch { /* ignore */ } process.exit(0); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
