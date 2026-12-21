/*
 * Новости Minecraft на главной: патчноуты Java Edition (релизы и снапшоты) и новости Java
 * с launchercontent.mojang.com — оттуда же их берёт официальный лаунчер.
 * Кэш: в памяти 30 минут и на диске (без сети показываются последние сохранённые).
 */
const path = require('path');
const U = require('./util.cjs');
const P = require('./paths.cjs');

const BASE = 'https://launchercontent.mojang.com';
const TTL = 30 * 60 * 1000;
const MAX = 40;
const mem = { t: 0, data: null };

const img = (u) => (u && typeof u === 'string' ? (/^https:\/\//.test(u) ? u : BASE + (u.startsWith('/') ? '' : '/') + u) : '');
const text = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function load() {
  const [notes, news] = await Promise.allSettled([U.fetchJson(`${BASE}/v2/javaPatchNotes.json`), U.fetchJson(`${BASE}/v2/news.json`)]);
  if (notes.status === 'rejected' && news.status === 'rejected') throw notes.reason;
  const patch = (notes.status === 'fulfilled' && Array.isArray(notes.value.entries) ? notes.value.entries : [])
    .filter((e) => e && e.version && e.id)
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0))
    .slice(0, MAX)
    .map((e) => ({ id: String(e.id), version: String(e.version), type: e.type === 'release' ? 'release' : 'snapshot', title: text(e.title, 120), date: e.date || '', image: img(e.image && e.image.url), text: text(e.shortText, 400), content: String(e.contentPath || '') }));
  const java = (news.status === 'fulfilled' && Array.isArray(news.value.entries) ? news.value.entries : [])
    .filter((e) => e && (e.category === 'Minecraft: Java Edition' || (Array.isArray(e.newsType) && e.newsType.includes('Java'))))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0))
    .slice(0, MAX)
    .map((e) => ({ id: String(e.id || e.title), title: text(e.title, 120), date: e.date || '', image: img((e.newsPageImage && e.newsPageImage.url) || (e.playPageImage && e.playPageImage.url)), text: text(e.text, 400), link: /^https:\/\//.test(e.readMoreLink || '') ? e.readMoreLink : '' }));
  return { patch, news: java, updatedAt: Date.now() };
}

async function list(force) {
  if (!force && mem.data && Date.now() - mem.t < TTL) return mem.data;
  const file = path.join(P.cache(), 'news.json');
  try {
    const data = await load();
    mem.t = Date.now();
    mem.data = data;
    U.writeJson(file, data).catch(() => {});
    return data;
  } catch (e) {
    const disk = await U.readJson(file, null);
    if (disk && Array.isArray(disk.patch)) return { ...disk, offline: true };
    throw e;
  }
}

/** Полный текст патчноута (HTML; очищается в интерфейсе) */
async function patchNotes(contentPath) {
  const p = String(contentPath || '');
  if (!/^javaPatchNotes\/[\w.-]+\.json$/.test(p)) throw U.err('err.badFileName');
  const j = await U.fetchJson(`${BASE}/v2/${p}`);
  return { body: String((j && j.body) || ''), title: String((j && j.title) || '') };
}

module.exports = { list, patchNotes };
