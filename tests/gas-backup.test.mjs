import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../tools/gas-delivery/Backup.js', import.meta.url), 'utf8'), ctx);
const B = ctx.module.exports;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('控え: 本番のファイル名のまま gas/backup/<名前>/ に置き、改行をそろえる。日時は入れない', () => {
  const p = { slug: 'honban-robot', name: '本番ロボ', id: 'ID123' };
  const src = [
    { name: 'コード', type: 'SERVER_JS', source: 'function a() {}\r\n' },
    { name: 'appsscript', type: 'JSON', source: '{}' },
    { name: 'form', type: 'HTML', source: '<p>x</p>' },
  ];
  const files = plain(B.backupFilesFor_(p, src));
  assert.deepEqual(files.map((f) => f.path.replace('gas/backup/honban-robot/', '')), ['コード.js', 'appsscript.json', 'form.html', '_project.json']);
  assert.equal(files[0].content, 'function a() {}\n');
  assert.deepEqual(JSON.parse(files[3].content), { name: '本番ロボ', scriptId: 'ID123' });
  assert.deepEqual(files, plain(B.backupFilesFor_(p, src)));
});

test('秘密の疑い: 場所と種類だけ返し、値は返さない。ふつうのコードは引っかからない', () => {
  const text = [
    "var SPOTIFY_CLIENT_SECRET = 'abcdef0123456789abcdef';",
    "var t = 'ghp_" + 'a'.repeat(36) + "';",
    '// https://discord.gg/abcDEF12',
    "var key = props.getProperty('SPOTIFY_REFRESH_TOKEN');",
    "headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }",
    "var ID = '1HpZNp96TQ7S1ilmfyItKI2IxYgdk8ufCsWXSVNEaGkh7_uQRXkr6k1I9';",
  ].join('\n');
  const hits = plain(B.backupSecretScan_('x.js', text));
  assert.deepEqual(hits, ['x.js:1 秘密の値の直書き', 'x.js:2 GitHubトークン', 'x.js:3 Discord']);
});

test('木の差分: 読めたプロジェクトのフォルダだけ、本番から消えたファイルを消す', () => {
  const e = plain(B.backupTreeEntries_([{ path: 'gas/backup/a/X.js', content: 'x\n' }], ['gas/backup/a/X.js', 'gas/backup/a/Old.js', 'gas/backup/b/Keep.js'], ['a']));
  assert.deepEqual(e.map((x) => [x.path, x.sha === null ? 'delete' : 'write']), [['gas/backup/a/X.js', 'write'], ['gas/backup/a/Old.js', 'delete']]);
});

test('BACKUP_EXTRA: 「名前=スクリプトID」を1行ずつ読み、変な行は無視する', () => {
  const r = plain(B.backupParseExtra_('v2-ingest-bot=1qVI_abcdefghijklmnopqrstuvwxyz\n# メモ\nbad name=xyz\ncleaner = 1C3kV3abcdefghijklmnopqrstuvwxyz'));
  assert.deepEqual(r.map((x) => x.slug), ['v2-ingest-bot', 'cleaner']);
});
