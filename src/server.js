'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { fetchHtml } = require('./fetcher');
const { extract } = require('./extractor');
const { listAdapters } = require('./adapters');
const billing = require('./billing');

const PORT = process.env.PORT || 8787;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function send(res, status, body, headers = {}) {
  const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', ...headers };
  res.writeHead(status, h);
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 2 * 1024 * 1024) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); return; }
      data += c;
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function getApiKey(req, u) {
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.headers['x-api-key']) return String(req.headers['x-api-key']).trim();
  if (u && u.searchParams.get('key')) return u.searchParams.get('key');
  return null;
}

function validUrl(s) {
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return false;
    // 阻断内网地址，防 SSRF
    const host = u.hostname;
    if (/^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.)/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    return true;
  } catch (e) {
    return false;
  }
}

async function convertOne(targetUrl, options) {
  const { html, finalUrl, charset } = await fetchHtml(targetUrl, { timeout: 20000 });
  const result = extract(html, finalUrl, options);
  return { ...result, url: targetUrl, finalUrl, charset };
}

async function handleConvert(req, res, u) {
  const key = getApiKey(req, u);
  const con = billing.consume(key, 1);
  if (!con.ok) {
    const map = {
      MISSING_KEY: [401, '缺少 API Key，请在 Header 传 X-API-Key 或 Authorization: Bearer'],
      INVALID_KEY: [401, 'API Key 无效'],
      QUOTA_EXCEEDED: [429, '本月额度已用尽，请升级套餐']
    };
    const [st, msg] = map[con.reason] || [400, con.reason];
    return sendJson(res, st, { error: con.reason, message: msg, remaining: con.remaining });
  }

  let targetUrl, options = {};
  if (req.method === 'GET') {
    targetUrl = u.searchParams.get('url');
    if (u.searchParams.get('frontmatter') === 'false') options.frontmatter = false;
  } else {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      targetUrl = body.url;
      options = body.options || {};
    } catch (e) {
      billing.refund(key, 1);
      return sendJson(res, 400, { error: 'BAD_JSON', message: '请求体不是合法 JSON' });
    }
  }

  if (!targetUrl || !validUrl(targetUrl)) {
    billing.refund(key, 1);
    return sendJson(res, 400, { error: 'INVALID_URL', message: '请提供合法的 http/https URL（禁止内网地址）' });
  }

  const t0 = Date.now();
  try {
    const r = await convertOne(targetUrl, options);
    return sendJson(res, 200, {
      success: true,
      url: r.url,
      finalUrl: r.finalUrl,
      title: r.meta.title,
      author: r.meta.author || null,
      date: r.meta.date || null,
      markdown: r.markdown,
      stats: r.stats,
      adapter: r.adapter,
      strategy: r.strategy,
      warnings: r.warnings,
      elapsedMs: Date.now() - t0,
      quota: { plan: con.record.plan, used: con.record.used, remaining: con.remaining }
    });
  } catch (e) {
    billing.refund(key, 1);
    const msg = String(e.message || e);
    const status = msg.startsWith('HTTP_404') ? 404 : msg === 'TIMEOUT' ? 504 : 502;
    return sendJson(res, status, { error: 'FETCH_ERROR', message: '抓取或解析失败：' + msg, url: targetUrl });
  }
}

async function handleBatch(req, res, u) {
  const key = getApiKey(req, u);
  let urls = [];
  let options = {};
  try {
    const body = JSON.parse((await readBody(req)) || '{}');
    urls = body.urls || [];
    options = body.options || {};
  } catch (e) {
    return sendJson(res, 400, { error: 'BAD_JSON' });
  }
  if (!Array.isArray(urls) || urls.length === 0) {
    return sendJson(res, 400, { error: 'EMPTY_URLS', message: '请提供 urls 数组' });
  }
  if (urls.length > 20) {
    return sendJson(res, 400, { error: 'TOO_MANY', message: '单次批量最多 20 条' });
  }

  const con = billing.consume(key, urls.length);
  if (!con.ok) {
    const map = { MISSING_KEY: 401, INVALID_KEY: 401, QUOTA_EXCEEDED: 429 };
    return sendJson(res, map[con.reason] || 400, { error: con.reason, remaining: con.remaining });
  }

  const results = [];
  let failed = 0;
  for (const url of urls) {
    if (!validUrl(url)) { results.push({ url, success: false, error: 'INVALID_URL' }); failed++; continue; }
    try {
      const r = await convertOne(url, options);
      results.push({ url, success: true, title: r.meta.title, markdown: r.markdown, stats: r.stats, adapter: r.adapter, warnings: r.warnings });
    } catch (e) {
      results.push({ url, success: false, error: String(e.message || e) });
      failed++;
    }
  }
  if (failed > 0) billing.refund(key, failed);

  return sendJson(res, 200, { success: true, count: results.length, failed, results, quota: { used: con.record.used, remaining: billing.getKey(key).used != null ? (con.plan.quota - billing.getKey(key).used) : null } });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[\/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  fs.readFile(filePath, (err, data) => {
    if (err) return send(res, 404, 'Not Found');
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = u.pathname;

  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    if (pathname === '/v1/convert') return await handleConvert(req, res, u);
    if (pathname === '/v1/batch' && req.method === 'POST') return await handleBatch(req, res, u);

    if (pathname === '/v1/plans') return sendJson(res, 200, { plans: billing.PLANS });
    if (pathname === '/v1/adapters') return sendJson(res, 200, { count: listAdapters().length, adapters: listAdapters() });
    if (pathname === '/v1/health') return sendJson(res, 200, { status: 'ok', time: new Date().toISOString() });

    // 演示用：签发试用 Key（生产环境应加图形验证码/手机号）
    if (pathname === '/v1/signup' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const rec = billing.createKey('free', body.label || 'web-trial');
      return sendJson(res, 200, { key: rec.key, plan: rec.plan, quota: billing.PLANS.free.quota });
    }

    if (pathname === '/v1/usage') {
      const key = getApiKey(req, u);
      const rec = billing.getKey(key);
      if (!rec) return sendJson(res, 401, { error: 'INVALID_KEY' });
      const plan = billing.PLANS[rec.plan];
      return sendJson(res, 200, { plan: rec.plan, planName: plan.name, quota: plan.quota, used: rec.used, remaining: plan.quota - rec.used, period: rec.period });
    }

    return serveStatic(req, res, pathname);
  } catch (e) {
    return sendJson(res, 500, { error: 'INTERNAL', message: String(e.message || e) });
  }
});

if (require.main === module) {
  // 落地页公开试用额度走这个固定 Key
  billing.ensureKey('demo', 'pro', '落地页公开试用');
  server.listen(PORT, () => {
    console.log(`中文网页转 Markdown API 已启动: http://localhost:${PORT}`);
    console.log(`适配站点: ${listAdapters().length} 个`);
  });
}

module.exports = { server, convertOne };
