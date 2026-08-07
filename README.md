# MdFetch · 中文网页转 Markdown API

> 专为中文站点优化的网页转 Markdown 服务，面向 LLM / RAG 喂料场景。
> 解决 Jina Reader、Firecrawl 等海外工具「抓不动中文站」的痛点。

[English](#english)

---

## 为什么做这个

海外网页转 Markdown 工具（Jina Reader、Firecrawl 等）对中文站点支持很弱：

- 微信公众号正文用 `visibility:hidden` 藏起来反爬，图片真实地址在 `data-src`
- 知乎图片在 `data-actualsrc`，CSDN 满屏「登录后阅读全文」遮罩
- 中文站普遍用 GBK/GB2312 编码，直接转会乱码

MdFetch 针对这些站点写了专用适配器，并内置三级降级策略，**任何一级失败都返回可用结果而非空页面**。

## 特性

- 🎯 **15 个中文站点专用适配器**：微信（mp.weixin.qq.com）、知乎、掘金、CSDN、简书、博客园、阮一峰、36氪、少数派、澎湃、新浪、百度百科、B站、腾讯云开发者、开源中国
- 🛡️ **三级降级抽取**：适配器 → 语义容器识别 → 文本密度打分 → 全页兜底，每级失败都降级并写入 `warnings`
- 🔒 **SSRF 防护**：拦截内网 / 私网 / 保留地址，避免被当成内网探测跳板
- 💰 **内置 API Key 计费**：免费额度 + 按次扣减 + 批量失败自动退款，开箱即可变现
- 🧹 **输出净化**：过滤 base64 内联图（避免白烧 LLM token）、还原懒加载图片真实地址

## 快速开始

```bash
# 安装依赖（国内请用镜像）
npm install --registry https://registry.npmmirror.com --no-audit --no-fund

# 启动（默认 8787 端口）
node src/server.js
# 或自定义端口
PORT=9000 node src/server.js
```

启动后访问 **http://localhost:8787/**，落地页可直接粘贴 URL 试用。
首次启动自动生成 `demo` 演示 Key（pro 套餐，无限额）。

## API 文档

所有接口需在 Header 带 `X-API-Key`。

### POST `/v1/convert` — 单页转换

```bash
curl -X POST http://localhost:8787/v1/convert \
  -H "X-API-Key: demo" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://juejin.cn/post/7346021356679675967"}'
```

返回：
```json
{
  "url": "...",
  "title": "...",
  "author": "...",
  "date": "...",
  "markdown": "# 标题\n\n正文...",
  "length": 5948,
  "strategy": "adapter:juejin",
  "warnings": []
}
```

### POST `/v1/batch` — 批量转换

```bash
curl -X POST http://localhost:8787/v1/batch \
  -H "X-API-Key: demo" \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://...","https://..."]}'
```

### GET `/v1/usage` — 查询用量

```bash
curl http://localhost:8787/v1/usage -H "X-API-Key: demo"
```

### GET `/v1/health` — 健康检查

## 套餐与计费

| 套餐 | 月度额度 | 价格 |
|---|---|---|
| free | 100 次 | 免费 |
| pro | 10,000 次 | ¥99/月 |
| business | 100,000 次 | ¥699/月 |

额度用尽返回 `402`，充值 / 新建 Key 见 `src/billing.js`。

## 部署提示

- **运行时**：Node.js ≥ 14（纯 JS，无原生编译依赖），推荐 18+
- **出网**：部署服务器必须能直接访问目标中文站点
- **生产环境**：建议加 PM2 进程守护、SQLite/Redis 替换文件存储、nginx 反向代理做 HTTPS 与限流
- **合规**：仅转换用户主动提供的单页 URL，不镜像、不再分发

## 已知限制

- 小红书 / 知乎部分内容需登录态，未登录仅能拿到 meta 摘要
- 纯 SPA 站点抓不到正文（需上 Playwright，成本上涨 5–10 倍）
- 适配器会随目标站改版失效，需持续维护——这也是护城河所在

---

## English

MdFetch is a web-to-Markdown API optimized for Chinese sites, built for LLM / RAG ingestion.
It ships 15 site-specific adapters (WeChat, Zhihu, Juejin, CSDN, etc.), a 3-tier fallback extractor,
SSRF protection, and built-in API-key billing.

```bash
npm install && node src/server.js
```

Try it at `http://localhost:8787/` (auto-generated `demo` key). All endpoints require `X-API-Key` header.

License: MIT
