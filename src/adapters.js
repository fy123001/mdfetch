'use strict';

/**
 * 中文站点适配器 —— 本产品的核心资产。
 * 通用 Readability 算法在中文站点上表现很差：
 *   - 公众号正文在 #js_content，且被 visibility:hidden 反爬
 *   - 知乎回答有 RichContent 折叠 + 富文本容器嵌套
 *   - CSDN 有大量"登录后阅读全文"遮罩与广告块
 *   - 掘金/简书正文类名频繁变动，需要多重候选
 * 每个适配器返回 { titleSel, contentSel, removeSel, authorSel, dateSel, unwrapImg }
 */

const ADAPTERS = [
  {
    name: '微信公众号',
    test: /mp\.weixin\.qq\.com/i,
    titleSel: ['#activity-name', 'h1.rich_media_title', 'meta[property="og:title"]'],
    contentSel: ['#js_content', '.rich_media_content'],
    authorSel: ['#js_name', '.rich_media_meta_nickname', 'meta[name="author"]'],
    dateSel: ['#publish_time', 'em#publish_time'],
    removeSel: ['.qr_code_pc', '.rich_media_tool', '#js_pc_qr_code', '.reward_area'],
    // 公众号图片真实地址在 data-src，且整个正文常被 visibility:hidden
    imgAttr: ['data-src', 'data-original', 'src'],
    fixHidden: true
  },
  {
    name: '知乎',
    test: /(zhuanlan\.)?zhihu\.com/i,
    titleSel: ['.Post-Title', 'h1.QuestionHeader-title', '.QuestionHeader-title', 'meta[property="og:title"]'],
    contentSel: ['.Post-RichTextContainer .RichText', '.RichContent-inner .RichText', '.Post-RichText', '.RichText'],
    authorSel: ['.AuthorInfo-name', '.UserLink-link'],
    dateSel: ['.ContentItem-time', 'div[data-tooltip]'],
    removeSel: ['.RichContent-actions', '.ContentItem-actions', '.Post-topicsAndReviewer', '.MCNLinkCard', '.RichText-MCNLinkCardContainer'],
    imgAttr: ['data-original', 'data-actualsrc', 'src']
  },
  {
    name: '掘金',
    test: /juejin\.cn/i,
    titleSel: ['h1.article-title', '.article-title', 'meta[property="og:title"]'],
    contentSel: ['.markdown-body', '.article-content', '#article-root'],
    authorSel: ['.author-name .name', '.username'],
    dateSel: ['.time', 'time'],
    removeSel: ['.copy-code-btn', '.article-end', '.recommend-box', 'style'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: 'CSDN',
    test: /blog\.csdn\.net|csdn\.net/i,
    titleSel: ['#articleContentId', 'h1.title-article', 'meta[property="og:title"]'],
    contentSel: ['#content_views', '.blog-content-box .markdown_views', '#article_content'],
    authorSel: ['.follow-nickName', '.name a'],
    dateSel: ['.time', '.article-info-box .time'],
    // CSDN 遮罩与广告是重灾区
    removeSel: [
      '.hide-article-box', '.readall_box', '.article-copyright', '.recommend-box',
      '.blog_extension', '.template-box', '.csdn-toolbar', '.pre-numbering',
      '.hljs-button', '.article-type-img', '#treeSkill', '.comment-box'
    ],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '简书',
    test: /jianshu\.com/i,
    titleSel: ['h1._1RuRku', 'h1.title', 'meta[property="og:title"]'],
    contentSel: ['article._2rhmJa', '.show-content', 'article'],
    authorSel: ['.jsd-header .name', '._3Uzareo'],
    dateSel: ['time'],
    removeSel: ['.note-bottom', '._3Vh1kb', '.support-author'],
    imgAttr: ['data-original-src', 'data-src', 'src']
  },
  {
    name: '博客园',
    test: /cnblogs\.com/i,
    titleSel: ['#cb_post_title_url', 'h1.postTitle', 'meta[property="og:title"]'],
    contentSel: ['#cnblogs_post_body', '.postBody', '#post_detail'],
    authorSel: ['#author_profile_detail a', '.postDesc a'],
    dateSel: ['#post-date', '.postDesc'],
    removeSel: ['#green_channel', '#post_next_prev', '.postDesc', '#blog_post_info_block'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '小红书',
    test: /xiaohongshu\.com|xhslink\.com/i,
    titleSel: ['#detail-title', '.title', 'meta[property="og:title"]'],
    contentSel: ['#detail-desc', '.desc', '.note-content'],
    authorSel: ['.username', '.author-wrapper .name'],
    dateSel: ['.date', '.bottom-container .date'],
    removeSel: ['.interact-container', '.comments-el'],
    imgAttr: ['data-src', 'src'],
    note: '小红书反爬极严，未登录常只能拿到 meta 摘要'
  },
  {
    name: '哔哩哔哩专栏',
    test: /bilibili\.com\/read/i,
    titleSel: ['.title-container .title', 'h1.title', 'meta[property="og:title"]'],
    contentSel: ['#read-article-holder', '.article-holder'],
    authorSel: ['.up-name', '.author-name'],
    dateSel: ['.create-time', '.publish-text'],
    removeSel: ['.article-action', '.recommend'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '今日头条',
    test: /toutiao\.com/i,
    titleSel: ['h1.article-title', '.article-content h1', 'meta[property="og:title"]'],
    contentSel: ['.article-content article', 'article', '.article-content'],
    authorSel: ['.author-info-name', '.name'],
    dateSel: ['.article-meta span', 'time'],
    removeSel: ['.pgc-card', '.article-sub'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '微博头条文章',
    test: /card\.weibo\.com|weibo\.com\/ttarticle/i,
    titleSel: ['.title', 'h1', 'meta[property="og:title"]'],
    contentSel: ['.WB_editor_iframe_new', '.article-content', '#article_content'],
    authorSel: ['.name', '.W_autocut'],
    dateSel: ['.time'],
    removeSel: ['.article-action'],
    imgAttr: ['action-data', 'data-src', 'src']
  },
  {
    name: '语雀',
    test: /yuque\.com/i,
    titleSel: ['.index-module_title_ZKUvL', 'h1', 'meta[property="og:title"]'],
    contentSel: ['.lake-content', '.ne-viewer-body', '#doc-body'],
    authorSel: ['.index-module_name'],
    dateSel: ['time'],
    removeSel: ['.lake-comment', '.ne-viewer-toc'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '知乎日报/其他知乎子站',
    test: /daily\.zhihu\.com/i,
    titleSel: ['.DailyHeader-title', 'h1.headline-title', 'h1'],
    contentSel: ['.content', '.main-wrap .content-inner'],
    authorSel: ['.author'],
    dateSel: ['.date'],
    removeSel: ['.view-more'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: '36氪',
    test: /36kr\.com/i,
    titleSel: ['h1.article-title', '.article-title', 'meta[property="og:title"]'],
    contentSel: ['.articleDetailContent', '.common-width.content'],
    authorSel: ['.title-icon-item .name', '.author'],
    dateSel: ['.title-icon-item time', 'time'],
    removeSel: ['.kr-article-bottom', '.article-tags'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: 'InfoQ 中文',
    test: /infoq\.(cn|com)/i,
    titleSel: ['h1.article-title', '.article-title', 'meta[property="og:title"]'],
    contentSel: ['.article-preview', '.content-main', '.article-content'],
    authorSel: ['.author-name', '.avatar-name'],
    dateSel: ['.date', 'time'],
    removeSel: ['.recommend', '.article-end'],
    imgAttr: ['data-src', 'src']
  },
  {
    name: 'Gitee / GitHub README',
    test: /gitee\.com|github\.com/i,
    titleSel: ['h1 strong a', 'article h1', 'h1'],
    contentSel: ['article.markdown-body', '.markdown-body', '#readme'],
    authorSel: ['.author'],
    dateSel: ['relative-time'],
    removeSel: ['.anchor', '.zeroclipboard-container'],
    imgAttr: ['data-canonical-src', 'src']
  }
];

function matchAdapter(url) {
  for (const a of ADAPTERS) {
    if (a.test.test(url)) return a;
  }
  return null;
}

function listAdapters() {
  return ADAPTERS.map((a) => ({ name: a.name, note: a.note || null }));
}

module.exports = { ADAPTERS, matchAdapter, listAdapters };
