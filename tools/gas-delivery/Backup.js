// 朝リスの輪 GAS控え係（2026-12-01・Issue #595）
// GitHub に控えの無い本番 GAS のコードを、毎朝読んで gas/backup/ へ PR で控える。
// ・本番は読むだけ（コード・トリガー・シートは変えない）。変わっていなければ何もしない
// ・控えの PR がマージ待ちの間は、新しい PR を作らない（マージされたら翌朝から再開）
// ・秘密らしい文字列（トークン・鍵・Discord の招待URL など）があるプロジェクトは出さず、場所だけ記録する
// 置き場所: 「朝リスの輪 GAS配達係」に「Backup」というファイルで同居（Apps Script API の許可は配達係のものを使う）
//
// 準備（管理人が一度だけ）:
//   1. GitHub の鍵「asarisu-sync-kicker」に Contents と Pull requests の Read and write を足す（GITHUB_TOKEN をそのまま使う）
//   2. このファイルを配達係の「Backup」に貼って保存
//   3. B1_試しに読む（GitHub には書かない）→ B2_いま控える（PR が1件できる）→ B3_毎日の時計を設置
// 控えるものを足す: スクリプト プロパティ BACKUP_EXTRA に「名前=スクリプトID」を1行に1つ（V2収蔵ボット・清掃ロボなど）
// 止める: B9_時計を外す ／ 前回の結果: B0_前回の結果

var BACKUP_REPO_ = 'Neyito96/asarisunowa';
var BACKUP_DIR_ = 'gas/backup';
// 既定は GitHub に控えの無いものだけ（投稿受付は scripts/google-apps-script/、配達係は tools/gas-delivery/ が正本）
var BACKUP_PROJECTS_ = [
  { slug: 'honban-robot', name: '朝ポキ｜本番ロボGAS（配信先URL補完 P18/P19）', id: '1Ywoelv_gnS6oJQz7CDbAn6PZaS4l2lty-XmhHJUdk9-K5PmvwAE79JJV' }
];

// ---- 純粋な部品（テスト: tests/gas-backup.test.mjs） ----

function backupNorm_(s) {
  var t = String(s == null ? '' : s).replace(/\r\n?/g, '\n');
  return t && t.slice(-1) !== '\n' ? t + '\n' : t;
}
function backupParseExtra_(text) {
  return String(text || '').split('\n').map(function (l) { return l.trim().match(/^([A-Za-z0-9_-]{1,40})\s*=\s*([A-Za-z0-9_-]{20,})$/); })
    .filter(Boolean).map(function (m) { return { slug: m[1], name: m[1], id: m[2] }; });
}
// 1プロジェクト → 置くファイル（本番のファイル名のまま。日時は入れない＝同じ中身なら同じ結果）
function backupFilesFor_(p, files) {
  var ext = { HTML: '.html', JSON: '.json' };
  return (files || []).map(function (f) {
    return { path: BACKUP_DIR_ + '/' + p.slug + '/' + f.name + (ext[f.type] || '.js'), content: backupNorm_(f.source) };
  }).concat([{ path: BACKUP_DIR_ + '/' + p.slug + '/_project.json', content: JSON.stringify({ name: p.name, scriptId: p.id }, null, 2) + '\n' }]);
}
// 秘密らしい文字列の場所と種類だけを返す（値は返さない）
var BACKUP_SECRETS_ = [
  ['GitHubトークン', /\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}/],
  ['GoogleのキーやAPIトークン', /AIza[\w-]{35}|ya29\.[\w-]{20,}/],
  ['秘密鍵', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['ほかのサービスのキー', /xox[abprs]-[\w-]{10,}|\bsk-[\w-]{20,}/],
  ['Discord', /discord(?:app)?\.com\/(?:api\/webhooks|invite)\/|discord\.gg\//i],
  ['秘密の値の直書き', /(client_?secret|refresh_?token|access_?token|api_?key|password)['"]?\s*[:=]\s*['"][^'"\s]{12,}['"]/i]
];
function backupSecretScan_(path, text) {
  var hits = [];
  String(text || '').split('\n').forEach(function (line, i) {
    BACKUP_SECRETS_.forEach(function (s) { if (s[1].test(line)) hits.push(path + ':' + (i + 1) + ' ' + s[0]); });
  });
  return hits;
}
// GitHub の木に渡す差分。読めたプロジェクトのフォルダでは、本番から消えたファイルも消す
function backupTreeEntries_(files, existing, okSlugs) {
  var want = {};
  files.forEach(function (f) { want[f.path] = 1; });
  var gone = (existing || []).filter(function (p) {
    return !want[p] && okSlugs.some(function (s) { return p.indexOf(BACKUP_DIR_ + '/' + s + '/') === 0; });
  });
  return files.map(function (f) { return { path: f.path, mode: '100644', type: 'blob', content: f.content }; })
    .concat(gone.map(function (p) { return { path: p, mode: '100644', type: 'blob', sha: null }; }));
}

// ---- Google / GitHub ----

function backupFetch_(url, opt) {
  var res = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true, contentType: 'application/json' }, opt));
  var code = res.getResponseCode(), text = res.getContentText();
  if (code === 404 && opt.allow404) return null;
  if (code < 200 || code >= 300) throw new Error('HTTP ' + code + ' ' + url.replace(/\?.*/, '') + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
function backupGitHub_(method, path, body, allow404) {
  var token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('GITHUB_TOKEN が未設定');
  return backupFetch_('https://api.github.com/repos/' + BACKUP_REPO_ + path, {
    method: method, payload: body ? JSON.stringify(body) : undefined, allow404: allow404,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
  });
}
function backupListPaths_(ref, dir) {
  var r = backupGitHub_('get', '/contents/' + dir.split('/').map(encodeURIComponent).join('/') + '?ref=' + ref, null, true) || [];
  return [].concat.apply([], r.map(function (e) { return e.type === 'dir' ? backupListPaths_(ref, e.path) : [e.path]; }));
}

// 本番のコードを読んで、秘密の疑いを調べる（GitHub には書かない）
function backupCollect_() {
  var out = { files: [], okSlugs: [], report: [] };
  BACKUP_PROJECTS_.concat(backupParseExtra_(PropertiesService.getScriptProperties().getProperty('BACKUP_EXTRA'))).forEach(function (p) {
    try {
      var src = backupFetch_('https://script.googleapis.com/v1/projects/' + p.id + '/content', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).files;
      var files = backupFilesFor_(p, src);
      var hits = [].concat.apply([], files.map(function (f) { return backupSecretScan_(f.path, f.content); }));
      if (hits.length) { out.report.push({ slug: p.slug, status: 'SECRET_SUSPECT（出さない）', where: hits.slice(0, 20) }); return; }
      out.files = out.files.concat(files); out.okSlugs.push(p.slug);
      out.report.push({ slug: p.slug, status: 'OK', files: files.length - 1 });
    } catch (e) { out.report.push({ slug: p.slug, status: 'READ_ERROR', error: String(e).slice(0, 200) }); }
  });
  return out;
}

function backupRun_(why) {
  var out = { at: new Date().toISOString(), why: why }, c = { okSlugs: [] };
  var waiting = backupGitHub_('get', '/pulls?state=open&per_page=100').filter(function (pr) { return pr.head.ref.indexOf('gas-backup/') === 0; })[0];
  if (!waiting) { c = backupCollect_(); out.projects = c.report; }
  if (waiting) out.status = 'PR_WAITING（' + waiting.html_url + ' のマージ待ち）';
  else if (!c.okSlugs.length) out.status = 'NOTHING_READ';
  else {
    var main = backupGitHub_('get', '/git/ref/heads/main').object.sha;
    var base = backupGitHub_('get', '/git/commits/' + main).tree.sha;
    var existing = [].concat.apply([], c.okSlugs.map(function (s) { return backupListPaths_(main, BACKUP_DIR_ + '/' + s); }));
    var tree = backupGitHub_('post', '/git/trees', { base_tree: base, tree: backupTreeEntries_(c.files, existing, c.okSlugs) });
    if (tree.sha === base) out.status = 'NO_CHANGE';
    else {
      var day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'), branch = 'gas-backup/' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmm');
      var commit = backupGitHub_('post', '/git/commits', { message: 'GAS控え: ' + c.okSlugs.join('・') + '（' + day + '）', tree: tree.sha, parents: [main] });
      backupGitHub_('post', '/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha });
      out.pr = backupGitHub_('post', '/pulls', {
        title: 'GAS控え: 本番GASのコードの控え（' + day + '）', head: branch, base: 'main',
        body: 'GAS控え係（tools/gas-delivery/Backup.js）が自動で作ったPRです。\n\n本番のコードを**読んで控えただけ**で、本番は何も変わっていません。控えたもの: ' + c.okSlugs.join('、') + '\n\n#595'
      }).html_url;
      out.status = 'PR_OPENED';
    }
  }
  PropertiesService.getScriptProperties().setProperty('BACKUP_LAST_LOG', JSON.stringify(out).slice(0, 8000));
  Logger.log(JSON.stringify(out, null, 1));
  return out;
}

// ---- 管理人が押す関数 ----
function B1_試しに読む() { var c = backupCollect_(); Logger.log(JSON.stringify(c.report, null, 1)); return c.report; }
function B2_いま控える() { return backupRun_('手動'); }
function backupDaily() { return backupRun_('毎日'); }
function B3_毎日の時計を設置() {
  B9_時計を外す();
  ScriptApp.newTrigger('backupDaily').timeBased().everyDays(1).atHour(4).nearMinute(20).inTimezone('Asia/Tokyo').create();
  Logger.log('毎朝4時ごろの控えを設置しました');
}
function B9_時計を外す() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backupDaily') ScriptApp.deleteTrigger(t); });
}
function B0_前回の結果() { var s = PropertiesService.getScriptProperties().getProperty('BACKUP_LAST_LOG'); Logger.log(s || 'まだ控えていません'); return s; }

if (typeof module !== 'undefined') module.exports = {
  backupNorm_: backupNorm_, backupParseExtra_: backupParseExtra_, backupFilesFor_: backupFilesFor_,
  backupSecretScan_: backupSecretScan_, backupTreeEntries_: backupTreeEntries_
};
