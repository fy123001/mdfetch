'use strict';

const iconv = require('iconv-lite');

const UA_POOL = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
];

function pickUA() {
  return UA_POOL[Math.floor(Math.random() * UA_POOL.length)];
}

function detectCharset(buffer, contentType) {
  if (contentType) {
    const m = /charset=([\w-]+)/i.exec(contentType);
    if (m) return m[1].toLowerCase();
  }
  const head = buffer.slice(0, 2048).toString('latin1');
  let m = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
  if (m) return m[1].toLowerCase();
  m = /<meta[^>]+content=["'][^"']*charset=([\w-]+)/i.exec(head);
  if (m) return m[1].toLowerCase();
  return 'utf-8';
}

function decodeBody(buffer, charset) {
  const cs = (charset || 'utf-8').toLowerCase();
  if (cs === 'utf-8' || cs === 'utf8') return buffer.toString('utf8');
  if (cs === 'gbk' || cs === 'gb2312' || cs === 'gb18030') {
    return iconv.decode(buffer, 'gb18030');
  }
  if (iconv.encodingExists(cs)) return iconv.decode(buffer, cs);
  return buffer.toString('utf8');
}

async function fetchHtml(targetUrl, opts = {}) {
  const timeout = opts.timeout || 20000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  const headers = {
    'User-Agent': pickUA(),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br'
  };

  try {
    const u = new URL(targetUrl);
    headers['Referer'] = u.origin + '/';
  } catch (e) {
    clearTimeout(timer);
    throw new Error('INVALID_URL');
  }

  let res;
  try {
    res = await fetch(targetUrl, {
      headers,
      redirect: 'follow',
      signal: controller.signal
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error('TIMEOUT');
    throw new Error('FETCH_FAILED:' + (e.message || 'network'));
  }
  clearTimeout(timer);

  if (!res.ok) {
    throw new Error('HTTP_' + res.status);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType && !/text|html|xml|json/i.test(contentType)) {
    throw new Error('NOT_HTML:' + contentType);
  }

  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  const charset = detectCharset(buffer, contentType);
  const html = decodeBody(buffer, charset);

  return { html, finalUrl: res.url || targetUrl, charset, status: res.status };
}

module.exports = { fetchHtml, detectCharset, decodeBody };
