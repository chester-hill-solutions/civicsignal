# ParlVu source mechanics

ParlVu is the House of Commons web player. It runs on the Harmony web application at https://parlvu.parl.gc.ca.

This document records what public ParlVu pages show about the source mechanics. I used no login and no authorization. I downloaded no media segment and no media file. I fetched playlist text only. All times are UTC. All fetches ran on 2026-12-07.

A citation such as [E3] points to the Evidence table. The table gives the URL, the UTC time, the HTTP status, the content type, the byte count and an exact snippet.

I made 11 fetch commands (12 HTTP requests, because E1 followed one redirect). This is the 12-fetch limit. I stopped after E11.

## Summary

| Item | Finding | Evidence |
| --- | --- | --- |
| (a) Live stream | HLS (`Playlist.m3u8`). A direct audio-only stream exists. | [E2] [E3] |
| (b) On-demand | HLS VOD on `parlvuvod01.azureedge.net`. The player URL pattern is the same. | [E8] [E10] |
| (c) Embed | No public embed surface found. Link only. | [E2] |
| (d) Languages | `en`, `fr`, `fl` (floor). The URL path selects the interface language. | [E2] [E9] |
| (e) Committees | A taxonomy tree on the home page and `categoryId` in the list API. | [E1] [E6] |
| (f) Identity | Content entity id, date and title. | [E2] [E7] [E8] |
| (g) Metadata | Title, start and end time, duration, location, status and timed text. | [E2] [E7] [E8] |

## (a) Live stream URL and protocol

Confirmed:

- The live player URL is `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229` [E2].
- The page declares 9 live streams in the `availableStreams` array. Each entry has `"IsLive":true` [E2].
- The protocol is HLS. Each live stream URL ends in `Playlist.m3u8?DVR&ContentEntity=46229` [E2].
- The video host is `parlvuvideo02.azureedge.net`. The audio host is `parlvuaudio02.azureedge.net` [E2].
- The streams are 3 languages by 3 formats: video HD (`VH`), video SD (`VL`) and audio (`AL`) [E2].
- A direct audio-only stream exists. Example: `https://parlvuaudio02.azureedge.net/HOC230-Dante-7/WB_Chamber/AL/EN/Playlist.m3u8?DVR&ContentEntity=46229` with `"AudioOnly":true` and `"Tag":"English Audio"` [E2].
- The audio master playlist returned 200 with `application/vnd.apple.mpegurl`. The body is 93 bytes: `#EXTM3U`, `#EXT-X-VERSION:3`, `#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"`, `chunklist.m3u8` [E3].
- I did not fetch the chunklist or a segment.
- The page sets `settings.maxRewindDuration = 43200` (12 hours) [E2]. The live URL has the `DVR` query parameter [E2].
- I saw no MP4, no DASH manifest (`mpd`) and no other live protocol on the page [E2].

Unconfirmed:

- CORS for a browser fetch. I used curl, so I did not test it.
- Access to the chunklist and the segments without a Referer. I did not fetch them.

## (b) On-demand and archive playback

Confirmed:

- The same player URL pattern serves an adjourned event: `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261204/-1/46203` [E8].
- The page has `var meetingStatus = -1;` and the title `HoC Sitting No. 179` [E8].
- On the archive page, all 9 stream entries have `"IsLive":false` and `"Duration":12411` [E8].
- Archive HLS streams come from `parlvuvod01.azureedge.net` with a Wowza path [E8]:

```
https://parlvuvod01.azureedge.net/{channel}/_definst_/mp4:azrhoc02/archives/{quality}/{yyyy}/{yyyy-mm-dd}/{eventId}_{title}_{HH-MM-SS}_{track}.mp4/playlist.m3u8?{query}
```

  - `channel`: `pvvodhoc` for the audio-only tracks, and `pvvodhoc-en`, `pvvodhoc-fr` or `pvvodhoc-fl` for the video tracks.
  - `quality`: `PVHD` or `PV750`.
  - `track`: `VH`, `VL`, `EN`, `FR` or `FL`.
  - `query`: `audioindex=0|1|2`, and `wowzalanguage=eng|fra` on some video URLs.
- Example video URL: `https://parlvuvod01.azureedge.net/pvvodhoc-en/_definst_/mp4:azrhoc02/archives/PVHD/2026/2026-12-04/46203_HoC%20Sitting%20No.%20179_10-00-34_VH.mp4/playlist.m3u8?audioindex=1&wowzalanguage=eng` [E8].
- Example audio-only URL: `https://parlvuvod01.azureedge.net/pvvodhoc/_definst_/mp4:azrhoc02/archives/PV750/2026/2026-12-04/46203_HoC%20Sitting%20No.%20179_10-00-34_FL.mp4/playlist.m3u8?audioindex=0` [E8].
- The VOD master playlist is HLS. The body is 106 bytes: `#EXT-X-STREAM-INF:BANDWIDTH=64001,CODECS="mp4a.40.2"` then `chunklist.m3u8?audioindex=0` [E10].
- I did not fetch the chunklist or a segment.
- The archive page gives `mediaStartTime : '2026-12-04T10:00:34'` and `mediaEndTime : '2026-12-04T13:27:25'` [E8]. The duration of 12411 s is 3 h 26 min 51 s [E8].
- Archive discovery: the Recordings view [E4] calls `GET /Harmony/{lang}/api/Data/GetListViewData?categoryId=-1&fromDate=YYYYMMDD&endDate=YYYYMMDD&searchTime=&searchForward=true&order=0` [E6].
- The JSON has `Weeks[].ContentEntityDatas[]` with `Id`, `Title`, `ScheduledStart`, `ActualStart`, `ActualEnd`, `EntityStatusDesc` and `Location` [E7].
- The date segment in the player URL matched the event date in both examples: `20261207` [E2] and `20261204` [E8].

Caution:

- `HasArchiveStream` was `false` for event 46203 [E7], but the archive page for event 46203 had 9 VOD streams [E8]. Do not use this field alone to decide whether an archive exists.

Unconfirmed:

- Whether the date segment must match the event date. Both observed URLs matched.
- Whether the VOD URLs are stable over time. The query had no signature on 2026-12-07.
- How long ParlVu keeps archives.

## (c) Embed policy mechanics

Confirmed:

- I found no iframe embed URL and no embed code on the public pages. The only iframe on the live page is the handout viewer: `<iframe id="handoutFileBox" title="handout">` [E2].
- The page sets `settings.shareEnabled = 'True'.bool()` and `settings.publicDomain = "https://parlvu.parl.gc.ca/Harmony"` [E2].
- The page sets `settings.embeddedPlayer = ''.bool()` and `settings.checkEmbeddedTimeCode = 'False'.bool()` [E2].

Result: the public pages support links to the player page. I found no public embed surface. Doc 02 covers the terms.

Unconfirmed:

- Whether an embed mode exists at all.
- Whether the terms allow an iframe embed.

## (d) Languages

Confirmed:

- The URL path selects the interface language: `/Harmony/en/...` [E2] and `/Harmony/fr/...` [E9].
- The English page has `var language = "en"` [E1]. The French page has `var language = 'fr';` [E9].
- The French page returned 200 and the heading `Cdc No. de s&#233;ance: 180` [E9].
- The stream languages are `en`, `fr` and `fl` (floor). The page lists them in `settings.ceLanguages`, starting with `settings.ceLanguages =  [{"Language":"fl"` [E2]. The list gives the display names Floor/Parquet, English/Anglais and French/Français [E2].
- The stream tags are `English Video`, `French Video`, `Floor Video`, `English Video SD`, `English Audio`, `French Audio` and `Floor Audio` [E2].
- The archive tracks have these names: `_FL.mp4`, `_EN.mp4` and `_FR.mp4` on `pvvodhoc`, and `_VH.mp4` or `_VL.mp4` on `pvvodhoc-en`, `pvvodhoc-fr` and `pvvodhoc-fl` [E8].
- The archive URLs select a track with `audioindex` and `wowzalanguage`: `audioindex=1&wowzalanguage=eng`, `audioindex=0&wowzalanguage=fra`, `audioindex=2` [E8].

Note: the tags name the Floor, English and French tracks. The page `language` variable controls the interface text. The stream `Lang` field controls the audio. They are separate fields [E2] [E9].

## (e) Committee channel discovery

Confirmed:

- The home page has a taxonomy tree. Top entries include `Chamber` (523), `Committees` (524), `Joint Committees` (525), `Legislative Committees` (526) and `Special Committees` (527) [E1].
- Each committee has a category id. Examples: `CIIT - International Trade` (538), `FINA - Finance` (551) and `LANG - Official Languages` (545) [E1].
- The list API filters by `categoryId` [E6]. The `GetCategoryList` endpoint gives the same tree [E6].
- Committee events appear as `"Title": "CIIT Meeting No. 58"` with `"Location": "Wellington Building - 425"` [E7].
- Chamber events appear as `"Title": "HoC Sitting No. 179"` with `"Location": "West Block - Chamber"` [E7].
- The home page lists today's events: `HoC Sitting No. 180`, `ETHI Meeting No. 64` and `RNNR Meeting No. 58` [E1].

## (f) What identifies a sitting or meeting

Confirmed:

- Content entity id: `46229` for the live sitting [E2] and `46203` for the archive sitting [E8]. The id is in the URL path and in the query `ContentEntity=46229` [E2].
- Date: `20261207` in the URL path [E2].
- Title: `HoC Sitting No. 180` [E2].
- Content id: `var contentId = 583754;` and `var defaultContentId = 583754;` [E2].
- Stream ids: `"Id":583754` for the English video stream [E2].
- Venue id: `venueId: '174'` [E2].
- Start time: `mediaStartTime : '2026-12-07T11:00:56'` [E2].
- Foreign key from the list API: `"ForeignKey": "13721525"` [E7].
- Meeting status: `1` for live and `-1` for adjourned [E2] [E8].

The `-1` path segment stayed constant in all observed URLs [E2] [E8]. It matches the default `categoryId=-1` in the list API [E7]. The meaning of `-1` is an inference; I did not confirm it.

## (g) Metadata

Confirmed:

- The event page gives: title, start time, end time, duration for each stream (0 for live, 12411 for archive), tags, language, HD flag, closed-caption flag, pre-roll, aspect ratio, venue, agenda tree, speakers and handouts [E2] [E8].
- The list API gives: `Title`, `Description`, `Location`, `ScheduledStart`, `ScheduledEnd`, `ActualStart`, `ActualEnd`, `EntityStatusDesc`, `PublishStatus`, `CommitteeId`, `VenueId`, `ForeignKey`, `ThumbnailUri`, `IconUri` and `Handouts` [E7].
- The archive page includes timed text with `Begin` and `End` times. Example: `{"Begin":"2026-12-04T10:15:52.704","End":"2026-12-04T10:15:56.306","Content":"the ability to buy equity stakes"}` [E8].
- The page sets `settings.timeOffset = -18000` [E2]. The literal offset is -18000 s (UTC-5). The code adds the client offset. The live sitting started at `11:00:56` Eastern, which is `16:00:56` UTC. The fetch ran at `16:44:25` UTC [E2]. This agrees.

## Evidence

E1 is one fetch command with one redirect. The byte count is the body of the final response.

| ID | URL | Time (UTC) | Status | Content type | Bytes | Exact snippet |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | `https://parlvu.parl.gc.ca/` (redirects to `https://parlvu.parl.gc.ca/Harmony/`) | 2026-12-07 16:43:43Z | 200 after 1 redirect | text/html; charset=utf-8 | 502690 | `<!-- Harmony Version:5.6.2024.36632 -->` <br> `var language = "en"` <br> `href="/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229" title="HoC Sitting No. 180"` <br> `switchCategory('/View/UpcomingEvents/', 523)" class="taxonomy" title="Chamber" >Chamber</a>` |
| E2 | `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229` | 2026-12-07 16:44:25Z | 200 | text/html; charset=utf-8 | 510862 | `var contentEntityId = 46229;` <br> `mediaStartTime : '2026-12-07T11:00:56'` <br> `venueId: '174'` <br> `"Tag":"English Audio"` <br> `"Url":"https://parlvuaudio02.azureedge.net/HOC230-Dante-7/WB_Chamber/AL/EN/Playlist.m3u8?DVR&ContentEntity=46229"` <br> `settings.maxRewindDuration = 43200` <br> `settings.timeOffset = -18000` <br> `settings.shareEnabled = 'True'.bool()` <br> `settings.ceLanguages =  [{"Language":"fl"` |
| E3 | `https://parlvuaudio02.azureedge.net/HOC230-Dante-7/WB_Chamber/AL/EN/Playlist.m3u8?DVR&ContentEntity=46229` | 2026-12-07 16:45:29Z | 200 | application/vnd.apple.mpegurl | 93 | `#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"` <br> `chunklist.m3u8` |
| E4 | `https://parlvu.parl.gc.ca/Harmony/en/View/EventListView/` | 2026-12-07 16:46:39Z | 200 | text/html; charset=utf-8 | 464328 | `<a id="yearViewLink" href="javascript:switchView('/View/EventListView/')" aria-label="Recordings">` |
| E5 | `https://parlvu.parl.gc.ca/Harmony/en/View/Calendar/` | 2026-12-07 16:47:19Z | 200 | text/html; charset=utf-8 | 474117 | `var strInitCurDate = '20261207';` |
| E6 | `https://parlvu.parl.gc.ca/Harmony/javascript/D329E0B3108DCE6F48D1BA7413CFD7FD__b9783e.js` | 2026-12-07 16:48:15Z | 200 | text/javascript; charset=utf-8 | 6965 | `url:rootPath+language+"/api/Data/GetListViewData?categoryId="+selectedCategory+"&fromDate="+fromDate+"&endDate="+endDate+"&searchTime="+d+"&searchForward="+c+"&order="+order` |
| E7 | `https://parlvu.parl.gc.ca/Harmony/en/api/Data/GetListViewData?categoryId=-1&fromDate=20261201&endDate=20261206&searchTime=&searchForward=true&order=0` | 2026-12-07 16:49:05Z | 200 | application/json; charset=utf-8 | 44812 | `"Title": "HoC Sitting No. 179"` <br> `"HasArchiveStream": false` <br> `"EntityStatusDesc": "Adjourned"` <br> `"Location": "West Block - Chamber"` <br> `"ForeignKey": "13721525"` |
| E8 | `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261204/-1/46203` | 2026-12-07 16:49:35Z | 200 | text/html; charset=utf-8 | 1953063 | `var meetingStatus = -1;` <br> `"IsLive":false` <br> `"Duration":12411` <br> `mediaStartTime : '2026-12-04T10:00:34'` <br> `mediaEndTime : '2026-12-04T13:27:25'` <br> `"Url":"https://parlvuvod01.azureedge.net/pvvodhoc/_definst_/mp4:azrhoc02/archives/PV750/2026/2026-12-04/46203_HoC%20Sitting%20No.%20179_10-00-34_FL.mp4/playlist.m3u8?audioindex=0"` <br> `{"Begin":"2026-12-04T10:15:52.704","End":"2026-12-04T10:15:56.306","Content":"the ability to buy equity stakes"}` |
| E9 | `https://parlvu.parl.gc.ca/Harmony/fr/PowerBrowser/PowerBrowserV2/20261207/-1/46229` | 2026-12-07 16:50:29Z | 200 | text/html; charset=utf-8 | 529151 | `var language = 'fr';` <br> `Cdc No. de s&#233;ance: 180` |
| E10 | `https://parlvuvod01.azureedge.net/pvvodhoc/_definst_/mp4:azrhoc02/archives/PV750/2026/2026-12-04/46203_HoC%20Sitting%20No.%20179_10-00-34_EN.mp4/playlist.m3u8?audioindex=0` | 2026-12-07 16:50:30Z | 200 | application/vnd.apple.mpegurl | 106 | `#EXT-X-STREAM-INF:BANDWIDTH=64001,CODECS="mp4a.40.2"` <br> `chunklist.m3u8?audioindex=0` |
| E11 | `https://parlvu.parl.gc.ca/robots.txt` | 2026-12-07 16:53:42Z | 200 | text/plain | 40 | `User-agent: *` <br> `Disallow: /` |

## Confirmed

- Live playback uses HLS. The page offers 9 streams, including a direct audio-only stream [E2] [E3].
- The languages are English, French and Floor. The URL path selects the interface language [E2] [E9].
- Archive playback uses HLS VOD. The player URL pattern is the same as for live events [E8] [E10].
- The list API gives archive discovery by date and category [E6] [E7].
- I found no public embed surface [E2].
- The player page and the list API give metadata without a login [E2] [E7] [E8].
- `robots.txt` disallows all paths for all user agents [E11].

## Unconfirmed and open questions

- Whether the date segment in the player URL must match the event date.
- Whether the VOD URLs are stable over time.
- How long ParlVu keeps archives.
- Whether an embed mode exists, and whether the terms allow it.
- CORS behavior for a browser fetch.
- Access to the chunklist and the segments without a Referer.
- The reliability of `HasArchiveStream`.
- Rate limits.
- Whether the `Disallow: /` policy applies to a negotiated product integration. This needs a rights and access decision.

## Implications for CivicSignal

- The audio-only HLS stream is a low-bandwidth source for transcription. The Floor track (`fl`) carries the original speech. The English and French tracks carry interpretation. Use the Floor track to align with Hansard.
- The player page contains the stream URLs and the metadata in JavaScript. A Worker can parse `availableStreams` and `mediaStartTime` without a login.
- The content entity id is a join key. It appears in the player URL, in the stream query and in the list API.
- Do not build the Wowza VOD URL by hand. Read `availableStreams` from the event page. The path contains a quality name and a title string.
- CivicSignal can link to the player page. It cannot embed the player from the public surface that I found. An embedded player needs a different agreement.
- `robots.txt` has `Disallow: /` for all user agents [E11]. The published policy does not allow crawling. A production ingest needs a rights and access decision first. This document records mechanics only, for internal workspace use.
- The URLs use internal names (`HOC230-Dante-7`, `HOC-HD-RAZOR01`, `pvvodhoc-en`). Treat them as unstable. Add validation and alerts.