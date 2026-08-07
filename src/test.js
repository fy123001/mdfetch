'use strict';

const { fetchHtml } = require('./fetcher');
const { extract } = require('./extractor');

const TARGETS = [
  'https://www.ruanyifeng.com/blog/2024/01/weekly-issue-286.html',
  'https://juejin.cn/post/7346021356679675967',
  'https://www.cnblogs.com/vipstone/p/18000000.html',
  'https://36kr.com/p/2600000000000',
  'https://gitee.com/dromara/hutool'
];

(async () => {
  const urls = process.argv.slice(2).length ? process.argv.slice(2) : TARGETS;
  for (const url of urls) {
    const t0 = Date.now();
    process.stdout.write('\n' + '='.repeat(70) + '\n' + url + '\n');
    try {
      const { html, finalUrl, charset } = await fetchHtml(url);
      const r = extract(html, finalUrl);
      const ms = Date.now() - t0;
      console.log(`[OK] ${ms}ms | charset=${charset} | strategy=${r.strategy}`);
      console.log(`标题: ${r.meta.title || '(空)'}`);
      console.log(`作者: ${r.meta.author || '-'} | 日期: ${r.meta.date || '-'}`);
      console.log(`统计: ${r.stats.words} 字 | ${r.stats.images} 图 | ${r.stats.links} 链接 | ~${r.stats.estimatedTokens} tokens`);
      if (r.warnings.length) console.log('警告: ' + r.warnings.join(' / '));
      const preview = r.markdown.split('\n').slice(0, 14).join('\n');
      console.log('--- 预览 ---\n' + preview.slice(0, 600));
    } catch (e) {
      console.log('[FAIL] ' + e.message);
    }
  }
})();
