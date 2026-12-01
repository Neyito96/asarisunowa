// 朝リスの輪 GAS控え係（2026-12-01・Issue #595・#493・#363）
// 本番で動いている GAS のコードを、毎日1回 GitHub に控える。控えは PR で出す（main へ直接は入れない）。
//
// なぜ要るか: 「朝ポキ｜本番ロボGAS」（配信先URL補完 P18/P19）などは、コードの控えが GitHub に無い。
//   本番のエディタにしか無いと、止まったときに直せる人が限られ、引っ越しや引き継ぎもできない。
//
// することは「読む」と「GitHub に PR を出す」だけ:
//   ・本番 GAS のコード・トリガー・シートは一切変えない（Apps Script API でコードを読むだけ）
//   ・前回の控えと同じなら何もしない（PR も作らない）
//   ・秘密らしい文字列（トークン・鍵・Discord 招待URL など）を見つけたプロジェクトは GitHub に出さず、
//     ファイル名と行番号だけを記録して止める（値は記録しない）
//   ・控え先: gas/backup/<名前>/ に本番のファイル名のまま。まだマージされていない控えの PR があれば、そこに足す
//
// 置き場所: 「朝リスの輪 GAS配達係」に「Backup」という名前のファイルで同居する
//   （配達係はすでに Apps Script API でほかのプロジェクトを読む許可を持っている。Delivery・Kicker には触らない）
//
// 準備（管理人が一度だけ・約10分）:
//   1. GitHub の鍵に権限を足す（どちらか）
//      A. 今の鍵「asarisu-sync-kicker」を編集して Contents = Read and write、Pull requests = Read and write を足す
//      B. 新しい Fine-grained token を作る（Neyito96/asarisunowa だけ・上の2つの権限だけ）→
//         スクリプト プロパティ BACKUP_GITHUB_TOKEN に入れる（無ければ GITHUB_TOKEN を使う）
//      ※トークンはスクリプト プロパティ以外に書かない・貼らない
//   2. 配達係に「Backup」ファイルを作り、このファイルの中身を貼って保存
//   3. B1_試しに読む を実行（GitHub には何も書かない）→ 各プロジェクトが「読めた」か、秘密の疑いが無いかを見る
//   4. B2_いま控える を実行 → GitHub に「GAS控え」の PR が1件できれば成功。中身を見てマージ
//   5. B3_毎日の時計を設置 を実行（毎朝4時ごろ1回）
//   ほかのプロジェクト（V2収蔵ボット・清掃ロボなど）も控えるときは、スクリプト プロパティ BACKUP_EXTRA に
//   「名前=スクリプトID」を1行に1つ書く（例: v2-ingest-bot=1qVI_…）。スクリプトIDは各プロジェクトの「プロジェクトの設定」にある
// 止めるとき: B9_時計を外す（または スクリプト プロパティ BACKUP_STOP に理由を書く）
// 前回の結果: B0_前回の結果

var BACKUP_REPO_ = 'Neyito96/asarisunowa';
var BACKUP_DIR_ = 'gas/backup';
var BACKUP_BRANCH_PREFIX_ = 'gas-backup/';
var BACKUP_PROJECTS_ = [
  { slug: 'honban-robot', name: '朝ポキ｜本番ロボGAS（配信先URL補完 P18/P19）', id: '1Ywoelv_gnS6oJQz7CDbAn6PZaS4l2lty-XmhHJUdk9-K5PmvwAE79JJV' },
  { slug: 'playlist-submit', name: '朝リスの輪 プレイリスト投稿受付（本番）', id: '1HpZNp96TQ7S1ilmfyItKI2IxYgdk8ufCsWXSVNEaGkh7_uQRXkr6k1I9' },
  { slug: 'delivery', name: '朝リスの輪 GAS配達係（この控え係も同居）', id: 'SELF' }
];

// ---- 純粋な部品（テストあり: tests/gas-backup.test.mjs） ----

function backupNorm_(s) {
  var t = String(s == null ? '' : s).replace(/\r\n?/g, '\n');
  return t.length && t.charAt(t.length - 1) !== '\n' ? t + '\n' : t;
}
function backupExt_(type) { return type === 'HTML' ? '.html' : type === 'JSON' ? '.json' : '.js'; }

// BACKUP_EXTRA の「名前=ID」を読む。名前は英数字・-・_ だけ
function backupParseExtra_(text) {
  var out = [];
  String(text || '').split(/[\n,]+/).forEach(function (line) {
    var m = line.trim().match(/^([A-Za-z0-9_-]{1,40})\s*=\s*([A-Za-z0-9_-]{20,})$/);
    if (m) out.push({ slug: m[1], name: m[1], id: m[2] });
  });
  return out;
}

// 1プロジェクトの中身 → GitHub に置くファイル
function backupFilesFor_(project, files) {
  var list = (files || []).map(function (f) {
    return { path: BACKUP_DIR_ + '/' + project.slug + '/' + f.name + backupExt_(f.type), content: backupNorm_(f.source) };
  });
  list.sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
  var info = { name: project.name, scriptId: project.id, files: list.map(function (f) { return f.path.slice(BACKUP_DIR_.length + project.slug.length + 2); }) };
  list.push({ path: BACKUP_DIR_ + '/' + project.slug + '/_project.json', content: JSON.stringify(info, null, 2) + '\n' });
  return list;
}

// 秘密らしい文字列を探す。見つけたら場所と種類だけ返す（値は返さない）
var BACKUP_SECRET_PATTERNS_ = [
  { kind: 'GitHubトークン', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/ },
  { kind: 'GoogleのAPIキー', re: /AIza[0-9A-Za-z_-]{35}/ },
  { kind: 'Googleの一時トークン', re: /ya29\.[0-9A-Za-z_-]{20,}/ },
  { kind: '秘密鍵', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'Slackトークン', re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'OpenAI等のキー', re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { kind: 'DiscordのWebhook', re: /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/i },
  { kind: 'Discordの招待URL', re: /discord\.gg\/[A-Za-z0-9]+|discord(?:app)?\.com\/invite\/[A-Za-z0-9]+/i },
  { kind: '秘密の値の直書き', re: /(client_?secret|refresh_?token|access_?token|api_?key|password|passwd)['"]?\s*[:=]\s*['"][^'"\s]{12,}['"]/i }
];
function backupSecretScan_(path, text) {
  var hits = [];
  String(text || '').split('\n').forEach(function (line, i) {
    BACKUP_SECRET_PATTERNS_.forEach(function (p) {
      if (p.re.test(line)) hits.push({ path: path, line: i + 1, kind: p.kind });
    });
  });
  return hits;
}

// GitHub の木（tree）に渡す差分。読めたプロジェクトのフォルダだけ、消えたファイルを消す
function backupTreeEntries_(newFiles, existingPaths, okSlugs) {
  var want = {};
  newFiles.forEach(function (f) { want[f.path] = true; });
  var entries = newFiles.map(function (f) { return { path: f.path, mode: '100644', type: 'blob', content: f.content }; });
  (existingPaths || []).forEach(function (p) {
    var inOk = okSlugs.some(function (s) { return p.indexOf(BACKUP_DIR_ + '/' + s + '/') === 0; });
    if (inOk && !want[p]) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });
  });
  return entries;
}

// ---- Google / GitHub とのやりとり ----

function backupFetch_(url, options, okCodes) {
  var res = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, options || {}));
  var code = res.getResponseCode(), text = res.getContentText();
  if ((okCodes || []).indexOf(code) >= 0) return { _code: code };
  if (code < 200 || code >= 300) throw new Error('HTTP ' + code + ' ' + url.replace(/\?.*/, '') + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
function backupReadProject_(id) {
  return backupFetch_('https://script.googleapis.com/v1/projects/' + id + '/content', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  }).files || [];
}
function backupGitHub_(method, path, body, okCodes) {
  var P = PropertiesService.getScriptProperties();
  var token = P.getProperty('BACKUP_GITHUB_TOKEN') || P.getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('GitHub の鍵が未設定（スクリプト プロパティ BACKUP_GITHUB_TOKEN か GITHUB_TOKEN）');
  return backupFetch_('https://api.github.com/repos/' + BACKUP_REPO_ + path, {
    method: method, contentType: 'application/json', payload: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  }, okCodes);
}
function backupEncodePath_(p) { return p.split('/').map(encodeURIComponent).join('/'); }
function backupExistingPaths_(ref, slugs) {
  var out = [];
  slugs.forEach(function (s) {
    var walk = function (dir) {
      var r = backupGitHub_('get', '/contents/' + backupEncodePath_(dir) + '?ref=' + encodeURIComponent(ref), null, [404]);
      if (r._code === 404 || !Array.isArray(r)) return;
      r.forEach(function (e) { if (e.type === 'dir') walk(e.path); else out.push(e.path); });
    };
    walk(BACKUP_DIR_ + '/' + s);
  });
  return out;
}

// 本番のコードを読んで、秘密の疑いを調べる（GitHub には書かない）
function backupCollect_() {
  var projects = BACKUP_PROJECTS_.concat(backupParseExtra_(PropertiesService.getScriptProperties().getProperty('BACKUP_EXTRA')));
  var files = [], ok = [], report = [];
  projects.forEach(function (p) {
    var id = p.id === 'SELF' ? ScriptApp.getScriptId() : p.id;
    var row = { slug: p.slug, name: p.name };
    try {
      var got = backupFilesFor_({ slug: p.slug, name: p.name, id: id }, backupReadProject_(id));
      var hits = [];
      got.forEach(function (f) { hits = hits.concat(backupSecretScan_(f.path, f.content)); });
      if (hits.length) {
        row.status = 'SECRET_SUSPECT（GitHubに出さない）';
        row.where = hits.slice(0, 20).map(function (h) { return h.path + ':' + h.line + ' ' + h.kind; });
      } else {
        row.status = 'OK';
        row.files = got.length - 1;
        files = files.concat(got);
        ok.push(p.slug);
      }
    } catch (e) {
      row.status = 'READ_ERROR';
      row.error = String(e).slice(0, 200);
    }
    report.push(row);
  });
  return { files: files, okSlugs: ok, report: report };
}

function backupRun_(why) {
  var c = backupCollect_();
  var out = { at: new Date().toISOString(), why: why, projects: c.report };
  if (!c.okSlugs.length) { out.status = 'NOTHING_READ'; return backupLog_(out); }

  var pulls = backupGitHub_('get', '/pulls?state=open&per_page=100');
  var open = pulls.filter(function (pr) { return pr.head && pr.head.repo && pr.head.repo.full_name === BACKUP_REPO_ && pr.head.ref.indexOf(BACKUP_BRANCH_PREFIX_) === 0; })[0];
  var branch, parent;
  if (open) { branch = open.head.ref; parent = open.head.sha; }
  else {
    branch = BACKUP_BRANCH_PREFIX_ + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmm');
    parent = backupGitHub_('get', '/git/ref/heads/main').object.sha;
  }
  var baseTree = backupGitHub_('get', '/git/commits/' + parent).tree.sha;
  var entries = backupTreeEntries_(c.files, backupExistingPaths_(parent, c.okSlugs), c.okSlugs);
  var tree = backupGitHub_('post', '/git/trees', { base_tree: baseTree, tree: entries });
  if (tree.sha === baseTree) { out.status = 'NO_CHANGE'; return backupLog_(out); }

  var commit = backupGitHub_('post', '/git/commits', {
    message: 'GAS控え: 本番のコードを控える（' + c.okSlugs.join('・') + '）', tree: tree.sha, parents: [parent]
  });
  if (open) {
    backupGitHub_('patch', '/git/refs/heads/' + backupEncodePath_(branch), { sha: commit.sha });
    out.status = 'ADDED_TO_PR'; out.pr = open.html_url;
  } else {
    backupGitHub_('post', '/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha });
    var pr = backupGitHub_('post', '/pulls', {
      title: 'GAS控え: 本番で動いているGASのコードを控える（' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd') + '）',
      head: branch, base: 'main',
      body: [
        'GAS控え係（tools/gas-delivery/Backup.js）が自動で作ったPRです。',
        '',
        '- 本番のGASのコードを**読んで控えただけ**です。本番のコード・トリガー・シートは何も変わっていません。',
        '- 控えたプロジェクト: ' + c.okSlugs.join('、'),
        '- 秘密らしい文字列があったプロジェクトは控えていません（GAS配達係の B0_前回の結果 に場所だけ記録）。',
        '- マージすると gas/backup/ に残ります。マージしない間に本番が変わったら、このPRに足していきます。',
        '',
        '関連: #595（GAS控え係）、#493（持続可能性）、#363（コードを main へ）'
      ].join('\n')
    });
    out.status = 'PR_OPENED'; out.pr = pr.html_url;
  }
  return backupLog_(out);
}
function backupLog_(out) {
  PropertiesService.getScriptProperties().setProperty('BACKUP_LAST_LOG', JSON.stringify(out).slice(0, 8000));
  Logger.log(JSON.stringify(out, null, 1));
  return out;
}

// ---- 管理人が押す関数 ----

// 試しに読む: 本番のコードを読み、秘密の疑いを調べるだけ（GitHub には書かない）
function B1_試しに読む() {
  var c = backupCollect_();
  var out = { at: new Date().toISOString(), dryRun: true, projects: c.report, wouldBackUpFiles: c.files.length };
  Logger.log(JSON.stringify(out, null, 1));
  return out;
}
// いま控える: 変わっていれば PR を出す（または控えの PR に足す）
function B2_いま控える() { return backupRun_('手動'); }
// 毎日の時計から呼ばれる
function backupDaily() {
  var stop = PropertiesService.getScriptProperties().getProperty('BACKUP_STOP');
  if (stop) return backupLog_({ at: new Date().toISOString(), status: 'STOPPED', reason: stop });
  try { return backupRun_('毎日'); }
  catch (e) { return backupLog_({ at: new Date().toISOString(), status: 'ERROR_RETRY_TOMORROW', error: String(e).slice(0, 300) }); }
}
function B3_毎日の時計を設置() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backupDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('backupDaily').timeBased().everyDays(1).atHour(4).nearMinute(20).inTimezone('Asia/Tokyo').create();
  Logger.log('毎朝4時ごろの控えを設置しました');
}
function B9_時計を外す() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backupDaily') { ScriptApp.deleteTrigger(t); n++; } });
  Logger.log('外した時計: ' + n);
}
function B0_前回の結果() { var s = PropertiesService.getScriptProperties().getProperty('BACKUP_LAST_LOG'); Logger.log(s || 'まだ控えていません'); return s; }

if (typeof module !== 'undefined') module.exports = {
  backupNorm_: backupNorm_, backupExt_: backupExt_, backupParseExtra_: backupParseExtra_,
  backupFilesFor_: backupFilesFor_, backupSecretScan_: backupSecretScan_, backupTreeEntries_: backupTreeEntries_
};
