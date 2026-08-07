'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'keys.json');

/** 定价方案：按次计费，中文站点抽取成本主要在带宽与反爬维护 */
const PLANS = {
  free: { name: '免费版', quota: 100, price: 0, rate: 0, concurrency: 2, desc: '每月 100 次，适合个人试用' },
  starter: { name: '基础版', quota: 10000, price: 29, rate: 0.0029, concurrency: 5, desc: '每月 1 万次，约 ¥0.003/次' },
  pro: { name: '专业版', quota: 100000, price: 199, rate: 0.00199, concurrency: 20, desc: '每月 10 万次，约 ¥0.002/次' },
  business: { name: '企业版', quota: 1000000, price: 999, rate: 0.000999, concurrency: 50, desc: '每月 100 万次 + 私有化部署咨询' }
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  ensureDir();
  if (!fs.existsSync(DB_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {
    return {};
  }
}

function save(db) {
  ensureDir();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function currentPeriod() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function genKey(prefix = 'mk') {
  return prefix + '_' + crypto.randomBytes(18).toString('base64url');
}

function createKey(plan = 'free', label = '') {
  if (!PLANS[plan]) throw new Error('UNKNOWN_PLAN');
  const db = load();
  const key = genKey();
  db[key] = {
    key,
    plan,
    label,
    createdAt: new Date().toISOString(),
    period: currentPeriod(),
    used: 0,
    totalUsed: 0,
    lastUsedAt: null
  };
  save(db);
  return db[key];
}

function getKey(key) {
  const db = load();
  return db[key] || null;
}

/** 确保某个固定 Key 存在（用于落地页的公开试用额度） */
function ensureKey(key, plan = 'free', label = '') {
  const db = load();
  if (db[key]) return db[key];
  db[key] = {
    key,
    plan,
    label,
    createdAt: new Date().toISOString(),
    period: currentPeriod(),
    used: 0,
    totalUsed: 0,
    lastUsedAt: null
  };
  save(db);
  return db[key];
}

/** 校验并预扣一次用量，返回 { ok, reason, record, plan, remaining } */
function consume(key, n = 1) {
  if (!key) return { ok: false, reason: 'MISSING_KEY' };
  const db = load();
  const rec = db[key];
  if (!rec) return { ok: false, reason: 'INVALID_KEY' };

  const plan = PLANS[rec.plan] || PLANS.free;
  const p = currentPeriod();
  if (rec.period !== p) {
    rec.period = p;
    rec.used = 0;
  }

  if (rec.used + n > plan.quota) {
    return { ok: false, reason: 'QUOTA_EXCEEDED', record: rec, plan, remaining: Math.max(0, plan.quota - rec.used) };
  }

  rec.used += n;
  rec.totalUsed = (rec.totalUsed || 0) + n;
  rec.lastUsedAt = new Date().toISOString();
  db[key] = rec;
  save(db);

  return { ok: true, record: rec, plan, remaining: plan.quota - rec.used };
}

/** 退回用量（请求失败时不该计费） */
function refund(key, n = 1) {
  const db = load();
  const rec = db[key];
  if (!rec) return;
  rec.used = Math.max(0, rec.used - n);
  rec.totalUsed = Math.max(0, (rec.totalUsed || 0) - n);
  db[key] = rec;
  save(db);
}

function stats() {
  const db = load();
  const keys = Object.values(db);
  const byPlan = {};
  let mrr = 0;
  keys.forEach((k) => {
    byPlan[k.plan] = (byPlan[k.plan] || 0) + 1;
    if (PLANS[k.plan]) mrr += PLANS[k.plan].price;
  });
  return {
    totalKeys: keys.length,
    byPlan,
    mrr,
    totalCalls: keys.reduce((s, k) => s + (k.totalUsed || 0), 0),
    periodCalls: keys.reduce((s, k) => s + (k.period === currentPeriod() ? k.used : 0), 0)
  };
}

module.exports = { PLANS, createKey, ensureKey, getKey, consume, refund, stats, currentPeriod, load };
