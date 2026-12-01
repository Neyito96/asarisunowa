function syncAllAutoPlaylists() {
  const token = getSpotifyUserAccessToken();

  if (!token) {
    throw new Error("Spotifyユーザー認証トークンを取得できませんでした");
  }

  const episodeCache = {};

  getEnabledAutoPlaylistRules_().forEach(function(rule) {
    if (getAutoPlaylistRuleType_(rule) === AUTO_PLAYLIST_RULE_TYPE_THEME_) return;
    syncOneAutoPlaylist_(rule, token, episodeCache);
  });
}

function syncAutoPlaylistByKey_(key) {
  const rule = getAutoPlaylistRuleByKey_(key);

  if (!rule) {
    throw new Error("自動更新ルールが見つかりません: " + String(key || ""));
  }

  syncConfiguredAutoPlaylist_(rule);
}

function syncAutoPlaylistByPlaylistId_(playlistId) {
  const wantedId = String(playlistId || "").trim();
  const rule = AUTO_PLAYLIST_RULES.find(function(item) {
    return String(item && item.playlistId ? item.playlistId : "") === wantedId;
  });

  if (!rule) {
    throw new Error("自動更新ルールが見つかりません: " + wantedId);
  }

  syncConfiguredAutoPlaylist_(rule);
}

function syncConfiguredAutoPlaylist_(rule) {
  if (getAutoPlaylistRuleType_(rule) === AUTO_PLAYLIST_RULE_TYPE_THEME_) {
    throw new Error("themeは候補確認・人間承認経路を使用してください");
  }
  if (rule && rule.enabled === false) {
    throw new Error("自動更新を停止中です: " + String(rule.name || rule.key || "unknown"));
  }

  const token = getSpotifyUserAccessToken();

  if (!token) {
    throw new Error("Spotifyユーザー認証トークンを取得できませんでした");
  }

  syncOneAutoPlaylist_(rule, token);
}

function getLatestReleaseDate_(episodes) {
  // #432: 日本時間の配信日にそろえる（PlaylistJstDate.js）。無ければ従来通り Spotify の release_date
  if (typeof pjdWithJstDates_ === "function") episodes = pjdWithJstDates_(episodes);
  return (episodes || [])
    .map(function(ep) {
      return String(ep && ep.release_date ? ep.release_date : "").trim();
    })
    .filter(Boolean)
    .sort()
    .pop() || "";
}

function syncOneAutoPlaylist_(rule, token, episodeCache) {
  if (getAutoPlaylistRuleType_(rule) === AUTO_PLAYLIST_RULE_TYPE_THEME_) {
    throw new Error("themeのキーワード一致による直接追加は禁止です");
  }
  Logger.log("=== " + rule.name + " ===");

  const episodes = episodeCache
    ? fetchAutoPlaylistEpisodesCached_(rule, token, episodeCache)
    : fetchAutoPlaylistEpisodes_(rule, token);

  const playlistItems =
    getAllSpotifyPlaylistItems_(rule.playlistId, token);

  const existingUris = new Set(
    playlistItems
      .map(function(item) {
        return item && item.item && item.item.uri
          ? String(item.item.uri)
          : "";
      })
      .filter(Boolean)
  );

  const candidates = episodes.filter(function(ep) {
    return matchesAutoPlaylistRule_(ep, rule);
  });

  const newEpisodes = candidates.filter(function(ep) {
    const uri = String(ep && ep.uri ? ep.uri : "");
    return uri && !existingUris.has(uri);
  });

  Logger.log("判定通過件数: " + candidates.length);
  Logger.log("新規追加対象: " + newEpisodes.length);

  if (!newEpisodes.length) {
    Logger.log(
      candidates.length
        ? "判定通過候補はすべて登録済みです ✅"
        : "追加対象なし ✅"
    );
    return;
  }

  if (rule.requireSheetLinkBeforeWrite === true) {
    assertAutoPlaylistSheetLinkBeforeWrite_(rule);
  }

  const dateContext = rule.updateLatestDateOnAdd === true ? prepareAutoLatestDateReflectionV1_(rule) : null;
  if (rule.addIndividually === true) {
    const result =
      addAutoPlaylistEpisodesIndividually_(rule, token, newEpisodes);

    if (
      result.addedCount > 0 &&
      rule.updateLatestDateOnAdd === true
    ) {
      reflectAddedAutoLatestDateV1_(rule, result.addedEpisodes, dateContext);
    }

    return;
  }

  addAutoPlaylistEpisodesBatch_(rule, token, newEpisodes);

  if (rule.updateLatestDateOnAdd === true) {
    reflectAddedAutoLatestDateV1_(rule, newEpisodes, dateContext);
  }
}

// syncOneAutoPlaylist_ が呼んでいたが、本番にも GitHub にも定義が無かった（2026-12-01 発見）。
// そのため一緒新聞・とよひで・キノドウガの時計は、新しい回が見つかった日にだけ、回を足す前に止まっていた。
// ほかの経路（自動更新V1・テーマ確認）と同じく、足した回のいちばん新しい配信日を作業台のF列（最終更新日）へ書く。
// 回の追加はもう済んでいるので、日付の書き込みに失敗しても止めずに記録だけ残す。
function prepareAutoLatestDateReflectionV1_(rule) {
  return { playlistId: rule && rule.playlistId };
}
function reflectAddedAutoLatestDateV1_(rule, addedEpisodes, context) {
  const date = getLatestReleaseDate_(addedEpisodes || []);
  if (!date) return;
  try {
    updatePlaylistLatestDate_(rule.playlistId, date);
  } catch (e) {
    Logger.log("最終更新日の書き込みを見送り: " + rule.playlistId + " " + (e && e.message || e));
  }
}
