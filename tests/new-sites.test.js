/*
 * DTube and "packed" player resolvers (shared engine), plus the three sites added in 1.10.0:
 * DonghuaWorld (same theme), AnimeChina and DongSub (own page layouts, handled by SITE_HOOKS).
 * The network is mocked with data shaped like the pages the site scripts read; nothing here proves a live site works.
 */
const assert = require("node:assert/strict");
const test = require("node:test");
const { load, at, V3, mirrorPage, okPage, dmMeta, epItem, epList } = require("./helpers");

const tmdbTv = (id, body) => at("https://api.themoviedb.org/3/tv/" + id + "?language=en-US&append_to_response=alternative_titles&api_key=" + V3, body);
const wp = (base, term, items) => at(base + "/wp-json/wp/v2/search?search=" + encodeURIComponent(term), items);
// Exact URL match (the series and episode pages of AnimeChina differ only by the query string).
const eq = (url, body, status) => (u) => u === url && { body: typeof body === "string" ? body : JSON.stringify(body), status: status };

// ---- reference implementations used as oracles ----
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58Encode(uuid) {
  let n = BigInt("0x" + uuid.replace(/-/g, ""));
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  return out;
}
// A minimal Dean Edwards style packer: dictionary words replaced by base-62 codes, wrapped in the eval(function(p,a,c,k,e,d) loader.
function pack(source) {
  const words = [];
  const code = (n) => (n < 62 ? "" : code(Math.floor(n / 62))) + ((n % 62) > 35 ? String.fromCharCode((n % 62) + 29) : (n % 62).toString(36));
  const body = source.replace(/\b\w+\b/g, (w) => { let i = words.indexOf(w); if (i < 0) { i = words.length; words.push(w); } return code(i); });
  return "eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('" +
    body.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'," + 62 + "," + words.length + ",'" + words.join("|") + "'.split('|'),0,{}))";
}

/* ===================== shared engine: DTube ===================== */
const DS = "https://donghuastream.org";
function dsRoutes(options, extra) {
  return [
    tmdbTv(1, { name: "Test Show", original_name: "Test Show" }),
    wp(DS, "Test Show", [{ title: "Test Show", url: DS + "/anime/test-show/" }]),
    at(DS + "/anime/test-show/", epList([epItem(DS, "Test Show", 1, "test-show-episode-1")])),
    at(DS + "/test-show-episode-1/", mirrorPage(options))
  ].concat(extra || []);
}

test("dtube: the base58 embed id becomes the CDN folder UUID (checked against BigInt arithmetic)", async () => {
  const ids = ["0f8fad5b-d9cb-469f-a165-70867728950e", "00000000-0000-4000-8000-000000000001", "ffffffff-ffff-ffff-ffff-ffffffffffff", "7c9e6679-7425-40de-944b-e07fc1f90ae7"];
  for (const uuid of ids) {
    const id = b58Encode(uuid);
    const master = "https://nas1.d.tube/videos/" + uuid + "/master.m3u8";
    const routes = dsRoutes([["Dtube Sub", "https://play.d.tube/video/" + id]], [eq(master, "#EXTM3U\n")]);
    const { provider } = load("donghuastream.js", routes, V3);
    const streams = await provider.getStreams("1", "tv", 1, 1);
    assert.equal(streams.length, 1, "uuid " + uuid);
    assert.equal(streams[0].url, master);
    assert.equal(streams[0].name, "DTube");
    assert.equal(streams[0].quality, "Auto");
  }
});

test("dtube: ?v= embeds work, and a video missing from the CDN gives nothing", async () => {
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const master = "https://nas1.d.tube/videos/" + uuid + "/master.m3u8";
  let { provider } = load("donghuastream.js", dsRoutes([["Dtube", "https://d.tube/embed?v=" + b58Encode(uuid)]], [eq(master, "#EXTM3U")]), V3);
  assert.deepEqual((await provider.getStreams("1", "tv", 1, 1)).map((s) => s.url), [master]);
  ({ provider } = load("donghuastream.js", dsRoutes([["Dtube", "https://play.d.tube/video/" + b58Encode(uuid)]], [eq(master, "", 404)]), V3));
  assert.deepEqual(await provider.getStreams("1", "tv", 1, 1), []);
  // a character outside the base58 alphabet is not decoded into a made-up UUID
  ({ provider } = load("donghuastream.js", dsRoutes([["Dtube", "https://play.d.tube/video/0OIl"]], []), V3));
  assert.deepEqual(await provider.getStreams("1", "tv", 1, 1), []);
});

/* ===================== shared engine: packed player pages ===================== */
test("packed players (VidHide family): links are unpacked, checked, and tried in hls2 > hls4 > hls3 order", async () => {
  const page = "<html><script>" + pack('var links={"hls2":"/stream/x/master.m3u8","hls3":"https://cdn.example/h3.m3u8","hls4":"https://cdn.example/dead.m3u8"};') + "</script></html>";
  const routes = dsRoutes([["Server VidHide", "https://morencius.com/e/abc"]], [
    eq("https://morencius.com/e/abc", page),
    eq("https://morencius.com/stream/x/master.m3u8", "#EXTM3U"),
    eq("https://cdn.example/h3.m3u8", "#EXTM3U"),
    eq("https://cdn.example/dead.m3u8", "", 404)
  ]);
  const { provider, calls } = load("donghuastream.js", routes, V3);
  const streams = await provider.getStreams("1", "tv", 1, 1);
  assert.deepEqual(streams.map((s) => s.url), ["https://morencius.com/stream/x/master.m3u8", "https://cdn.example/h3.m3u8"]);
  assert.equal(streams[0].name, "VidHide");
  assert.equal(streams[0].headers.Referer, "https://morencius.com/");
  const player = calls.find((c) => c.url === "https://morencius.com/e/abc");
  assert.equal(player.opts.headers.Referer, DS + "/", "the player page is requested with the site as referrer");
});

test("packed players (StreamRuby family): media links in the unpacked script are read", async () => {
  const page = "<html><script>" + pack('jwplayer("p").setup({sources:[{file:"https://cdn.example/ruby/master.m3u8?t=tok"}]});') + "</script></html>";
  const routes = dsRoutes([["Ruby", "https://streamruby.com/e/q1"]], [eq("https://streamruby.com/e/q1", page)]);
  const { provider } = load("donghuastream.js", routes, V3);
  const streams = await provider.getStreams("1", "tv", 1, 1);
  assert.deepEqual(streams.map((s) => s.url), ["https://cdn.example/ruby/master.m3u8?t=tok"]);
  assert.equal(streams[0].name, "StreamRuby");
  assert.equal(streams[0].headers.Referer, "https://streamruby.com/");
});

test("packed players: an unreadable page is described, and Mega / Dood / Filemoon are still never contacted", async () => {
  const routes = dsRoutes([["Ruby", "https://streamruby.com/e/none"], ["Mega", "https://mega.nz/embed/x"], ["Dood", "https://dood.wf/e/x"], ["Filemoon", "https://filemoon.sx/e/x"]],
    [eq("https://streamruby.com/e/none", "<html><body>gone</body></html>")]);
  const { provider, calls } = load("donghuastream.js", routes, V3, { diagnostics: true });
  const card = (await provider.getStreams("1", "tv", 1, 1))[0];
  assert.equal(card.name, "⚠ Video tidak terbaca");
  assert.match(card.quality, /streamruby\.com: halaman pemutar tidak memuat tautan video/);
  assert.ok(!calls.some((c) => /mega\.nz|dood\.wf|filemoon/.test(c.url)));
});

/* ===================== DonghuaWorld (same theme) ===================== */
test("donghuaworld: default Dailymotion player and dropdown OK.ru are both read", async () => {
  const W = "https://donghuaworld.com";
  const page = mirrorPage([["Hardsub Indonesia Ok.ru", "https://ok.ru/videoembed/55"]]).replace("</body>",
    '<div class="player-embed"><iframe src="https://geo.dailymotion.com/player/xhojl.html?video=x9world"></iframe></div></body>');
  const routes = [
    tmdbTv(5, { name: "World Show", original_name: "World Show" }),
    wp(W, "World Show", [{ title: "World Show", url: W + "/anime/world-show/" }]),
    at(W + "/anime/world-show/", epList([epItem(W, "World Show", 4, "world-show-episode-4")])),
    at(W + "/world-show-episode-4/", page),
    at("https://ok.ru/videoembed/55", okPage("w")),
    at("https://www.dailymotion.com/player/metadata/video/x9world", dmMeta("xw"))
  ];
  const { provider } = load("donghuaworld.js", routes, V3);
  const streams = await provider.getStreams("5", "tv", 1, 4);
  const names = streams.map((s) => s.name);
  assert.ok(names.includes("OK.ru") && names.includes("Dailymotion"), names.join(","));
  assert.equal(streams[0].title.startsWith("Hardsub Indonesia Ok.ru"), true, "Indonesian option first");
});

/* ===================== AnimeChina ===================== */
const AC = "https://animechina.my.id";
const acCard = (slug, title, ep) => '<a href="' + AC + "/watch/" + slug + "/" + (ep ? "?episode=" + ep : "") + '"><div class="kualiti">HD</div><h2>' + title + "</h2><div class='epsx'>Episode " + (ep || 1) + "</div></a>";
function acRoutes(extra) {
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const seriesPage = '<h1>Test Show</h1><div class="eps">' +
    [1, 2, 3].map((n) => '<a href="' + AC + "/watch/test-show/?episode=" + n + '">Episode ' + n + "</a>").join("") +
    // a widget on the same page that lists ANOTHER series' episode 3
    '<a href="' + AC + '/watch/zzz-another-series/?episode=3">Zzz Another Series Episode 3</a></div>';
  const episodePage = '<h1>Test Show Episode 3</h1><select id="cars">' +
    '<option value="">Pilih server</option>' +
    '<option value="https://ok.ru/videoembed/55">OK.ru HD</option>' +
    '<option value="https://play.d.tube/video/' + b58Encode(uuid) + '">Dtube</option>' +
    '<option value="https://streamruby.com/e/q1">Ruby</option></select>' +
    '<iframe id="playernya" src="https://ok.ru/videoembed/55"></iframe>' + seriesPage;
  return [
    tmdbTv(8, { name: "Test Show", original_name: "Test Show" }),
    eq(AC + "/?s=Test%20Show", acCard("test-show", "Test Show", 12) + acCard("zzz-another-series", "Zzz Another Series", 3) + '<a href="' + AC + '/watch/feed/">feed</a>'),
    eq(AC + "/watch/test-show/", seriesPage),
    eq(AC + "/watch/test-show/?episode=3", episodePage),
    at("https://ok.ru/videoembed/55", okPage("ac")),
    eq("https://nas1.d.tube/videos/" + uuid + "/master.m3u8", "#EXTM3U"),
    eq("https://streamruby.com/e/q1", "<html><script>" + pack('x({file:"https://cdn.example/ac/ruby.m3u8"})') + "</script></html>")
  ].concat(extra || []);
}

test("animechina: search cards, ?episode=N list, #cars dropdown, DTube and StreamRuby all resolve", async () => {
  const { provider, calls } = load("animechina.js", acRoutes(), V3);
  const streams = await provider.getStreams("8", "tv", 1, 3);
  const urls = streams.map((s) => s.url);
  assert.ok(urls.some((u) => /okcdn\.ru/.test(u)), "OK.ru MP4: " + urls.join(" "));
  assert.ok(urls.includes("https://nas1.d.tube/videos/0f8fad5b-d9cb-469f-a165-70867728950e/master.m3u8"));
  assert.ok(urls.includes("https://cdn.example/ac/ruby.m3u8"));
  // the page is the series' own episode 3, never another series' widget link, and the feed link is not a series
  assert.ok(calls.some((c) => c.url === AC + "/watch/test-show/?episode=3"));
  assert.ok(!calls.some((c) => /zzz-another-series|\/feed/.test(c.url)));
  assert.ok(streams.every((s) => s.headers.Referer && s.headers["User-Agent"]));
});

test("animechina: an episode the site does not list is reported with its range, not guessed", async () => {
  const { provider } = load("animechina.js", acRoutes(), V3, { diagnostics: true });
  const card = (await provider.getStreams("8", "tv", 1, 9))[0];
  assert.equal(card.name, "⚠ Episode 9 tidak ada");
  assert.match(card.quality, /hanya terdaftar 3 episode \(1–3\)/);
});

test("animechina: a title the site does not have shows what its search returned", async () => {
  const routes = [tmdbTv(9, { name: "Nonexistent Show", original_name: "Nonexistent Show" }), eq(AC + "/?s=Nonexistent%20Show", acCard("zzz-another-series", "Zzz Another Series", 3))];
  const { provider } = load("animechina.js", routes, V3, { diagnostics: true });
  const card = (await provider.getStreams("9", "tv", 1, 1))[0];
  assert.equal(card.name, "⚠ Judul tidak ada di situs");
  assert.match(card.quality, /cari 1 \[Zzz Another Series\]/);
});

/* ===================== DongSub ===================== */
const DSUB = "https://dongsub.org";
function dsubRoutes() {
  const poster = '<a href="' + DSUB + '/anime/test-show"><img src="' + DSUB + '/wp-content/uploads/p.jpg"></a>';
  const titled = '<a href="' + DSUB + '/anime/test-show">Test Show</a><a href="' + DSUB + '/anime/test-show">Ongoing Ep 12 2025 8.1</a>';
  const other = '<a href="' + DSUB + '/anime/zzz-another-series">Zzz Another Series</a>';
  const ep = (n) => '<a href="' + DSUB + "/2025/test-show-episode-" + n + '-subtitle-indonesia.html">Test Show Episode ' + n + "</a>";
  const episodePage = '<h1>Test Show Episode 3</h1><div class="server"><button data-src="https://ok.ru/videoembed/77">Server OK</button>' +
    '<button data-url="https://rumble.com/embed/v5ds/">Server Rumble</button><img data-src="https://ok.ru/videoembed/666"></div>';
  return [
    tmdbTv(11, { name: "Test Show", original_name: "Test Show" }),
    eq(DSUB + "/?s=Test%20Show", "<main>" + poster + titled + other + "</main>"),
    eq(DSUB + "/anime/test-show", "<main>" + ep(12) + ep(11) + "</main>"), // the series page lists only the newest episodes
    eq(DSUB + "/category/test-show", "<main>" + [12, 11, 4, 3, 2, 1].map(ep).join("") + "</main>"),
    eq(DSUB + "/2025/test-show-episode-3-subtitle-indonesia.html", episodePage),
    at("https://ok.ru/videoembed/77", okPage("ds")),
    at("https://rumble.com/embedJS/u3/?request=video&ver=2&v=v5ds", { ua: { mp4: { "720": { url: "https://sp.rmbl.ws/s8/2/ds/720.mp4", meta: { h: 720 } } } } })
  ];
}

test("dongsub: older episodes come from the category page, and data-src / data-url buttons are the servers", async () => {
  const { provider, calls } = load("dongsub.js", dsubRoutes(), V3);
  const streams = await provider.getStreams("11", "tv", 1, 3);
  const urls = streams.map((s) => s.url);
  assert.ok(urls.some((u) => /okcdn\.ru/.test(u)), urls.join(" "));
  assert.ok(urls.includes("https://sp.rmbl.ws/s8/2/ds/720.mp4"));
  assert.ok(calls.some((c) => c.url === DSUB + "/category/test-show"));
  // an <img data-src> is a lazy poster, not a player
  assert.ok(!calls.some((c) => /videoembed\/666/.test(c.url)));
  assert.ok(!calls.some((c) => /zzz-another-series/.test(c.url)));
});

test("dongsub: the poster link and the 'Ongoing Ep 12' status line do not become the title", async () => {
  const { provider: p2 } = load("dongsub.js", dsubRoutes(), V3, { diagnostics: true });
  const card = (await p2.getStreams("11", "tv", 1, 40))[0];
  assert.equal(card.name, "⚠ Episode 40 tidak ada");
  assert.match(card.quality, /^'Test Show' hanya terdaftar 6 episode \(1–12\)/);
});

/* ===================== the engine stays shared ===================== */
test("only animechina.js and dongsub.js define SITE_HOOKS", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = path.join(__dirname, "..", "providers");
  const withHooks = fs.readdirSync(dir).filter((f) => /var SITE_HOOKS\s*=/.test(fs.readFileSync(path.join(dir, f), "utf8"))).sort();
  assert.deepEqual(withHooks, ["animechina.js", "dongsub.js"]);
});
