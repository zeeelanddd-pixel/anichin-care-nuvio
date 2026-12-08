# Anichin Providers

JavaScript streaming providers for [Nuvio](https://github.com/tapframe/NuvioStreaming), focused on donghua. This repository contains providers only, not a metadata catalog or a Stremio addon.

## Install

Add this URL in the Nuvio Plugins menu:

`https://raw.githubusercontent.com/zeeelanddd-pixel/anichin-care-nuvio/main/manifest.json`

`manifest.json` uses the Nuvio format: top-level metadata plus a `scrapers` array, one entry per provider.

## Providers

| Provider | On by default | Status |
| --- | --- | --- |
| **Anichin** | yes | Reported working on Renegade Immortal and Beyond Time's Gaze (v1.4.0). |
| **Animexin** | yes | Reported working on Renegade Immortal, all episodes. v1.5.0 fixes titles with apostrophes ("Beyond Time's Gaze") and continuous episode numbering across seasons. |
| **DonghuaStream** | yes | Reported working (OK.ru streams for Beyond Time's Gaze episode 48). The freshest of the older sites. Older episodes may be missing from the site itself; the "⚠" card lists what the site has. |
| **LuciferDonghua** | yes | Reported working for recent episodes (a 1.26 GB server on Beyond Time's Gaze episode 48). Older episodes use servers ("WITH ADS #1", "ADS FREE", "V1", "V2") whose embed pages exposed no link; 1.9.0 follows wrapper pages and reads relative links, and the card now describes what such a page contains. |
| **DonghuaWorld** | yes | New in 1.10.0. Same WordPress theme as the four sites above. Not yet run against the live site. |
| **AnimeChina** | yes | New in 1.10.0. Own layout (`/watch/<slug>/?episode=N`); search and episode list are `SITE_HOOKS` in its header. Not yet run against the live site. |
| **DongSub** | yes | New in 1.10.0. Own layout (`/anime/<slug>`, `/category/<slug>`, episodes at `/<year>/<slug>.html`). Not yet run against the live site. |
| **Dailymotion** | yes | Searches Dailymotion's public API for full episodes and plays public videos. Matching is strict (episode number, show title, at least 8 minutes, no trailers). Many donghua uploads there have been removed ("dihapus karena melanggar Syarat Penggunaan"), which the card reports. |
| **Bilibili** | yes | Finds fan uploads, not official episodes, and often only short clips. It also answers some requests with HTTP 412 (Bilibili's anti-bot block), which this project does not try to get past; the card says so. Disable it if it only adds noise. |
| **Odysee** | no | By design it returns only claims with a verifiable reusable license (CC0, Public Domain, CC BY, CC BY-SA; NonCommercial and NoDerivatives are rejected). Donghua are almost never published that way. |

**Anichin, Animexin, DonghuaStream, LuciferDonghua, DonghuaWorld, AnimeChina and DongSub** share one engine (the block between the `SHARED ENGINE` markers, kept identical by `node tools/sync-engine.js`); they carry the version of that engine. The first five run on the same WordPress theme; AnimeChina and DongSub have their own page layout and replace the theme-specific search and episode parsing through `SITE_HOOKS` in their file header. They look up the site's public pages, read the mirror dropdown and the page's default player, and resolve OK.ru, Rumble, Dailymotion, DTube, packed VidHide/StreamRuby-family players and direct `.m3u8`/`.mp4` embeds, plus a site's own player page. Options labelled "Indonesia" are listed first, and the site's own option text (for example "Hardsub English Ok.ru AX") is kept in the stream title so the subtitle language is visible. Packed players (VidHide, Morencius, Yurn, Streamwish and the StreamRuby family) publish their link inside the standard `eval(function(p,a,c,k,e,d)` packer; it is expanded with the page's own word list and each link is checked before it is offered. Mega, Dood, Filemoon, Mixdrop, Streamtape and similar hosts are skipped because they need tokens or scripts that this project does not work around; Odysee embeds are tried but their pages expose no media URL, so they usually yield nothing.

None of the providers use login cookies or bypass regional restrictions, paywalls, DRM, challenges, or access controls. If a site blocks a request, the provider returns no streams.

Each provider exports `getStreams(tmdbId, mediaType, season, episode)` and returns an array of stream objects with `name`, `title`, `url`, `quality`, and playback `headers`.

## File size

Progressive files (MP4) show their size after the quality on Nuvio's card: `720p • 245.3 MB`. Nuvio prints the stream's `size` field there itself, so the size is deliberately **not** repeated inside `quality` (an earlier version did, and the phone showed `480p • 165.2 MB • 165.2 MB`). The size comes from what a server already reports: the CDN's answer to a `HEAD` request (so nothing is downloaded), Rumble's own `meta.size`, or Bilibili's `playurl` size. If nobody reports one, no size is shown; nothing is estimated. HLS streams (`Auto`) have no single file and therefore no size. The size is also appended to the stream's `title`.

## The "⚠" card

When a donghua provider (or Bilibili) finds nothing, it shows one entry named `⚠ <cause>`. Nuvio's card shows only two lines, so the **bold line is the cause** and the **line below is the detail**:

| Bold line | Detail line | Meaning |
| --- | --- | --- |
| `⚠ Diblokir situs (HTTP 403)` | `donghuastream.org menolak permintaan Nuvio` | The site refused Nuvio's request. Nothing is done to get around that. |
| `⚠ Halaman verifikasi bot` | `donghuastream.org meminta verifikasi (tidak ditembus)` | The site answered with a bot check. |
| `⚠ Tidak bisa terhubung` | `donghuastream.org (fetch failed)` | No connection to the site. |
| `⚠ Judul tidak ada di situs` | `'Beyond Time Gaze': wp 0, cari 0 [Other Show \| Another]` | No title matched. `wp` and `cari` are how many results the site's two searches returned; the titles in brackets are what it returned instead, so a naming mismatch shows up here. |
| `⚠ Episode 130 tidak ada` | `'Fake Show' hanya terdaftar 53 episode (69–121)` | The site has the series but not that episode (or numbers it differently). |
| `⚠ Server tidak didukung` | `dilewati: mega.nz, dood.wf` | Every player on the page is one this project does not read. |
| `⚠ Video tidak terbaca` | `Ok ru English — OK.ru: video dihapus atau halaman berubah` | The players exist but gave no video link. |
| `⚠ Judul TMDB tidak terbaca` | `periksa TMDB_API_KEY di Nuvio` | The title could not be read from TMDB. |
| `⚠ CDN menolak pemutaran (HTTP 403)` | `'Fake Show Episode 3'` | Bilibili's CDN refused the video. |

The card is not a video; tapping it does nothing useful. It exists so a failure can be reported with a screenshot. To hide it, set `var SHOW_DIAGNOSTICS = false;` near the top of a provider file.

## Not supported, and why

- **YouTube.** Stream URLs are produced by YouTube's private client API and are gated by signatures and anti-bot tokens that change often. Getting them means defeating those protections, which this project does not do (and YouTube's terms forbid). Use the YouTube app.
- **iQIYI (iq.com).** Streams are DRM-protected, requested with signed parameters, and limited by region.
- **LK21.** A general movie and TV site rather than a donghua site; it is not part of this project.
- **AnimeKhor (animekhor.org).** It answers automated requests with bot detection (it even blocked the lookup used to check its structure). A site that blocks Nuvio would only produce a "⚠" card, and this project does not try to get past bot detection.
- **AnimeCube (animecube.live).** A JavaScript app whose video sources come from an API that encrypts its responses for its own player; the page HTML is an empty shell. Reading it would mean decrypting that payload.

This project only reads what a site publishes openly in its pages.

## How a lookup works

1. The TMDB id becomes a title, its aliases (for example the pinyin name) and the episode count of each season.
2. The site is searched with punctuation removed, because a WordPress search treats `Time's` and `Time’s` as different words.
3. One series page is chosen per series. A page marked "Season N" wins for season N.
4. The episode is located. TMDB numbers episodes per season while sites usually number them continuously, so on a page without a season marker S2E3 after a 26-episode S1 becomes episode 29. If that episode does not exist yet, nothing is returned rather than a wrong episode.
5. The mirrors are resolved to direct media URLs. An embed page that only wraps a player on a readable host (Dailymotion, Rumble, OK.ru) is followed one level, and media links written as relative paths (`/media/x.mp4`, `//cdn/x.m3u8`) are read too.

## TMDB key

The providers read the `TMDB_API_KEY` global that the Nuvio runtime provides. Both a v3 API key and a v4 read-access token (the long `eyJ…` string) are accepted. Without a key, the donghua providers fall back to reading the title from the public TMDB web page; Bilibili and Odysee return no streams.

## No streams?

0. **Read the "⚠" card** (see above): it usually names the cause.
1. **The site does not have it.** Open the site and look for the title and episode. Mirrors and catalogues differ per site, and older episodes are sometimes missing from a site.
2. **The mirrors are all unsupported or dead.** Mega, Dood and Filemoon are skipped, and OK.ru, Rumble or Dailymotion videos get deleted.
3. **Numbering differs.** The site uses its own episode numbers (specials, recaps, merged episodes).
4. **Find out where it stops.** On a computer with Node 20 or newer, run
   `TMDB_API_KEY=<your key> node tools/diagnose.js animexin 281233 tv 1 5`
   (provider, TMDB id, type, season, episode). It prints each step against the real sites.

## Development

```
npm run check      # node --check on every provider and tool
npm test           # manifest/provider contract + mocked-network behaviour tests
npm run sync       # copy the shared engine from anichin-care.js into every other theme-based provider
npm run diagnose -- animexin 281233 tv 1 5   # run a provider against the real network
```

The engine between the `SHARED ENGINE` markers must stay identical in every theme-based provider. Edit it in `providers/anichin-care.js`, run `npm run sync`, and bump the versions in `manifest.json` (the theme-based providers share a version number); the contract test fails if the copies drift apart.

The tests never touch the real network (`VERBOSE=1 npm test` shows the providers' own log lines). GitHub Actions runs the same commands on every push and pull request. Playback still depends on public content availability, regional availability, the sites' markup and the Nuvio runtime, so a site redesign is not caught by CI.

Providers run in Nuvio's minimal JavaScript runtime: they must stay free of `setTimeout`/`setInterval`, `require()` and modern syntax (arrow functions, `let`/`const`); the contract test enforces the first two.
