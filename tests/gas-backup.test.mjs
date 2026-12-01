import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../tools/gas-delivery/Backup.js', import.meta.url), 'utf8'), ctx);
const B = ctx.module.exports;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('控え: 本番のファイル名のまま gas/backup/<名前>/ に置き、改行をそろえる', () => {
  const files = plain(B.backupFilesFor_({ slug: 'honban-robot', name: '本番ロボ', id: 'ID123' }, [
    { name: 'コード', type: 'SERVER_JS', source: 'function a() {}\r\n' },
    { name: 'appsscript', type: 'JSON', source: '{"timeZone":"Asia/Tokyo"}' },
    { name: 'form', type: 'HTML', source: '<p>x</p>' },
  ]));
  assert.deepEqual(files.map((f) => f.path), [
    'gas/backup/honban-robot/appsscript.json',
    'gas/backup/honban-robot/form.html',
    'gas/backup/honban-robot/コード.js',
    'gas/backup/honban-robot/_project.json',
  ]);
  assert.equal(files[2].content, 'function a() {}\n');
  assert.equal(files[0].content, '{"timeZone":"Asia/Tokyo"}\n');
  const info = JSON.parse(files[3].content);
  assert.equal(info.scriptId, 'ID123');
  assert.deepEqual(info.files, ['appsscript.json', 'form.html', 'コード.js']);
});

test('控え: 中身が同じなら毎回同じ文字列になる（日時を入れない＝変わっていなければ PR を作らない）', () => {
  const p = { slug: 's', name: 'n', id: 'i' };
  const src = [{ name: 'A', type: 'SERVER_JS', source: 'var a;' }];
  assert.deepEqual(plain(B.backupFilesFor_(p, src)), plain(B.backupFilesFor_(p, src)));
});

test('秘密の疑い: トークン・鍵・招待URLを見つけ、場所と種類だけ返す（値は返さない）', () => {
  const text = [
    "var ok = SpreadsheetApp.openById('1ZAl4Qabcdefghijklmnopqrstuvwxyz012345');",
    "var SPOTIFY_CLIENT_SECRET = 'abcdef0123456789abcdef';",
    "var t = 'ghp_" + 'a'.repeat(36) + "';",
    "// https://discord.gg/abcDEF12",
    "var token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');",
  ].join('\n');
  const hits = plain(B.backupSecretScan_('x.js', text));
  assert.deepEqual(hits.map((h) => h.line), [2, 3, 4]);
  assert.ok(hits.every((h) => !('value' in h)));
  assert.ok(!JSON.stringify(hits).includes('abcdef0123456789'));
});

test('秘密の疑い: ふつうのコード（スクリプトプロパティから読む・ID）は引っかからない', () => {
  const text = [
    "var key = props.getProperty('SPOTIFY_REFRESH_TOKEN');",
    "headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }",
    "var DELIVERY_TARGET_SCRIPT_ID = '1HpZNp96TQ7S1ilmfyItKI2IxYgdk8ufCsWXSVNEaGkh7_uQRXkr6k1I9';",
  ].join('\n');
  assert.deepEqual(plain(B.backupSecretScan_('y.js', text)), []);
});

test('木の差分: 読めたプロジェクトのフォルダだけ、本番から消えたファイルを消す', () => {
  const newFiles = [{ path: 'gas/backup/a/X.js', content: 'x\n' }];
  const existing = ['gas/backup/a/X.js', 'gas/backup/a/Old.js', 'gas/backup/b/Keep.js'];
  const e = plain(B.backupTreeEntries_(newFiles, existing, ['a']));
  assert.deepEqual(e.map((x) => [x.path, x.sha === null ? 'delete' : 'write']), [
    ['gas/backup/a/X.js', 'write'],
    ['gas/backup/a/Old.js', 'delete'],
  ]);
});

test('BACKUP_EXTRA: 「名前=スクリプトID」を1行ずつ読み、変な行は無視する', () => {
  const r = plain(B.backupParseExtra_('v2-ingest-bot=1qVI_abcdefghijklmnopqrstuvwxyz\n\n# メモ\nbad name=xyz\ncleaner = 1C3kV3abcdefghijklmnopqrstuvwxyz'));
  assert.deepEqual(r.map((x) => x.slug), ['v2-ingest-bot', 'cleaner']);
});
