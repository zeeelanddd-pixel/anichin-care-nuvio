/*
 * DongSub - Nuvio provider
 * Uses only publicly accessible pages and media URLs.
 * Does not bypass challenges, login requirements, tokens, or access restrictions.
 *
 * Site-specific settings are the variables below. Everything between the
 * SHARED ENGINE markers is identical in every provider that carries them. Edit it in
 * anichin-care.js, then run `node tools/sync-engine.js`; the contract test fails if they differ.
 * DongSub has its own page layout (/anime/<slug>, episodes at /<year>/<slug>.html), so it defines SITE_HOOKS for search and episode lists.
 */
var VERSION = "1.10.0";
var PROVIDER = "DongSub";
var LOG_NAME = "DongSubCare";
var BASE = "https://dongsub.org";
// true: when nothing is found, show one "⚠" card that says why. Set to false to hide it.
var SHOW_DIAGNOSTICS = true;

// DongSub lists series at /anime/<slug> (and /category/<slug>) and each episode is a post at /<year>/<slug>.html.
// These two hooks replace the theme-specific search and episode parsing; the rest is the engine.
var SITE_HOOKS = {
  search: function (title, season, deadline) {
    var queries = queryVariants(title), i = 0;
    function slugOf(u) { var m = /\/(?:anime|category)\/([^/?#]+)/i.exec(u || ""); return m ? m[1] : ""; }
    function animeCards(html, pageUrl) {
      var out = [], at = {}, re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, m;
      while ((m = re.exec(html))) {
        var u = absUrl(decodeHtml(m[1]), pageUrl), slug = /\/anime\/([^/?#]+)/i.exec(u || "");
        if (!slug || hostOf(u) !== hostOf(BASE)) continue;
        var text = stripTags(m[2]);
        // The same link appears once for the poster and once for the title (plus a status line); keep the longest title-like text.
        if (/^(?:Ongoing|Completed)\b/i.test(text) || !text) continue;
        if (at[slug[1]] === undefined) { at[slug[1]] = out.length; out.push({ url: BASE + "/anime/" + slug[1], title: text }); }
        else if (text.length > out[at[slug[1]]].title.length) out[at[slug[1]]].title = text;
      }
      return out;
    }
    function articleCards(html, pageUrl) {
      var out = [], seen = {}, re = /<article\b[^>]*>([\s\S]*?)<\/article>/gi, m;
      while ((m = re.exec(html))) {
        var cat = /href=["'](https?:\/\/[^"']+\/(?:category|anime)\/[^"']+)["']/i.exec(m[1]);
        var post = /href=["'](https?:\/\/[^"']+\/\d{4}\/[^"']+\.html)["']/i.exec(m[1]);
        var u = cat ? cat[1] : (post ? post[1] : "");
        var tm = /<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(m[1]) || /\balt=["']([^"']+)["']/i.exec(m[1]);
        var text = stripTags(tm ? tm[1] : "");
        if (!u || !text || seen[u]) continue;
        seen[u] = true;
        out.push({ url: absUrl(u, pageUrl), title: text });
      }
      return out;
    }
    // A series page lists only its newest episodes; the category page holds the rest. Fetch both for the best matches.
    function withCategory(ranked) {
      var out = [];
      for (var k = 0; k < ranked.length; k++) {
        var slug = slugOf(ranked[k].url);
        // The category page (complete list) ranks first, so a missing episode is reported against the full range.
        if (k < 2 && slug && /\/anime\//i.test(ranked[k].url)) out.push({ url: BASE + "/category/" + slug, title: ranked[k].title, score: ranked[k].score, tier: ranked[k].tier });
        out.push(ranked[k]);
      }
      return out;
    }
    function next() {
      if (i >= queries.length) return Promise.resolve([]);
      var q = queries[i++];
      return fetchText(BASE + "/?s=" + encodeURIComponent(q), BASE + "/", deadline).then(function (r) {
        var items = r ? animeCards(r.text, r.url) : [];
        if (!items.length && r) items = articleCards(r.text, r.url);
        var ranked = rankCandidates(items, title, season);
        if (ranked.length) return withCategory(ranked);
        trace("'" + q + "': cari " + items.length + (items.length ? " [" + items.slice(0, 2).map(function (x) { return clip(x.title, 34); }).join(" | ") + "]" : ""));
        return next();
      });
    }
    return next();
  },
  parseEpisodes: function (html, pageUrl) {
    var out = [], seen = {}, re = /<a\b[^>]*href=["']([^"']+\/\d{4}\/[^"']+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi, m;
    while ((m = re.exec(html))) {
      var u = absUrl(decodeHtml(m[1]), pageUrl);
      if (!u || seen[u] || hostOf(u) !== hostOf(BASE)) continue;
      var label = stripTags(m[2]);
      var n = /episode[\s_-]*0*(\d+(?:\.\d+)?)/i.exec(u) || /episode[\s_-]*0*(\d+(?:\.\d+)?)/i.exec(label) || /\bep[\s._-]*0*(\d+(?:\.\d+)?)/i.exec(u);
      if (!n) continue;
      seen[u] = true;
      out.push({ url: u, num: Number(n[1]), label: label || slugText(u) });
    }
    return out;
  }
};

/* ==== SHARED ENGINE START ==== */
// Sites whose pages differ from the shared WordPress theme (animechina.js, dongsub.js) define SITE_HOOKS in their own
// header: { search(title, season, deadline), parseEpisodes(html, pageUrl) }. Everything else stays identical.
var HOOKS = (typeof SITE_HOOKS !== "undefined" && SITE_HOOKS) ? SITE_HOOKS : {};
var UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36";
var MAX_RESULTS = 16;
var REQUEST_BUDGET_MS = 45000;
var SIZE_BUDGET_MS = 6000; // time allowed for reading file sizes after the streams are known
var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) ? String(TMDB_API_KEY) : "";

// Hosts whose embed pages this provider knows how to read (subdomains included).
var KNOWN_HOSTS = /(?:^|\.)(?:ok\.ru|odnoklassniki\.ru|rumble\.com|dailymotion\.com|dmcdn\.net|dai\.ly|d\.tube|dtube\.video|odysee\.com|odysee\.tv|lbry\.tv)$/;
// Player pages whose media link is hidden only by the standard "packer" script obfuscation (no key, token or login involved).
var PACKED_HOSTS = /(?:^|\.)(?:morencius|vidhide|streamwish|rubyvidhub|streamruby|rubystm|stmruby|nuvorel)\.[a-z.]+$|(?:^|\.)yurn\.online$/;
var DTUBE_CDN = "https://nas1.d.tube";
var B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
// Players that need scripts or tokens this project does not work around; never fetched.
var UNREADABLE_HOSTS = /(?:^|\.)(?:mega\.(?:nz|io)|hlswish|embedwish|awish|dood|d000d|ds2play|filemoon|mixdrop|streamtape|voe|vtube|drive\.google\.com|youtube\.com|youtu\.be|facebook\.com|vikingfile\.com|transfernow\.net|terabox)(?:\.|$)/i;
var OKRU_QUALITY = { mobile: 144, lowest: 240, low: 360, sd: 480, hd: 720, full: 1080, quad: 1440, ultra: 2160 };
// Words that describe the release rather than the series; ignored when comparing titles.
var NOISE_WORDS = /\b(?:episode|eps?)\s*\d+(?:\.\d+)?(?:\s+\d+)?\b|\b(?:sub|subs|subtitle|subtitles|indo|indonesia|indonesian|english|eng|hardsub|softsub|dub|dubbed|multiple|multi)\b/g;

function log(msg) {
  try { console.log("[" + LOG_NAME + " v" + VERSION + "] " + String(msg)); } catch (e) {}
}
// Why a lookup returned nothing. It is shown as one "⚠" card (SHOW_DIAGNOSTICS in the file header).
// Nuvio's card displays only `name` (bold line) and `quality` (line below), so the short cause goes into `name`
// and the detail into `quality`; `title` keeps the full sentence. Higher stages are further along and win.
var diag = { stage: 0, text: "", short: "", detail: "", notes: [], trace: [] };
function resetDiag() { diag = { stage: 0, text: "", short: "", detail: "", notes: [], trace: [] }; }
function clip(text, n) { text = String(text || ""); return text.length > n ? text.slice(0, n - 1) + "…" : text; }
function why(stage, text, short, detail) {
  log("why[" + stage + "]: " + text);
  if (stage >= diag.stage) { diag.stage = stage; diag.text = text; diag.short = short || ""; diag.detail = detail || ""; }
}
function warn(text) {
  log(text);
  if (diag.notes.length < 4 && diag.notes.indexOf(text) < 0) diag.notes.push(text);
}
function trace(text) { if (diag.trace.length < 4) diag.trace.push(text); }
function pathOf(url) { return String(url || "").replace(/^https?:\/\/[^/]+/i, "").split("?")[0].slice(0, 32); }
function diagnosticCards() {
  var on = typeof SHOW_DIAGNOSTICS !== "undefined" && SHOW_DIAGNOSTICS;
  if (!on || (typeof DISABLE_DIAGNOSTICS !== "undefined" && DISABLE_DIAGNOSTICS)) return [];
  var text = diag.text || "penyebab tidak diketahui";
  if (diag.stage >= 6 && diag.notes.length) text += " [" + diag.notes.join("; ") + "]";
  return [{
    name: "⚠ " + (diag.short || "Penyebab tidak diketahui"),
    title: "Tidak ada stream: " + text,
    url: BASE + "/",
    quality: clip(diag.detail, 150) || "Info",
    headers: { "User-Agent": UA }
  }];
}
function decodeHtml(s) {
  // &amp; is decoded last so "&amp;quot;" becomes "&quot;" and not a quote.
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, function (_, x) { return String.fromCharCode(parseInt(x, 16)); })
    .replace(/&#([0-9]+);/g, function (_, x) { return String.fromCharCode(parseInt(x, 10)); })
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
function stripTags(s) {
  return decodeHtml(String(s || "").replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}
function absUrl(u, base) {
  u = decodeHtml(String(u || "").trim());
  if (!u || /^(?:javascript|data|mailto|tel|about|blob):|^#/i.test(u) || /[\s<>"]/.test(u)) return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  var b = String(base || BASE);
  var origin = /^(https?:\/\/[^/?#]+)/i.exec(b);
  if (!origin) return "";
  if (u.charAt(0) === "/") return origin[1] + u;
  var dir = b.split("#")[0].split("?")[0];
  dir = dir.substring(0, dir.lastIndexOf("/") + 1);
  if (dir.length <= origin[1].length) dir = origin[1] + "/";
  return dir + u;
}
function hostOf(u) {
  var m = /^https?:\/\/([^/:?#]+)/i.exec(String(u || ""));
  return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
}
function sameUrl(a, b) {
  function clean(u) { return String(u || "").split("#")[0].replace(/\/+$/, "").toLowerCase(); }
  return clean(a) === clean(b);
}
function isKnownHost(h) { return KNOWN_HOSTS.test(h || "") || PACKED_HOSTS.test(h || ""); }
function isMedia(u) { return /\.(?:m3u8|mp4)(?:$|[?#])/i.test(String(u || "")); }
function sourceName(h) {
  if (/(?:^|\.)(?:ok\.ru|odnoklassniki\.ru|okcdn\.ru|mycdn\.me)$/.test(h)) return "OK.ru";
  if (/(?:^|\.)(?:rumble\.com|rumble\.cloud|rmbl\.ws)$/.test(h)) return "Rumble";
  if (/(?:^|\.)(?:dailymotion\.com|dmcdn\.net|dai\.ly)$/.test(h)) return "Dailymotion";
  if (/(?:^|\.)(?:odysee\.com|odysee\.tv|odycdn\.com|lbry\.tv)$/.test(h)) return "Odysee";
  if (/(?:^|\.)(?:d\.tube|dtube\.video)$/.test(h)) return "DTube";
  if (/(?:^|\.)(?:morencius|vidhide|yurn)\./.test(h)) return "VidHide";
  if (/(?:^|\.)(?:rubyvidhub|streamruby|rubystm|stmruby|nuvorel)\./.test(h)) return "StreamRuby";
  if (/(?:^|\.)streamwish\./.test(h)) return "Streamwish";
  return h || PROVIDER;
}
function compact(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
function unique(items) {
  var seen = {}, out = [];
  for (var i = 0; i < items.length; i++) {
    if (items[i] && !seen[items[i]]) { seen[items[i]] = true; out.push(items[i]); }
  }
  return out;
}

/* ---------- Title matching ---------- */
function norm(s) {
  return stripTags(s).toLowerCase().replace(/&/g, " and ")
    .replace(/\b(donghua|sub indo|subtitle indonesia)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
function scoreNorm(s) {
  return norm(s).replace(NOISE_WORDS, " ").replace(/\bend\s*$/, " ").replace(/\s+/g, " ").trim();
}
function tokensOf(s) { return unique(scoreNorm(s).split(" ")); }
// True when two strings differ by at most one substitution, insertion, deletion or adjacent swap.
function withinOneEdit(a, b) {
  if (a === b) return true;
  var la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  var i = 0;
  while (i < la && i < lb && a.charAt(i) === b.charAt(i)) i++;
  if (la === lb) {
    if (a.substring(i + 1) === b.substring(i + 1)) return true;
    return a.charAt(i) === b.charAt(i + 1) && a.charAt(i + 1) === b.charAt(i) && a.substring(i + 2) === b.substring(i + 2);
  }
  return la > lb ? a.substring(i + 1) === b.substring(i) : b.substring(i + 1) === a.substring(i);
}
// Sites misspell titles ("Deamon Hunter", "Steller"); tolerate one typo in words of 5+ letters.
function sameToken(a, b) { return a === b || (a.length >= 5 && b.length >= 5 && withinOneEdit(a, b)); }
function scoreTokens(aa, bb) {
  if (!aa.length || !bb.length) return 0;
  var used = {}, hit = 0, i, j;
  for (i = 0; i < aa.length; i++) {
    for (j = 0; j < bb.length; j++) {
      if (!used[j] && sameToken(aa[i], bb[j])) { used[j] = true; hit++; break; }
    }
  }
  return (2 * hit) / (aa.length + bb.length);
}
// "Gu An [One Slash to the Heavens]" is also known as "Gu An" and as "One Slash to the Heavens".
function titleVariants(s) {
  s = String(s || "");
  var out = [s], inner = [], m, re = /[\[(]([^\]\[()]+)[\])]/g;
  while ((m = re.exec(s))) { if (tokensOf(m[1]).length >= 2) inner.push(m[1]); }
  if (inner.length) {
    out.push(s.replace(/[\[(][^\]\[()]*[\])]/g, " "));
    for (var i = 0; i < inner.length; i++) out.push(inner[i]);
  }
  return out;
}
function titleScore(a, b) {
  var av = titleVariants(a), bv = titleVariants(b), best = 0;
  for (var i = 0; i < av.length; i++) {
    for (var j = 0; j < bv.length; j++) {
      var sc = scoreTokens(tokensOf(av[i]), tokensOf(bv[j]));
      if (sc > best) best = sc;
    }
  }
  return best;
}
function seasonMarker(normalized) {
  var m = /\bseason (\d+)\b/.exec(normalized) || /\bs(\d{1,2})\b/.exec(normalized) ||
          /\b(\d+)(?:st|nd|rd|th) season\b/.exec(normalized);
  return m ? Number(m[1]) : 0;
}

/* ---------- HTTP ---------- */
function fetchText(url, referer, deadline, extraHeaders) {
  if (Date.now() > deadline) return Promise.resolve(null);
  var headers = { "User-Agent": UA, "Accept": "text/html,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "id-ID,id;q=0.9,en;q=0.7" };
  if (referer) headers.Referer = referer;
  if (extraHeaders) {
    for (var k in extraHeaders) if (Object.prototype.hasOwnProperty.call(extraHeaders, k)) headers[k] = extraHeaders[k];
  }
  return fetch(url, { method: "GET", headers: headers, redirect: "follow" }).then(function (r) {
    return r.text().then(function (body) {
      // Some fetch polyfills omit `status`; fall back to `ok` instead of treating it as a failure.
      var status = Number(r.status);
      if (!status) status = r.ok === false ? 500 : 200;
      if (status === 403 || status === 429 || status === 503) {
        log("Access denied with HTTP " + status + " on " + hostOf(url) + "; access restrictions will not be bypassed");
        why(2, "situs memblokir permintaan (HTTP " + status + ") di " + hostOf(url) + "; tidak dicoba ditembus", "Diblokir situs (HTTP " + status + ")", hostOf(url) + " menolak permintaan Nuvio");
        return null;
      }
      if (status < 200 || status >= 400) { log("HTTP " + status + " on " + hostOf(url)); trace(pathOf(url) + " HTTP " + status); return null; }
      if (/cf-browser-verification|challenge-platform|just a moment/i.test(String(body || "").slice(0, 12000))) {
        log("challenge page detected on " + hostOf(url));
        why(2, "situs menampilkan halaman verifikasi bot di " + hostOf(url) + "; tidak dicoba ditembus", "Halaman verifikasi bot", hostOf(url) + " meminta verifikasi (tidak ditembus)");
        return null;
      }
      return { url: r.url || url, text: String(body || ""), status: status };
    });
  }).catch(function (e) {
    log("Request failed for " + hostOf(url) + ": " + (e && e.message ? e.message : e));
    why(2, "tidak bisa terhubung ke " + hostOf(url) + " (" + (e && e.message ? e.message : e) + ")", "Tidak bisa terhubung", hostOf(url) + " (" + (e && e.message ? e.message : e) + ")");
    return null;
  });
}

/* ---------- TMDB ---------- */
function tmdbApi(path, deadline) {
  var url = "https://api.themoviedb.org/3/" + path, headers = {};
  // v4 read-access tokens are JWTs and go in a header; v3 keys go in the query string.
  if (/^eyJ/.test(TMDB_KEY) || TMDB_KEY.length > 40) headers.Authorization = "Bearer " + TMDB_KEY;
  else url += (path.indexOf("?") >= 0 ? "&" : "?") + "api_key=" + encodeURIComponent(TMDB_KEY);
  return fetchText(url, "https://www.themoviedb.org/", deadline, headers);
}
function tmdbMeta(name, original, alts, counts) {
  // Titles to search with, best first. Latin-script aliases only: the sites are searched with ASCII text.
  var seen = {}, titles = [];
  [name, original].concat(alts || []).forEach(function (t) {
    t = t ? String(t) : "";
    var k = norm(t);
    if (!k || seen[k]) return;
    if (titles.length && /[^\u0000-\u024F\u2018-\u201D]/.test(t)) return;
    seen[k] = true; titles.push(t);
  });
  return titles.length ? { title: titles[0], titles: titles.slice(0, 8), counts: counts || null } : null;
}
// Episodes in every season before `season`; sites often number episodes continuously across seasons.
function seasonOffset(counts, season) {
  if (!counts || season <= 1) return 0;
  var sum = 0;
  for (var n = 1; n < season; n++) {
    if (typeof counts[n] !== "number" || !(counts[n] > 0)) return 0;
    sum += counts[n];
  }
  return sum;
}
function tmdbWebTitle(id, kind, deadline) {
  return fetchText("https://www.themoviedb.org/" + kind + "/" + encodeURIComponent(id) + "?language=en-US", null, deadline).then(function (r) {
    if (!r) return null;
    var m = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(r.text) ||
            /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(r.text);
    var t = m ? decodeHtml(m[1]).replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim() : "";
    return t ? tmdbMeta(t, "", [], null) : null;
  });
}
function tmdbTitle(id, type, deadline) {
  var kind = type === "movie" ? "movie" : "tv";
  var cleanId = String(id == null ? "" : id).replace(/^tmdb:/i, "").trim();
  if (!/^\d+$/.test(cleanId)) { log("Unsupported TMDB id: " + id); return Promise.resolve(null); }
  var viaApi = Promise.resolve(null);
  if (TMDB_KEY) {
    viaApi = tmdbApi(kind + "/" + cleanId + "?language=en-US&append_to_response=alternative_titles", deadline).then(function (r) {
      if (!r) return null;
      try {
        var j = JSON.parse(r.text), alts = [], counts = null;
        var rows = j.alternative_titles && (j.alternative_titles.results || j.alternative_titles.titles);
        if (Array.isArray(rows)) rows.forEach(function (x) { if (x && x.title) alts.push(String(x.title)); });
        if (Array.isArray(j.seasons)) {
          counts = {};
          j.seasons.forEach(function (sn) {
            if (sn && sn.season_number >= 1 && sn.episode_count >= 0) counts[sn.season_number] = Number(sn.episode_count);
          });
        }
        return tmdbMeta(j.name || j.title || j.original_name || j.original_title, j.original_name || j.original_title, alts, counts);
      } catch (e) { return null; }
    });
  } else {
    log("TMDB_API_KEY is not available in the Nuvio runtime; using the TMDB web page instead");
  }
  return viaApi.then(function (meta) { return meta || tmdbWebTitle(cleanId, kind, deadline); });
}

/* ---------- Search ---------- */
// The sites use a plain WordPress search: "Time's" (ASCII apostrophe) does not match "Time’s" (curly),
// so punctuation becomes spaces and one-letter leftovers ("s") are dropped.
function queryVariants(title) {
  var base = String(title || "").replace(/\s+/g, " ").trim();
  var words = base.replace(/['’‘`´]/g, " ").replace(/[:;,.!?()\[\]{}"“”<>|\/\\*+=_~^&-]+/g, " ")
    .split(/\s+/).filter(function (w) { return w && (w.length > 1 || /\d/.test(w)); });
  var out = [words.join(" ")];
  if (words.length > 4) out.push(words.slice(0, 3).join(" "));
  out.push(base);
  return unique(out);
}
function wpSearch(title, deadline) {
  var url = BASE + "/wp-json/wp/v2/search?search=" + encodeURIComponent(title) + "&per_page=30";
  return fetchText(url, BASE + "/", deadline).then(function (r) {
    if (!r) return [];
    try {
      var data = JSON.parse(r.text), out = [];
      if (!Array.isArray(data)) return out;
      for (var i = 0; i < data.length; i++) {
        var item = data[i] || {};
        var u = absUrl(item.url || item.link, r.url);
        var t = stripTags(item.title && (item.title.rendered || item.title) || "");
        if (u && t) out.push({ url: u, title: t });
      }
      return out;
    } catch (e) { return []; }
  });
}
function htmlSearch(title, deadline) {
  var url = BASE + "/?s=" + encodeURIComponent(title);
  return fetchText(url, BASE + "/", deadline).then(function (r) {
    if (!r) return [];
    var out = [], seen = {}, m, re = /<article\b[\s\S]*?<\/article>/gi;
    while ((m = re.exec(r.text))) {
      var a = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(m[0]);
      if (!a) continue;
      var u = absUrl(a[1], r.url);
      var tm = /\btitle=["']([^"']+)["']/i.exec(a[0]) || /<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(m[0]);
      var t = tm ? stripTags(tm[1]) : "";
      if (u && t && !seen[u]) { seen[u] = true; out.push({ url: u, title: t }); }
    }
    if (!out.length) {
      // Other card layouts: any same-site link that carries a title attribute.
      var site = hostOf(BASE), tag = /<a\b([^>]*)>/gi;
      while ((m = tag.exec(r.text))) {
        var h = /\bhref=["']([^"']+)["']/i.exec(m[1]), tt = /\btitle=["']([^"']+)["']/i.exec(m[1]);
        if (!h || !tt) continue;
        var link = absUrl(h[1], r.url);
        if (!link || hostOf(link) !== site || seen[link]) continue;
        seen[link] = true; out.push({ url: link, title: stripTags(tt[1]) });
      }
    }
    return out;
  });
}
function isEpisodeTitle(t) { return /\bepisode\s*\d/i.test(String(t || "")); }
function rankCandidates(items, title, season) {
  var ranked = [];
  for (var i = 0; i < items.length; i++) {
    var score = titleScore(items[i].title, title);
    var marker = seasonMarker(norm(items[i].title));
    // tier 2 = right season, 1 = no season marker (could be a long single-page series), 0 = wrong season.
    // Tier is sorted before score: otherwise an unmarked "Title" page (score 1.0) beats "Title Season 2".
    var tier;
    if (season > 1) tier = marker === season ? 2 : (marker ? 0 : 1);
    else tier = marker > 1 ? 0 : 2;
    if (tier === 0) score -= 0.35;
    else if (season > 1 && tier === 2) score += 0.2;
    if (score >= 0.48) ranked.push({ url: items[i].url, title: items[i].title, score: score, tier: tier });
  }
  ranked.sort(function (a, b) { return b.tier - a.tier || b.score - a.score; });
  // Search often returns many episode posts of one series; one page per series is enough
  // (prefer the series page, whose episode list is complete).
  var out = [], at = {};
  for (var j = 0; j < ranked.length; j++) {
    var key = scoreNorm(ranked[j].title);
    if (at[key] === undefined) { at[key] = out.length; out.push(ranked[j]); }
    else if (isEpisodeTitle(out[at[key]].title) && !isEpisodeTitle(ranked[j].title)) out[at[key]] = ranked[j];
  }
  return out.slice(0, 5);
}
// True when the ranked list already holds the series page itself (not just episode posts or a movie page).
function hasSeriesPage(ranked) {
  for (var i = 0; i < ranked.length; i++) if (!isEpisodeTitle(ranked[i].title) && ranked[i].score >= 0.95) return true;
  return false;
}
function searchTitle(title, season, deadline) {
  if (HOOKS.search) return HOOKS.search(title, season, deadline);
  var queries = queryVariants(title), i = 0;
  function sample(items) { return items.slice(0, 2).map(function (x) { return clip(x.title, 34); }).join(" | "); }
  function next() {
    if (i >= queries.length) return Promise.resolve([]);
    var q = queries[i++];
    return wpSearch(q, deadline).then(function (items) {
      var ranked = rankCandidates(items, title, season);
      if (hasSeriesPage(ranked)) return ranked;
      // The REST search often lacks the series page itself (only episode posts or a movie page come back);
      // the site's own search lists it, so ask that too and rank both together.
      return htmlSearch(q, deadline).then(function (html) {
        var found = rankCandidates(items.concat(html), title, season);
        if (found.length) return found;
        var seen = sample(items.length ? items : html);
        trace("'" + q + "': wp " + items.length + ", cari " + html.length + (seen ? " [" + seen + "]" : ""));
        return next();
      });
    });
  }
  return next();
}
function findSeries(titles, season, deadline) {
  var i = 0;
  function next() {
    if (i >= titles.length) return Promise.resolve([]);
    var t = titles[i++];
    return searchTitle(t, season, deadline).then(function (ranked) { return ranked.length ? ranked : next(); });
  }
  return next();
}

/* ---------- Episode + mirror parsing ---------- */
function episodeNumber(label, url) {
  var s = stripTags(label || "");
  var m = /\b(?:episode|eps?)\s*0*(\d+(?:\.\d+)?)/i.exec(s) ||
          /episode[-_ ]0*(\d+(?:\.\d+)?)/i.exec(url || "") ||
          /(?:^|[-_/])0*(\d+(?:\.\d+)?)(?:[-_./?]|$)/.exec(url || "");
  return m ? Number(m[1]) : null;
}
function parseEpisodes(html, pageUrl) {
  if (HOOKS.parseEpisodes) return HOOKS.parseEpisodes(html, pageUrl);
  var out = [], seen = {}, re = /<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi, m;
  while ((m = re.exec(html))) {
    var u = absUrl(m[2], pageUrl);
    if (!u || seen[u] || !(/episode[-_ ]?\d+/i.test(u) || /eplister|episode/i.test(m[1] + m[3]))) continue;
    var n = episodeNumber(m[3], u);
    if (n !== null) { seen[u] = true; out.push({ url: u, num: n, label: stripTags(m[3]) }); }
  }
  return out;
}
function slugText(u) { return String(u || "").replace(/^https?:\/\/[^/]+/i, "").replace(/[-_/.]+/g, " "); }
// Episode pages also link to other series' episodes (widgets); among equal numbers prefer the right series.
function pickEpisode(eps, e, title) {
  var best = null, bestScore = -1;
  for (var i = 0; i < eps.length; i++) {
    if (eps[i].num !== e) continue;
    var sc = title ? titleScore(eps[i].label + " " + slugText(eps[i].url), title) : 0;
    if (sc > bestScore) { best = eps[i]; bestScore = sc; }
  }
  return best;
}
// Which episode number to look for on a page. TMDB numbers episodes per season, but a series page that is not
// marked "Season N" usually numbers them continuously (S2E3 after a 26-episode S1 is "Episode 29").
function episodeTargets(e, season, offset, tier, eps) {
  if (season <= 1 || tier >= 2 || !offset) return [e];
  var max = 0;
  for (var i = 0; i < eps.length; i++) if (eps[i].num > max) max = eps[i].num;
  return max > offset ? [offset + e] : [e];
}
// Movie pages on this theme can hold only the episode list; the player is on the linked page.
function firstEpisodeLink(html, pageUrl) {
  var m = /class=["'][^"']*eplister[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i.exec(html);
  return m ? absUrl(m[1], pageUrl) : "";
}
function decodeBase64(s) {
  var clean = String(s || "").replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  try {
    if (typeof atob === "function") return atob(clean);
  } catch (e) {}
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var input = clean.replace(/[^A-Za-z0-9+/]/g, "");
  var out = "", bits = 0, acc = 0;
  for (var i = 0; i < input.length; i++) {
    var v = chars.indexOf(input.charAt(i));
    if (v < 0) continue;
    acc = ((acc << 6) | v) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out += String.fromCharCode((acc >> bits) & 255); }
  }
  return out;
}
function parseServerLinks(html, pageUrl) {
  var out = [], seen = {}, pageHost = hostOf(pageUrl), skipped = {}, unknown = [], unknownSeen = {};
  function add(raw, label, explicit) {
    var decoded = String(raw || "").trim();
    if (!decoded) return;
    if (decoded.charAt(0) !== "<" && !/^https?:|^\/\//i.test(decoded)) {
      var maybe = decodeBase64(decoded);
      if (maybe) decoded = maybe;
    }
    var im = /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(decoded);
    var sm = /<(?:source|video)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(decoded);
    var u = absUrl(im ? im[1] : (sm ? sm[1] : decoded), pageUrl);
    var h = hostOf(u);
    if (!u || !h || seen[u]) return;
    if (h === pageHost) {
      // A site's own player page is a legitimate server when it is an explicit dropdown option.
      if (!explicit || u.split("#")[0] === String(pageUrl).split("#")[0]) return;
    } else if (!isKnownHost(h) && !isMedia(u)) {
      skipped[h] = true;
      // An unrecognised dropdown player is kept for a last-resort plain-text scan (never for blocked/obfuscated hosts).
      if (explicit && !UNREADABLE_HOSTS.test(h) && !unknownSeen[u]) {
        unknownSeen[u] = true;
        unknown.push({ url: u, label: stripTags(label) || h });
      }
      return;
    }
    seen[u] = true; out.push({ url: u, label: stripTags(label) || sourceName(h) });
  }
  var sel = /<select\b[^>]*(?:class|name|id)=["'][^"']*(?:mirror|cars)[^"']*["'][^>]*>([\s\S]*?)<\/select>/gi, sm;
  while ((sm = sel.exec(html))) {
    var opt = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi, om;
    while ((om = opt.exec(sm[1]))) {
      var val = /\bvalue=["']([^"']+)["']/i.exec(om[1]);
      if (val) add(val[1], om[2], true);
    }
  }
  if (!out.length) {
    var data = /\bdata-(?:embed|video|iframe)=["']([^"']+)["']/gi, dm;
    while ((dm = data.exec(html))) add(dm[1], "Mirror", false);
  }
  if (!out.length) {
    // Buttons and list items that carry the player URL in data-src / data-url (never <img>, whose data-src is a lazy poster).
    var btn = /<(button|a|li|option)\b[^>]*?\bdata-(?:src|url|embed|video)=["']([^"']+)["'][^>]*>([\s\S]{0,300}?)<\/\1>/gi, bm;
    while ((bm = btn.exec(html))) add(bm[2], bm[3], true);
  }
  // The page's default player is not always in the dropdown, so always read the iframes too.
  var iframe = /<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi, fm, count = 0;
  while ((fm = iframe.exec(html)) && count < 8) { add(fm[1], "Mirror", false); count++; }
  out.skipped = Object.keys(skipped);
  out.unknown = unknown;
  return out;
}

/* ---------- Resolvers ---------- */
// Items: { url, quality ("720p" | "Auto"), height, referer, trusted }. resolveServer adds serverLabel + source.
// Generic scan: media URLs published as plain text in HTML or JSON.
function directMediaUrls(text, pageUrl) {
  var src = String(text || "").replace(/\\u0026/g, "&").replace(/\\u002f/gi, "/").replace(/\\\//g, "/").replace(/&amp;/g, "&");
  var found = [], seen = {}, m;
  function add(raw) {
    var u = absUrl(raw.replace(/[),;]+$/, ""), pageUrl);
    if (!u || !isMedia(u) || !hostOf(u) || seen[u] || found.length >= MAX_RESULTS) return;
    seen[u] = true;
    found.push(u);
  }
  var abs = /https?:[^"'\s<>\\]+/gi;
  while ((m = abs.exec(src))) add(m[0]);
  // Players also write media as "/media/video.mp4" or "//cdn.example/video.m3u8" (source/video tags, JSON config).
  var rel = /["'(=]\s*((?:\/\/|\/|\.{1,2}\/)[^"'\s<>\\()]*\.(?:m3u8|mp4)(?:\?[^"'\s<>\\()]*)?)["')]/gi;
  while ((m = rel.exec(src))) add(m[1]);
  return found;
}
function genericItems(text, pageUrl) {
  return directMediaUrls(text, pageUrl).map(function (u) { return { url: u, referer: pageUrl }; });
}
// A short description of an embed page that gave no video link, so the "⚠" card can say what kind of page it is.
function embedHints(text, pageUrl) {
  var hints = [];
  var frame = /<iframe\b[^>]*\bsrc=["']([^"']+)["']/i.exec(text);
  if (frame) { var fh = hostOf(absUrl(frame[1], pageUrl)); if (fh) hints.push("iframe " + fh); }
  if (/eval\(function\(p,a,c,k,e,d\)/.test(text)) hints.push("skrip tersandi");
  if (/\batob\(/.test(text)) hints.push("base64");
  if (/<video\b|<source\b/i.test(text)) hints.push("tag video");
  var player = /(jwplayer|plyr|video\.js|videojs|hls\.js|clappr|artplayer|dplayer)/i.exec(text);
  if (player) hints.push(player[1].toLowerCase());
  return hints.join(", ") || "tanpa pemutar";
}
// Wrapper pages: an embed page that only holds an iframe to a player on a host this project can read.
function nestedPlayers(text, pageUrl, selfHost) {
  var out = [], seen = {}, re = /<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi, m;
  while ((m = re.exec(text)) && out.length < 2) {
    var u = absUrl(m[1], pageUrl), h = hostOf(u);
    if (!u || !h || h === selfHost || seen[u] || !(isKnownHost(h) || isMedia(u))) continue;
    seen[u] = true; out.push(u);
  }
  return out;
}
function resolveGeneric(server, deadline, depth) {
  return fetchText(server.url, BASE + "/", deadline).then(function (r) {
    if (!r) return [];
    var items = genericItems(r.text, r.url);
    if (items.length) return items;
    var nested = (depth || 0) < 1 ? nestedPlayers(r.text, r.url, hostOf(r.url)) : [];
    if (nested.length) {
      log("Embed page wraps " + nested.length + " readable player(s); following them one level");
      return Promise.all(nested.map(function (u) {
        return resolveServer({ url: u, label: server.label }, deadline, 1).catch(function () { return []; });
      })).then(function (lists) {
        var all = [];
        for (var i = 0; i < lists.length; i++) all = all.concat(lists[i]);
        if (!all.length) warn(hostOf(server.url) + ": pemutar di dalam halaman embed tidak memberi tautan video");
        return all;
      });
    }
    warn(hostOf(server.url) + ": halaman embed tidak memuat tautan video (" + Math.max(1, Math.round(r.text.length / 1024)) + " KB; " + embedHints(r.text, r.url) + ")");
    return items;
  });
}

function okruInfo(html) {
  var re = /data-options=(["'])([\s\S]*?)\1/gi, m, raw = null;
  while ((m = re.exec(html))) { if (/flashvars/.test(m[2])) { raw = m[2]; break; } }
  if (!raw) return null;
  var opts;
  try { opts = JSON.parse(decodeHtml(raw)); } catch (e) { return null; }
  var fv = opts && opts.flashvars;
  if (!fv) return null;
  var md = fv.metadata;
  if (typeof md === "string") { try { md = JSON.parse(md); } catch (e2) { md = null; } }
  var metaUrl = "";
  if (fv.metadataUrl) { try { metaUrl = decodeURIComponent(String(fv.metadataUrl)); } catch (e3) { metaUrl = String(fv.metadataUrl); } }
  return { metadata: md && typeof md === "object" ? md : null, metadataUrl: metaUrl };
}
function okruItems(md, referer) {
  var out = [], seen = {};
  function push(u, height) {
    u = absUrl(u, referer);
    if (!u || seen[u]) return;
    seen[u] = true;
    // OK.ru MP4 URLs carry no file extension, so they are flagged as trusted media.
    out.push({ url: u, quality: height ? height + "p" : "Auto", height: height || 0, referer: referer, trusted: true });
  }
  var videos = Array.isArray(md.videos) ? md.videos : [];
  for (var i = 0; i < videos.length; i++) {
    var v = videos[i] || {};
    if (v.url) push(String(v.url), OKRU_QUALITY[String(v.name || "").toLowerCase()] || 0);
  }
  ["hlsManifestUrl", "ondemandHls", "hlsMasterPlaylistUrl"].forEach(function (key) {
    if (typeof md[key] === "string" && md[key]) push(md[key], 0);
  });
  out.sort(function (a, b) { return b.height - a.height; });
  return out;
}
function resolveOkru(server, deadline) {
  return fetchText(server.url, BASE + "/", deadline).then(function (r) {
    if (!r) return [];
    var info = okruInfo(r.text);
    if (!info) {
      warn("OK.ru: video dihapus atau halaman berubah");
      return genericItems(r.text, r.url);
    }
    function fromMetadata(md) {
      if (!md) return [];
      if (md.error) warn("OK.ru: " + stripTags(String(md.error)));
      var items = okruItems(md, r.url);
      return items.length ? items : genericItems(JSON.stringify(md), r.url);
    }
    if (info.metadata) return fromMetadata(info.metadata);
    if (info.metadataUrl) {
      return fetchText(absUrl(info.metadataUrl, r.url), r.url, deadline).then(function (mr) {
        if (!mr) return [];
        try { return fromMetadata(JSON.parse(mr.text)); } catch (e) { warn("OK.ru: metadata tidak terbaca"); return []; }
      });
    }
    warn("OK.ru: tidak ada metadata video");
    return [];
  });
}

function dailymotionId(u) {
  var m = /dailymotion\.com\/(?:embed\/)?video\/([a-z0-9]+)/i.exec(u) || /dai\.ly\/([a-z0-9]+)/i.exec(u) || /[?&]video=([a-z0-9]+)/i.exec(u);
  return m ? m[1] : "";
}
function resolveDailymotion(server, deadline) {
  var id = dailymotionId(server.url);
  if (!id) return resolveGeneric(server, deadline);
  var api = "https://www.dailymotion.com/player/metadata/video/" + encodeURIComponent(id);
  function parse(r) {
    var out = [];
    if (!r) return out;
    try {
      var j = JSON.parse(r.text);
      if (j.error) warn("Dailymotion: " + stripTags(String(j.error.message || j.error.title || j.error)));
      var q = j.qualities || {};
      Object.keys(q).forEach(function (key) {
        (Array.isArray(q[key]) ? q[key] : []).forEach(function (entry) {
          var u = absUrl(entry && entry.url, api);
          if (!u) return;
          var height = /^\d+$/.test(key) ? Number(key) : 0;
          out.push({ url: u, quality: height ? height + "p" : "Auto", height: height, referer: "https://www.dailymotion.com/", trusted: true });
        });
      });
      out.sort(function (a, b) { return b.height - a.height; });
    } catch (e) { warn("Dailymotion: metadata tidak terbaca"); }
    return out;
  }
  return fetchText(api, server.url, deadline).then(parse).then(function (items) {
    if (items.length) return items;
    // Some videos (private "k..." ids) answer only to the request shape of the dailymotion.com web player.
    var watch = "https://www.dailymotion.com/video/" + id;
    var q = api + "?app=com.dailymotion.neon&embedder=" + encodeURIComponent(watch) + "&integration=inline&GK_PV5_NEON=1";
    return fetchText(q, watch, deadline).then(parse);
  }).then(function (items) { return items.length ? items : resolveGeneric(server, deadline); });
}

function resolveRumble(server, deadline) {
  var m = /rumble\.com\/embed\/([a-z0-9]+)/i.exec(server.url);
  if (!m) return resolveGeneric(server, deadline);
  var apiUrl = "https://rumble.com/embedJS/u3/?request=video&ver=2&v=" + encodeURIComponent(m[1]);
  return fetchText(apiUrl, server.url, deadline).then(function (r) {
    if (!r) return [];
    try {
      var data = JSON.parse(r.text);
      var formats = data && data.ua && data.ua.mp4;
      var out = [], seen = {};
      if (formats && typeof formats === "object") {
        Object.keys(formats).forEach(function (key) {
          var item = formats[key] || {};
          var u = String(item.url || "");
          if (!/^https?:\/\//i.test(u) || seen[u]) return;
          seen[u] = true;
          var meta = item.meta || {};
          var height = Number(meta.h || meta.height || key || 0);
          var quality = height > 0 ? height + "p" : (/^\d+$/.test(key) ? key + "p" : "Auto");
          out.push({ url: u, quality: quality, height: height, referer: server.url, trusted: true, size: Number(meta.size) || 0 });
        });
      }
      out.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
      if (out.length) {
        log("Rumble provides " + out.length + " public MP4 variants");
        return out.slice(0, MAX_RESULTS);
      }
    } catch (e) {
      warn("Rumble: data kualitas tidak terbaca");
    }
    return genericItems(r.text, r.url).map(function (it) { it.referer = server.url; return it; });
  });
}
// DTube: the embed id is base58 for a 128-bit value, which is the UUID of the HLS folder on the DTube CDN.
// Decoded with plain byte arithmetic (the Nuvio runtime may lack BigInt).
function b58ToUuid(id) {
  id = String(id || "");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return id;
  if (!id) return "";
  var bytes = [0], i, j;
  for (i = 0; i < id.length; i++) {
    var carry = B58.indexOf(id.charAt(i));
    if (carry < 0) return "";
    for (j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 255; carry = Math.floor(carry / 256); }
    while (carry > 0) { bytes.push(carry & 255); carry = Math.floor(carry / 256); }
  }
  if (bytes.length > 16) return "";
  var hex = "";
  for (j = 15; j >= 0; j--) { var b = bytes[j] || 0; hex += (b < 16 ? "0" : "") + b.toString(16); }
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20, 32);
}
function dtubeId(u) {
  var q = /[?&]v=([^&#]+)/.exec(String(u || ""));
  if (q) return q[1];
  var parts = String(u || "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].split("/").filter(function (x) { return x; });
  return parts.length ? parts[parts.length - 1] : "";
}
function resolveDTube(server, deadline) {
  var uuid = b58ToUuid(dtubeId(server.url));
  if (!uuid) return resolveGeneric(server, deadline);
  var m3u8 = DTUBE_CDN + "/videos/" + uuid + "/master.m3u8";
  return fetchText(m3u8, server.url, deadline).then(function (r) {
    if (!r) { warn("DTube: video tidak ada di CDN"); return []; }
    return [{ url: m3u8, quality: "Auto", referer: server.url, trusted: true }];
  });
}

// "Packed" player pages (VidHide / StreamRuby families) publish their media link inside the standard
// eval(function(p,a,c,k,e,d)...) packer. Expanding it is a word-for-word substitution with the page's own dictionary.
function unpackPacker(text) {
  var m = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?return p\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(String(text || ""));
  if (!m) return "";
  var p = m[1], a = Number(m[2]), c = Number(m[3]), k = m[4].split("|");
  if (!(a > 1) || c > 20000) return "";
  function enc(n) { return (n < a ? "" : enc(Math.floor(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36)); }
  function put(word) { return function () { return word; }; }
  while (c--) if (k[c]) p = p.replace(new RegExp("\\b" + enc(c) + "\\b", "g"), put(k[c]));
  return p;
}
// A packed link must answer before it is offered, like the other resolvers that check their candidates.
function probeOk(url, referer, deadline) {
  if (Date.now() > deadline) return Promise.resolve(false);
  return fetch(url, { method: "GET", headers: { "User-Agent": UA, "Referer": referer }, redirect: "follow" }).then(function (r) {
    var status = Number(r && r.status) || (r && r.ok === false ? 500 : 200);
    return status >= 200 && status < 400;
  }).catch(function () { return false; });
}
function resolvePacked(server, deadline) {
  return fetchText(server.url, BASE + "/", deadline).then(function (r) {
    if (!r) return [];
    var unpacked = unpackPacker(r.text);
    var body = unpacked ? r.text + "\n" + unpacked : r.text;
    var om = /^(https?:\/\/[^/]+)/i.exec(r.url);
    var referer = (om ? om[1] : "") + "/";
    var links = null, lm = /var\s+links\s*=\s*(\{[^}]+\})/.exec(unpacked);
    if (lm) { try { links = JSON.parse(lm[1]); } catch (e) { links = null; } }
    function fromScan() {
      var scan = directMediaUrls(body, r.url).map(function (u) { return { url: u, quality: "Auto", referer: referer, trusted: true }; });
      if (!scan.length) warn(hostOf(server.url) + ": halaman pemutar tidak memuat tautan video (" + embedHints(r.text, r.url) + ")");
      return scan;
    }
    if (!links) return fromScan();
    var keys = ["hls2", "hls4", "hls3"].concat(Object.keys(links).filter(function (key) { return ["hls2", "hls4", "hls3"].indexOf(key) < 0; })).slice(0, 5);
    var urls = [];
    keys.forEach(function (key) {
      var u = absUrl(links[key], r.url);
      if (u && urls.indexOf(u) < 0) urls.push(u);
    });
    return Promise.all(urls.map(function (u) { return probeOk(u, referer, deadline); })).then(function (oks) {
      var good = [];
      for (var i = 0; i < urls.length; i++) if (oks[i]) good.push({ url: urls[i], quality: "Auto", referer: referer, trusted: true });
      return good.length ? good : fromScan();
    });
  });
}
function resolveServer(server, deadline, depth) {
  var h = hostOf(server.url), items;
  if (isMedia(server.url)) {
    items = Promise.resolve([{ url: server.url, referer: BASE + "/" }]);
  } else if (!isKnownHost(h) && h !== hostOf(BASE)) {
    items = Promise.resolve([]);
  } else if (/(?:^|\.)(?:ok\.ru|odnoklassniki\.ru)$/.test(h)) {
    items = resolveOkru(server, deadline);
  } else if (/(?:^|\.)(?:dailymotion\.com|dmcdn\.net|dai\.ly)$/.test(h)) {
    items = resolveDailymotion(server, deadline);
  } else if (h === "rumble.com" && /\/embed\//i.test(server.url)) {
    items = resolveRumble(server, deadline);
  } else if (/(?:^|\.)(?:d\.tube|dtube\.video)$/.test(h)) {
    items = resolveDTube(server, deadline);
  } else if (PACKED_HOSTS.test(h)) {
    items = resolvePacked(server, deadline);
  } else {
    items = resolveGeneric(server, deadline, depth);
  }
  return items.then(function (list) { return tagItems(list, server); });
}
function tagItems(list, server) {
  var source = sourceName(hostOf(server.url));
  for (var i = 0; i < list.length; i++) {
    // items that came from a player nested inside an embed page keep their own source ("Dailymotion", not the wrapper site)
    if (!list[i].source) list[i].source = source;
    if (!list[i].serverLabel) list[i].serverLabel = server.label;
  }
  return list;
}

/* ---------- Stream assembly ---------- */
function resolutionOf(s) {
  var m = /(?:^|[^0-9])(2160|1440|1080|720|480|360|240|144)p(?:[^0-9]|$)/i.exec(String(s || ""));
  return m ? m[1] : "";
}
function buildStreams(resolved, pageUrl) {
  var rows = [], seen = {};
  for (var a = 0; a < resolved.length; a++) {
    for (var b = 0; b < resolved[a].length; b++) {
      var item = resolved[a][b];
      if (!item || !item.url) continue;
      // Drop only the fragment: signed URLs may share a path but differ by query token.
      var key = String(item.url).split("#")[0];
      if (seen[key]) continue;
      seen[key] = true;
      // Expose direct media only, not watch/embed pages (trusted = extensionless media API URLs).
      if (!item.trusted && !isMedia(item.url)) continue;
      var source = item.source || sourceName(hostOf(item.url));
      // The site's own option text ("Hardsub Indonesia Ok.ru AX") carries the subtitle language; keep it.
      var serverLabel = stripTags(item.serverLabel || "");
      if (/^(server|mirror|auto)$/i.test(serverLabel)) serverLabel = "";
      var res = resolutionOf(item.quality) || resolutionOf(item.url) || resolutionOf(serverLabel);
      var quality = res ? res + "p" : (item.quality || serverLabel || source);
      var parts = [];
      if (serverLabel) parts.push(serverLabel);
      if (!serverLabel || compact(serverLabel).indexOf(compact(source)) < 0) parts.push(source);
      if (res && compact(serverLabel).indexOf(res + "p") < 0) parts.push(res + "p");
      rows.push({
        order: rows.length,
        indo: /\bindo(?:nesia)?\b/i.test(serverLabel),
        stream: {
          name: source,
          title: parts.join(" • "),
          url: item.url,
          quality: quality,
          headers: { "Referer": item.referer || pageUrl, "User-Agent": UA },
          sizeBytes: Number(item.size) || 0
        }
      });
    }
  }
  // Indonesian-subtitle options first, otherwise keep the site's order; then cap the list.
  rows.sort(function (x, y) { return (y.indo ? 1 : 0) - (x.indo ? 1 : 0) || x.order - y.order; });
  return rows.slice(0, MAX_RESULTS).map(function (row) { return row.stream; });
}

/* ---------- File size ---------- */
function formatSize(bytes) {
  var b = Number(bytes);
  if (!(b > 0)) return "";
  if (b >= 1073741824) return (b / 1073741824).toFixed(2) + " GB";
  if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
  return Math.max(1, Math.round(b / 1024)) + " KB";
}
// The server's own answer to HEAD, so no part of the video is downloaded. Nothing is guessed: no answer, no size.
function headSize(url, headers, deadline) {
  if (Date.now() > deadline) return Promise.resolve(0);
  return fetch(url, { method: "HEAD", headers: headers, redirect: "follow" }).then(function (r) {
    var status = Number(r && r.status) || (r && r.ok === false ? 500 : 200);
    if (status < 200 || status >= 400) return 0;
    var len = r.headers && typeof r.headers.get === "function" ? Number(r.headers.get("content-length")) : 0;
    return len > 0 ? len : 0;
  }).catch(function () { return 0; });
}
// Progressive files get their size in `size` (Nuvio's card prints it after the quality, "480p • 165.2 MB") and in the
// title. It is NOT added to `quality`: that showed "480p • 165.2 MB • 165.2 MB". HLS has no single file, so it is left alone.
function addSizes(streams, deadline) {
  var until = Math.min(deadline, Date.now() + SIZE_BUDGET_MS);
  return Promise.all(streams.map(function (st) {
    if (st.sizeBytes) return st.sizeBytes;
    if (/\.m3u8(?:$|[?#])/i.test(st.url)) return 0;
    return headSize(st.url, st.headers, until);
  })).then(function (sizes) {
    for (var i = 0; i < streams.length; i++) {
      var text = formatSize(sizes[i]);
      delete streams[i].sizeBytes;
      if (!text) continue;
      streams[i].size = text;
      streams[i].title = streams[i].title + " • " + text;
    }
    return streams;
  });
}
function epRange(eps) {
  var lo = Infinity, hi = -Infinity;
  for (var i = 0; i < eps.length; i++) { if (eps[i].num < lo) lo = eps[i].num; if (eps[i].num > hi) hi = eps[i].num; }
  return lo + "–" + hi;
}
function getStreams(tmdbId, mediaType, season, episode) {
  var type = String(mediaType || "").toLowerCase();
  type = (type === "movie" || type === "film") ? "movie" : "tv";
  var s = Math.max(1, Number(season) || 1);
  var e = Math.max(1, Number(episode) || 1);
  var deadline = Date.now() + REQUEST_BUDGET_MS;
  resetDiag();
  log("start type=" + type + " id=" + tmdbId + (type === "tv" ? " S" + s + "E" + e : ""));
  return tmdbTitle(tmdbId, type, deadline).then(function (meta) {
    if (!meta || !meta.title) {
      if (diag.stage < 2) why(1, "judul TMDB tidak bisa dibaca (periksa TMDB_API_KEY di Nuvio)", "Judul TMDB tidak terbaca", "periksa TMDB_API_KEY di Nuvio");
      return diagnosticCards();
    }
    log("TMDB title: " + meta.titles.join(" / "));
    var offset = type === "tv" ? seasonOffset(meta.counts, s) : 0;
    return findSeries(meta.titles, s, deadline).then(function (candidates) {
      if (!candidates.length) {
        if (diag.stage < 2) why(3, "tidak ada judul yang cocok dengan '" + meta.title + "' di pencarian " + hostOf(BASE), "Judul tidak ada di situs",
          diag.trace.join("; ") || "tidak ada hasil untuk '" + meta.title + "'");
        return diagnosticCards();
      }
      log("Candidates: " + candidates.map(function (c) { return c.title; }).join(" | "));
      var info = [];
      var pageTasks = candidates.map(function (candidate, idx) {
        return fetchText(candidate.url, BASE + "/", deadline).then(function (r) {
          if (!r) return null;
          if (type === "movie") return { page: r };
          var eps = parseEpisodes(r.text, r.url);
          var targets = episodeTargets(e, s, offset, candidate.tier, eps);
          log("\"" + candidate.title + "\": " + eps.length + " episodes listed, looking for " + targets.join("/"));
          for (var j = 0; j < targets.length; j++) {
            var hit = pickEpisode(eps, targets[j], candidate.title);
            if (hit) return sameUrl(hit.url, r.url) ? { page: r } : { pageUrl: hit.url };
          }
          // The search may have returned the episode post itself rather than the series page.
          var own = /\bepisode\s*0*(\d+(?:\.\d+)?)/i.exec(candidate.title);
          if (own && targets.indexOf(Number(own[1])) >= 0) return { page: r };
          info[idx] = { title: candidate.title, count: eps.length, range: eps.length ? epRange(eps) : "", targets: targets.join("/") };
          return null;
        });
      });
      return Promise.all(pageTasks).then(function (results) {
        var chosen = null;
        for (var k = 0; k < results.length; k++) if (results[k]) { chosen = results[k]; break; }
        if (!chosen) {
          log("No matching page or episode was found");
          // Report every candidate in rank order (the series page first), not whichever finished downloading first.
          var rows = [];
          for (var q = 0; q < info.length; q++) if (info[q]) rows.push(info[q]);
          if (rows.length) {
            var top = rows[0];
            var others = rows.slice(1).map(function (x) { return "'" + clip(x.title, 28) + "' " + (x.count ? x.count + " episode (" + x.range + ")" : "daftar tidak terbaca"); });
            why(4, top.count
              ? "'" + top.title + "' ditemukan, tetapi episode " + top.targets + " tidak ada (terdaftar " + top.count + " episode: " + top.range + ")"
              : "'" + top.title + "' ditemukan, tetapi daftar episodenya tidak terbaca",
              top.count ? "Episode " + top.targets + " tidak ada" : "Daftar episode tidak terbaca",
              (top.count ? "'" + clip(top.title, 40) + "' hanya terdaftar " + top.count + " episode (" + top.range + ")" : "'" + clip(top.title, 40) + "'") +
                (others.length ? "; " + others.join("; ") : ""));
          }
          return diagnosticCards();
        }
        var pagePromise = chosen.page ? Promise.resolve(chosen.page) : fetchText(chosen.pageUrl, BASE + "/", deadline);
        return pagePromise.then(function (page) {
          if (!page) return null;
          var servers = parseServerLinks(page.text, page.url);
          if (servers.length || servers.unknown.length || type !== "movie") return { page: page, servers: servers };
          var next = firstEpisodeLink(page.text, page.url);
          if (!next || sameUrl(next, page.url)) return { page: page, servers: servers };
          return fetchText(next, BASE + "/", deadline).then(function (watch) {
            return watch ? { page: watch, servers: parseServerLinks(watch.text, watch.url) } : { page: page, servers: servers };
          });
        }).then(function (found) {
          if (!found) return diagnosticCards();
          var servers = found.servers, unknown = servers.unknown || [];
          log("Mirrors found: " + servers.length + (unknown.length ? " (+" + unknown.length + " unrecognised)" : ""));
          if (!servers.length && !unknown.length) {
            why(5, "halaman episode tidak memuat server yang didukung" + (servers.skipped.length ? " (dilewati: " + servers.skipped.join(", ") + ")" : ""),
              "Server tidak didukung", servers.skipped.length ? "dilewati: " + servers.skipped.join(", ") : "halaman tidak memuat server");
            return diagnosticCards();
          }
          return Promise.all(servers.map(function (server) {
            return Promise.resolve().then(function () { return resolveServer(server, deadline); }).catch(function (err) {
              log("Resolver error for " + hostOf(server.url) + ": " + (err && err.message ? err.message : err));
              return [];
            });
          })).then(function (resolved) {
            var streams = buildStreams(resolved, found.page.url);
            if (streams.length || !unknown.length) return streams;
            // Nothing from the known hosts: try the unrecognised dropdown players once (plain-text media links only).
            return Promise.all(unknown.map(function (server) {
              return resolveGeneric(server, deadline).then(function (list) { return tagItems(list, server); });
            })).then(function (extra) { return buildStreams(extra, found.page.url); });
          }).then(function (streams) {
            log("Direct streams found: " + streams.length);
            if (streams.length) return addSizes(streams, deadline);
            var labels = servers.concat(unknown).slice(0, 4).map(function (x) { return x.label; });
            why(6, "server ditemukan (" + labels.join(", ") + ") tetapi tidak ada tautan video yang terbaca", "Video tidak terbaca",
              labels.join(", ") + (diag.notes.length ? " — " + diag.notes.join("; ") : ""));
            return diagnosticCards();
          });
        });
      });
    });
  }).catch(function (err) {
    log("getStreams error: " + (err && err.message ? err.message : err));
    if (!diag.text) why(0, "kesalahan tak terduga: " + (err && err.message ? err.message : err), "Kesalahan tak terduga", String(err && err.message ? err.message : err));
    return diagnosticCards();
  });
}
module.exports = { getStreams: getStreams };
/* ==== SHARED ENGINE END ==== */
