// Amazon 検索お試し（読み取り専用）の判定のテスト
import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, judge, isoFromJa, pickTargets } from '../scripts/amazon/search-trial.mjs';

const SHOW = '7337408b-4752-4a85-8f27-4208a2ca8b1d', OTHER = '55b49660-b1f3-482d-9b1e-791337153bc2';
const c = (title, date = '', podcastId = SHOW, ep = 'a') => ({ podcastId, episodeId: ep, url: `https://music.amazon.co.jp/podcasts/${podcastId}/episodes/${ep}`, title, date });
const t = { id: 'EP-1', title: '物流の「2024年問題」', date: '2024-11-26' };

test('norm は全角半角・空白・かっこの違いを無視する', () => {
  assert.equal(norm('物流の「２０２４年問題」 '), norm('物流の2024年問題'));
});
test('isoFromJa', () => { assert.equal(isoFromJa('2024年1月5日'), '2024-01-05'); assert.equal(isoFromJa('1日前'), ''); });
test('同じ番組・同じ題名・日付±2日なら MATCH', () => {
  assert.equal(judge(t, SHOW, [c('物流の2024年問題', '2024年11月27日')]).status, 'MATCH');
});
test('日付が読めないときは題名一致で MATCH', () => { assert.equal(judge(t, SHOW, [c('物流の2024年問題')]).status, 'MATCH'); });
test('日付が3日以上ずれたら MATCH にしない', () => { assert.equal(judge(t, SHOW, [c('物流の2024年問題', '2024年12月10日')]).status, 'CANDIDATE'); });
test('別の番組の同じ題名は採らない', () => { assert.equal(judge(t, SHOW, [c('物流の2024年問題', '', OTHER)]).status, 'NOT_FOUND'); });
test('同じ題名が2回あれば MULTI', () => { assert.equal(judge(t, SHOW, [c('物流の2024年問題', '', SHOW, 'a'), c('物流の2024年問題', '', SHOW, 'b')]).status, 'MULTI'); });
test('同じURLのリンクが重複しても1件', () => { assert.equal(judge(t, SHOW, [c('物流の2024年問題'), c('物流の2024年問題')]).status, 'MATCH'); });
test('pickTargets は Amazon 空欄だけを全期間から選ぶ', () => {
  const r = pickTargets('public/library/data', 'ニュースの現場から', 20);
  assert.equal(r.targets.length, 20); assert.ok(r.missing > 1000);
  assert.ok(r.targets[0].date > r.targets[19].date);
});
