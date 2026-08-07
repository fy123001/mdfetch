'use strict';

const cheerio = require('cheerio');
const TurndownService = require('turndown');
const { gfm } = require('turndown-plugin-gfm');
const { matchAdapter } = require('./adapters');

const JUNK_SELECTORS = [
  'script', 'style', 'noscript', 'iframe', 'svg', 'canvas', 'form',
  'nav', 'footer', 'header', 'aside',
  '.advertisement', '.ad', '.ads', '.ad-container', '[id*="google_ads"]',
  '.share', '.share-box', '.social-share', '.related', '.recommend',
  '.comment', '.comments', '#comments', '.sidebar', '#sidebar',
  '.breadcrumb', '.pagination', '.copyright', '.footer', '.header-nav',
  '[class*="qrcode"]', '[class*="QRCode"]', '[class*="login-mask"]'
];

const POSITIVE_RE = /article|content|post|entry|main|body|text|markdown|rich[-_]?media|detail|story/i;
const NEGATIVE_RE = /comment|sidebar|footer|header|nav|menu|share|related|recommend|ad[-_]|advert|promo|banner|widget|copyright|tag[-_]?list|breadcrumb/i;

/** 通用正文容器候选（按优先级），命中即用，避免密度算法选到含导航的大容器 */
const GENERIC_CONTENT_SELECTORS = [
  'article .entry-content', '.entry-content', '.post-content', '.article-content',
  '.post-body', '.article-body', '.markdown-body', '#article-content',
  '#content_views', '#main-content .entry', 'article[class*="post"]',
  '[itemprop="articleBody"]', 'article', 'main article', '.rich_media_content'
];

/** 明显属于文章外围导航/元信息的块，通用清理时一并移除 */
const NAV_NOISE_SELECTORS = [
  '.post-nav', '.entry-nav', '.prev-next', '.nav-single', '.post-meta',
  '.entry-meta', '.article-nav', '.category-list', '.tags', '.tag-list',
  '.post-categories', '.entry-categories', '.author-card', '.about-author'
];

function buildTurndown() {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined'
  });
  td.use(gfm);

  // 保留代码块语言标记（CSDN/掘金常用 class="language-js" 或 hljs 类）
  td.addRule('fencedCodeWithLang', {
    filter: (node) =>
      node.nodeName === 'PRE' &&
      node.firstChild &&
      node.firstChild.nodeName === 'CODE',
    replacement: (content, node) => {
      const code = node.firstChild;
      const cls = (code.getAttribute && code.getAttribute('class')) || '';
      const m = /(?:language|lang)-(\w+)/i.exec(cls) || /hljs\s+(\w+)/i.exec(cls);
      const lang = m ? m[1] : '';
      const text = (code.textContent || '').replace(/\n$/, '');
      return '\n\n```' + lang + '\n' + text + '\n```\n\n';
    }
  });

  // 丢弃空链接与锚点噪音
  td.addRule('dropEmptyAnchor', {
    filter: (node) =>
      node.nodeName === 'A' && !(node.textContent || '').trim() && !node.querySelector('img'),
    replacement: () => ''
  });

  return td;
}

const turndown = buildTurndown();

function absolutize(src, baseUrl) {
  if (!src) return '';
  const s = src.trim();
  if (!s || s.startsWith('data:')) return s;
  try {
    return new URL(s, baseUrl).href;
  } catch (e) {
    return s;
  }
}

function pickFirst($, selectors, attr) {
  if (!selectors) return '';
  for (const sel of selectors) {
    const el = $(sel).first();
    if (el.length) {
      const val = attr ? el.attr(attr) : el.text();
      if (val && val.trim()) return val.trim();
    }
  }
  return '';
}

function extractMeta($, adapter) {
  const title =
    pickFirst($, adapter && adapter.titleSel) ||
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('h1').first().text().trim() ||
    $('title').text().trim();

  const author =
    pickFirst($, adapter && adapter.authorSel) ||
    $('meta[name="author"]').attr('content') ||
    $('meta[property="article:author"]').attr('content') ||
    '';

  const date =
    pickFirst($, adapter && adapter.dateSel) ||
    $('meta[property="article:published_time"]').attr('content') ||
    $('meta[name="publishdate"]').attr('content') ||
    $('time').first().attr('datetime') ||
    '';

  const description =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    '';

  return {
    title: (title || '').replace(/\s+/g, ' ').trim(),
    author: (author || '').replace(/\s+/g, ' ').trim(),
    date: (date || '').replace(/\s+/g, ' ').trim(),
    description: (description || '').replace(/\s+/g, ' ').trim()
  };
}

/** 通用正文定位：文本密度 + 标签权重打分 */
function scoreCandidates($) {
  const candidates = [];
  $('div, article, section, main, td').each((i, el) => {
    const $el = $(el);
    const text = $el.text().replace(/\s+/g, '');
    const len = text.length;
    if (len < 180) return;

    const cls = ($el.attr('class') || '') + ' ' + ($el.attr('id') || '');
    let score = 0;

    if (POSITIVE_RE.test(cls)) score += 60;
    if (NEGATIVE_RE.test(cls)) score -= 80;
    if (el.tagName === 'article' || el.tagName === 'main') score += 50;

    const pCount = $el.find('p').length;
    const linkText = $el.find('a').text().replace(/\s+/g, '').length;
    const linkDensity = len > 0 ? linkText / len : 1;

    score += Math.min(len / 100, 80);
    score += pCount * 4;
    score -= linkDensity * 120;
    score -= $el.find('input, button, select').length * 8;

    // 惩罚嵌套过深的容器（倾向选到最贴近正文的那层）
    const depth = $el.parents().length;
    score -= Math.max(0, depth - 12) * 2;

    candidates.push({ el, score, len });
  });

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function cleanContent($, $root, adapter, baseUrl) {
  JUNK_SELECTORS.forEach((sel) => {
    try { $root.find(sel).remove(); } catch (e) { /* ignore bad selector */ }
  });

  if (adapter && adapter.removeSel) {
    adapter.removeSel.forEach((sel) => {
      try { $root.find(sel).remove(); } catch (e) { /* ignore */ }
    });
  }

  // 公众号等站点用 visibility:hidden / opacity:0 反爬，需强制显形
  if (adapter && adapter.fixHidden) {
    $root.find('[style]').each((i, el) => {
      const st = ($(el).attr('style') || '')
        .replace(/visibility\s*:\s*hidden;?/gi, '')
        .replace(/opacity\s*:\s*0(\.0+)?;?/gi, '')
        .replace(/display\s*:\s*none;?/gi, '');
      $(el).attr('style', st);
    });
  }

  NAV_NOISE_SELECTORS.forEach((sel) => {
    try { $root.find(sel).remove(); } catch (e) { /* ignore */ }
  });

  // 图片懒加载还原：真实地址常在 data-src 系列属性上
  const imgAttrs = (adapter && adapter.imgAttr) || ['data-src', 'data-original', 'data-actualsrc', 'data-lazy-src', 'src'];
  $root.find('img').each((i, el) => {
    const $img = $(el);
    let real = '';
    for (const a of imgAttrs) {
      const v = $img.attr(a);
      // base64 内联图对 LLM 喂料毫无价值，且会疯狂烧 token，一律跳过
      if (v && v.trim() && !/^data:/i.test(v)) { real = v.trim(); break; }
    }
    if (!real) { $img.remove(); return; }
    $img.attr('src', absolutize(real, baseUrl));
    const alt = ($img.attr('alt') || '').trim();
    $img.attr('alt', alt);
    // 清掉懒加载属性，避免 turndown 输出噪音
    ['data-src', 'data-original', 'data-actualsrc', 'data-lazy-src', 'srcset', 'data-srcset', 'loading', 'class', 'style', 'data-w', 'data-ratio', 'data-type'].forEach((a) => $img.removeAttr(a));
  });

  // 链接绝对化
  $root.find('a[href]').each((i, el) => {
    const $a = $(el);
    const href = $a.attr('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) {
      $a.replaceWith($a.text());
      return;
    }
    $a.attr('href', absolutize(href, baseUrl));
  });

  // 移除彻底空的块级元素
  $root.find('p, div, span, li').each((i, el) => {
    const $el = $(el);
    if (!$el.text().trim() && $el.find('img, br, hr, code, pre').length === 0) {
      $el.remove();
    }
  });

  return $root;
}

function postProcessMarkdown(md) {
  return md
    .replace(/\u00a0/g, ' ')
    // 兜底：清除任何漏网的 base64 内联图，避免污染输出与浪费 token
    .replace(/!\[[^\]]*\]\(data:[^)]*\)/gi, '')
    .replace(/<img[^>]+src=["']data:[^>]*>/gi, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s*\[\]\(\s*\)\s*$/gm, '')
    .replace(/!\[\]\(\s*\)/g, '')
    .trim();
}

/**
 * 主入口
 * @returns {{markdown, meta, stats, adapter, warnings}}
 */
function extract(html, baseUrl, options = {}) {
  const warnings = [];
  const $ = cheerio.load(html, { decodeEntities: false });
  const adapter = matchAdapter(baseUrl);
  const meta = extractMeta($, adapter);

  let $content = null;
  let strategy = 'generic';

  if (adapter && adapter.contentSel) {
    for (const sel of adapter.contentSel) {
      const el = $(sel).first();
      if (el.length && el.text().replace(/\s+/g, '').length > 50) {
        $content = el;
        strategy = 'adapter:' + adapter.name;
        break;
      }
    }
    if (!$content) {
      warnings.push(`已识别为「${adapter.name}」，但未命中正文选择器，已回退通用算法（页面可能需要登录或为动态渲染）`);
    }
  }

  // 通用语义容器优先于密度算法：密度算法容易选到包含导航的外层大容器
  if (!$content) {
    for (const sel of GENERIC_CONTENT_SELECTORS) {
      const el = $(sel).first();
      if (el.length && el.text().replace(/\s+/g, '').length > 200) {
        $content = el;
        strategy = 'generic:semantic';
        break;
      }
    }
  }

  if (!$content) {
    const candidates = scoreCandidates($);
    if (candidates.length) {
      $content = $(candidates[0].el);
      strategy = 'generic:density';
    }
  }

  if (!$content || !$content.length) {
    $content = $('body');
    strategy = 'fallback:body';
    warnings.push('未能定位正文容器，已降级为全页抽取，质量可能不佳');
  }

  const $cleaned = cleanContent($, $content.clone(), adapter, baseUrl);
  let bodyHtml = $cleaned.html() || '';

  let markdown = '';
  try {
    markdown = turndown.turndown(bodyHtml);
  } catch (e) {
    warnings.push('Markdown 转换异常，已降级为纯文本：' + e.message);
    markdown = $cleaned.text();
  }
  markdown = postProcessMarkdown(markdown);

  // 正文过短通常意味着被反爬拦截或需要登录
  const plainLen = markdown.replace(/\s+/g, '').length;
  if (plainLen < 100) {
    if (meta.description && meta.description.length > plainLen) {
      warnings.push('正文抽取结果过短，疑似被反爬拦截或需登录，已附加页面摘要');
      markdown = (markdown ? markdown + '\n\n' : '') + '> ' + meta.description;
    } else {
      warnings.push('正文抽取结果过短，疑似被反爬拦截、需要登录，或该页面为动态渲染');
    }
  }

  const withFrontmatter = options.frontmatter !== false;
  let output = markdown;
  if (withFrontmatter) {
    const fm = ['---'];
    fm.push('title: ' + JSON.stringify(meta.title || ''));
    if (meta.author) fm.push('author: ' + JSON.stringify(meta.author));
    if (meta.date) fm.push('date: ' + JSON.stringify(meta.date));
    fm.push('source: ' + JSON.stringify(baseUrl));
    fm.push('---');
    output = fm.join('\n') + '\n\n' + (meta.title ? '# ' + meta.title + '\n\n' : '') + markdown;
  } else if (meta.title && options.includeTitle !== false) {
    output = '# ' + meta.title + '\n\n' + markdown;
  }

  const stats = {
    chars: markdown.length,
    words: markdown.replace(/\s+/g, '').length,
    images: (markdown.match(/!\[[^\]]*\]\(/g) || []).length,
    links: (markdown.match(/(?<!!)\[[^\]]*\]\(/g) || []).length,
    codeBlocks: (markdown.match(/```/g) || []).length / 2,
    // 粗略 token 估算：中文 ~1.5 字/token，英文 ~4 字符/token
    estimatedTokens: Math.round(
      (markdown.match(/[\u4e00-\u9fa5]/g) || []).length / 1.5 +
      (markdown.replace(/[\u4e00-\u9fa5]/g, '').length) / 4
    )
  };

  return {
    markdown: output,
    meta,
    stats,
    strategy,
    adapter: adapter ? adapter.name : null,
    warnings
  };
}

module.exports = { extract, buildTurndown };
