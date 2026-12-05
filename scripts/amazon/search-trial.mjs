// 読み取り専用のお試し（2026-12-04 管理人指示「やって」）:
// 蔵で Amazon Music の回URLが空欄の回を、題名で Amazon Music の検索にかけ、同じ番組・同じ題名の回URLを拾えるか確かめる。
// 台帳・シート・GAS には一切書かない。結果は JSON とPRコメントで見せるだけ。
// 使い方: node scripts/amazon/search-trial.mjs [件数=20] [番組名=ニュースの現場から] [出力=amazon-search-trial.json]
import fs from 'node:fs';
import path from 'node:path';

export const SHOWS = {
  'ニュースの現場から': '7337408b-4752-4a85-8f27-4208a2ca8b1d', 'ニュースの学校': 'c0bbd7fe-8cfb-4e94-9ec3-7c825aa70217', '報談': '297be73b-0c9b-4629-85a9-f51e179a1292',
  'スポンジ': '827f3a0a-e2c9-4913-88cf-329697329ec0', 'MEDIA TALK': '55b49660-b1f3-482d-9b1e-791337153bc2', 'こどもそうだんしつ': '0af07b90-b96f-4f5a-a4c7-8da6fddc5685', 'ドーナツ': 'edb44df6-5b86-4b52-88cf-cb270180b9f4',
  'SDGsを話そう': '16cb0d1f-42eb-433b-8696-b435641c4723',
};

// 題名の比べ方: 全角半角・空白・記号の違いを無視する
export function norm(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/[\s　"'“”‘’「」『』（）()【】\[\]〈〉《》・、。，．,.!！?？:：;；\-‐–—~〜…|｜/／#＃]/g, '');
}

// 蔵の公開データから、指定番組で Amazon の回URLが無い回を集め、新しい順に並べて全期間から均等に n 件選ぶ
export function pickTargets(dataDir, show, n) {
  const seen = new Set(), list = [];
  for (const f of fs.readdirSync(path.join(dataDir, 'details'))) {
    if (!f.endsWith('.json')) continue;
    for (const e of JSON.parse(fs.readFileSync(path.join(dataDir, 'details', f), 'utf8'))) {
      if (seen.has(e.id)) continue; seen.add(e.id);
      if (e.show !== show) continue;
      if ((e.links || []).some((u) => /music\.amazon\.[^/]+\/podcasts\/[^/]+\/episodes\//.test(u))) continue;
      list.push({ id: e.id, title: e.title, date: String(e.date || '').slice(0, 10) });
    }
  }
  list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id.localeCompare(b.id)));
  if (list.length <= n) return { missing: list.length, targets: list };
  const out = []; for (let i = 0; i < n; i++) out.push(list[Math.floor((i * list.length) / n)]);
  return { missing: list.length, targets: out };
}

// 「2024年11月26日」→「2024-11-26」
export function isoFromJa(s) {
  const m = String(s || '').match(/(\d{4})年(\d{1,2})月(\d{1,2})日/); if (!m) return '';
  return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
}
const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

// 検索結果の候補から判定する。番組IDが一致する候補だけを見る。
// MATCH: 題名が一致（記号・空白の違いは無視）し、日付が読めた場合は ±2日以内
// CANDIDATE: 題名の片方がもう片方を含む／日付が合わない など、人の確認が要る
export function judge(target, showId, cands) {
  const mine = cands.filter((c) => c.podcastId === showId);
  const t = norm(target.title);
  const exact = mine.filter((c) => norm(c.title) === t);
  const dateOk = (c) => { const d = isoFromJa(c.date); return !d || !target.date || dayDiff(d, target.date) <= 2; };
  const good = exact.filter(dateOk);
  const uniq = (xs) => [...new Map(xs.map((c) => [c.url, c])).values()];
  if (uniq(good).length === 1) return { status: 'MATCH', pick: uniq(good)[0] };
  if (uniq(good).length > 1) return { status: 'MULTI', cands: uniq(good) };
  const loose = uniq(mine.filter((c) => { const x = norm(c.title); return x && t && (x.includes(t) || t.includes(x)); }));
  if (exact.length || loose.length) return { status: 'CANDIDATE', cands: uniq([...exact, ...loose]).slice(0, 3) };
  return { status: 'NOT_FOUND', otherShowHits: uniq(cands.filter((c) => c.podcastId !== showId)).length };
}

// 検索結果ページの回リンクを読む（evaluate で動かすので、この関数の中だけで完結させる）
// 検索画面は shadow DOM（music-* の部品）の中にリンクがあることがあるので、shadow の中までたどる。
export function readEpisodeLinks(doc) {
  const DATE = /(\d{4}年\d{1,2}月\d{1,2}日)/;
  const all = []; const walk = (root) => { root.querySelectorAll('*').forEach((el) => { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); }); }; walk(doc);
  const textOf = (el) => String(el.innerText || el.textContent || '');
  const out = [];
  all.forEach((a) => {
    const href = ((a.getAttribute && (a.getAttribute('href') || a.getAttribute('primary-href') || a.getAttribute('primary-link'))) || '').split('?')[0];
    const m = href.match(/\/podcasts\/([0-9a-f-]{36})\/episodes\/([0-9a-f-]{36})/); if (!m) return;
    let date = '', n = a.parentElement || (a.getRootNode && a.getRootNode().host);
    for (let i = 0; i < 6 && n && !date; i++) { const d = textOf(n).match(DATE); if (d) date = d[1]; n = n.parentElement || (n.getRootNode && n.getRootNode().host); }
    const title = String(a.getAttribute('primary-text') || textOf(a) || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim().split('\n')[0];
    out.push({ podcastId: m[1], episodeId: m[2], url: (/^https?:/.test(href) ? '' : location.origin) + href, title, date });
  });
  return out;
}

async function search(page, query) {
  await page.goto(`https://music.amazon.co.jp/search/${encodeURIComponent(query)}?filter=IsLibrary%7Cfalse&sc=none`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try { await page.waitForLoadState('networkidle', { timeout: 20000 }); } catch { /* 続ける */ }
  await page.waitForTimeout(4000);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(800); }   // 下の段（ポッドキャストのエピソード）を出す
  return page.evaluate(`(${readEpisodeLinks.toString()})(document)`);
}

// 画面のようすを短く記録する（うまく行かないときの手がかり。shadow DOM の中も数える）
async function diagnose(page, file) {
  try { await page.screenshot({ path: file, fullPage: false }); } catch { /* 無視 */ }
  return page.evaluate(() => {
    const all = []; const walk = (root) => { root.querySelectorAll('*').forEach((el) => { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); }); }; walk(document);
    const tags = {}; all.forEach((el) => { const t = el.tagName.toLowerCase(); if (t.includes('-')) tags[t] = (tags[t] || 0) + 1; });
    const hrefs = all.map((el) => (el.getAttribute('href') || el.getAttribute('primary-href') || '')).filter(Boolean).map((h) => h.split('?')[0].replace(/[0-9a-f-]{36}/g, '{id}').replace(/\/[^/]*%[^/]*$/, '/{slug}'));
    const kinds = {}; hrefs.forEach((h) => { const k = h.split('/').slice(0, 6).join('/'); kinds[k] = (kinds[k] || 0) + 1; });
    const deepText = all.filter((el) => el.shadowRoot).map((el) => String(el.shadowRoot.textContent || '')).join(' ');
    return { url: location.href.replace(/\?.*$/, ''), title: document.title, elements: all.length, customTags: tags, links: hrefs.length, linkKinds: kinds, text: String(document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1200), shadowText: deepText.replace(/\s+/g, ' ').slice(0, 1200) };
  });
}

async function main() {
  const [nArg = '20', show = 'ニュースの現場から', outFile = 'amazon-search-trial.json'] = process.argv.slice(2);
  const n = Math.max(1, Math.min(50, +nArg || 20)), showId = SHOWS[show];
  if (!showId) throw new Error('UNKNOWN_SHOW ' + show);
  const { missing, targets } = pickTargets('public/library/data', show, n);
  console.log(`番組: ${show} / Amazon空欄 ${missing}件 / お試し ${targets.length}件`);
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const b = await chromium.launch(), ctx = await b.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', viewport: { width: 1280, height: 2000 } }), page = await ctx.newPage();
  const results = []; let diag = null;
  for (const [i, t] of targets.entries()) {
    let r, tried = [];
    for (const q of [t.title, `${show} ${t.title}`]) {   // 題名だけ → 番組名つき
      let cands = [], error = '';
      try { cands = await search(page, q); } catch (e) { error = String(e.message || e).split('\n')[0].slice(0, 160); }
      if (i < 2) (diag = diag || []).push({ query: q, ...(await diagnose(page, `amazon-search-trial-${i}-${tried.length}.png`)) });
      r = error ? { status: 'ERROR', error } : judge(t, showId, cands);
      tried.push({ query: q === t.title ? '題名' : '番組名+題名', status: r.status, hits: cands.length });
      if (r.status === 'MATCH' || r.status === 'MULTI') break;
      await page.waitForTimeout(3000);
    }
    results.push({ ...t, ...r, tried });
    console.log(`${String(i + 1).padStart(2)}. ${r.status.padEnd(9)} ${t.date} ${t.id} ${t.title.slice(0, 40)}${r.pick ? '  → ' + r.pick.url.split('/episodes/')[1].slice(0, 36) : ''}`);
    await page.waitForTimeout(3000);   // 速く叩きすぎない
  }
  await b.close();
  const counts = results.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});
  const out = { readOnly: true, generatedAt: new Date().toISOString(), show, showId, missing, tried: targets.length, counts, diagnose: diag, results };
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
  console.log('集計', JSON.stringify(counts));
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
