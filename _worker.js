// Redeploy trigger: 2027-01-01 — ensure Cloudflare picks up the latest Worker routes.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Read-only guest-mode YouTube Music probe. This is intentionally separate
    // from /charts so the release pipeline is not changed until the source works.
    if (url.pathname === "/_site/music/innertube-probe") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const cache = { "Cache-Control": "public, max-age=900", "Access-Control-Allow-Origin": "*" };
      try {
        const shell = await fetch("https://music.youtube.com/", {
          headers: {
            Accept: "text/html",
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
          },
          cf: { cacheTtl: 900, cacheEverything: true }
        });
        if (!shell.ok) return Response.json({ ok: false, stage: "music_shell", httpStatus: shell.status }, { status: 200, headers: cache });
        const html = await shell.text();
        const clientVersion = html.match(/INNERTUBE_CLIENT_VERSION.{0,32}?([0-9]+\.[0-9]{8}\.[0-9]+\.[0-9]+)/)?.[1] || html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || "1.20261213.16.00";
        if (!clientVersion) return Response.json({ ok: false, stage: "client_version", shellHttpStatus: shell.status, message: "The guest Music shell did not expose INNERTUBE_CLIENT_VERSION." }, { headers: cache });
        const browse = await fetch("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false", {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Origin: "https://music.youtube.com",
            Referer: "https://music.youtube.com/",
            "X-Origin": "https://music.youtube.com",
            "X-YouTube-Client-Name": "67",
            "X-YouTube-Client-Version": clientVersion,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
          },
          body: JSON.stringify({
            context: { client: { clientName: "WEB_REMIX", clientVersion, hl: "en", gl: "PH" }, user: { lockedSafetyMode: false }, request: { useSsl: true } },
            browseId: "FEmusic_home"
          }),
          cf: { cacheTtl: 900, cacheEverything: true }
        });
        const payload = await browse.json().catch(() => null);
        if (!browse.ok || !payload || typeof payload !== "object") {
          return Response.json({ ok: false, stage: "browse", shellHttpStatus: shell.status, browseHttpStatus: browse.status, clientVersion, responseKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 20) : [] }, { headers: cache });
        }
        const sections = payload.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
        const shelves = sections.map(section => {
          const carousel = section.musicCarouselShelfRenderer;
          const plain = section.musicShelfRenderer;
          if (!carousel && !plain) return null;
          const header = carousel?.header?.musicCarouselShelfBasicHeaderRenderer;
          const titleRuns = value => (value?.runs || []).map(run => run.text || "").join("").trim();
          const title = titleRuns(header?.title || plain?.title) || "Untitled shelf";
          const items = carousel?.contents || plain?.contents || [];
          const types = {};
          for (const row of items) {
            const type = row.musicTwoRowItemRenderer ? "twoRow" : row.musicResponsiveListItemRenderer ? "responsive" : Object.keys(row).find(key => key.endsWith("Renderer")) || "other";
            types[type] = (types[type] || 0) + 1;
          }
          return { title, itemCount: items.length, itemTypes: types };
        }).filter(Boolean);
        const chips = payload.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.header?.chipCloudRenderer?.chips || [];
        const chipLabels = chips.map(chip => (chip.chipCloudChipRenderer?.text?.runs || []).map(run => run.text || "").join("").trim()).filter(Boolean);
        return Response.json({
          ok: true, stage: "complete", shellHttpStatus: shell.status, browseHttpStatus: browse.status,
          clientVersion, browseId: "FEmusic_home", shelfCount: shelves.length, shelves, chips: chipLabels
        }, { headers: cache });
      } catch (error) {
        return Response.json({ ok: false, stage: "exception", message: String(error?.message || error) }, { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
      }
    }

    // Read-only release discovery probe using the same Explore browse IDs as AstroTune.
    if (url.pathname === "/_site/music/innertube-release-probe") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const headers = { "Cache-Control": "public, max-age=900", "Access-Control-Allow-Origin": "*" };
      try {
        const shell = await fetch("https://music.youtube.com/", {
          headers: {
            Accept: "text/html",
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
          },
          cf: { cacheTtl: 900, cacheEverything: true }
        });
        if (!shell.ok) return Response.json({ ok: false, stage: "music_shell", httpStatus: shell.status }, { headers });
        const html = await shell.text();
        const clientVersion = html.match(/INNERTUBE_CLIENT_VERSION.{0,32}?([0-9]+\.[0-9]{8}\.[0-9]+\.[0-9]+)/)?.[1] || html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || "1.20261213.16.00";
        if (!clientVersion) return Response.json({ ok: false, stage: "client_version", shellHttpStatus: shell.status }, { headers });
        const browse = async browseId => {
          const response = await fetch("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false", {
            method: "POST",
            headers: {
              Accept: "application/json", "Content-Type": "application/json",
              Origin: "https://music.youtube.com", Referer: "https://music.youtube.com/",
              "X-Origin": "https://music.youtube.com", "X-YouTube-Client-Name": "67",
              "X-YouTube-Client-Version": clientVersion,
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            },
            body: JSON.stringify({
              context: { client: { clientName: "WEB_REMIX", clientVersion, hl: "en", gl: "PH" }, user: { lockedSafetyMode: false }, request: { useSsl: true } },
              browseId
            }),
            cf: { cacheTtl: 900, cacheEverything: true }
          });
          const data = await response.json().catch(() => null);
          return { status: response.status, data };
        };
        const [explore, albums] = await Promise.all([
          browse("FEmusic_explore"),
          browse("FEmusic_new_releases_albums")
        ]);
        const sectionsOf = data => data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
        const runsText = value => (value?.runs || []).map(run => run.text || "").join("").trim();
        const exploreSections = sectionsOf(explore.data).map(section => {
          const shelf = section.musicCarouselShelfRenderer;
          const grid = section.gridRenderer;
          if (!shelf && !grid) return null;
          const title = runsText(shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.title || grid?.header?.gridHeaderRenderer?.title) || "Untitled";
          const items = shelf?.contents || grid?.items || [];
          const more = shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint;
          return { title, itemCount: items.length, moreBrowseId: more?.browseId || "", moreHasParams: !!more?.params };
        }).filter(Boolean);
        const albumSections = sectionsOf(albums.data).map(section => {
          const grid = section.gridRenderer;
          const shelf = section.musicCarouselShelfRenderer;
          if (!grid && !shelf) return null;
          const rows = grid?.items || shelf?.contents || [];
          const items = rows.map(row => {
            const item = row.musicTwoRowItemRenderer || {};
            const nav = item.navigationEndpoint?.browseEndpoint || item.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint || {};
            return {
              title: runsText(item.title) || "",
              subtitle: runsText(item.subtitle) || runsText(item.subtitle?.runs?.[0]) || "",
              browseId: nav.browseId || "",
              thumbnail: item.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url || ""
            };
          }).filter(item => item.title);
          return { itemCount: rows.length, parsedCount: items.length, items: items.slice(0, 20) };
        }).filter(Boolean);
        return Response.json({
          ok: explore.status === 200 && albums.status === 200,
          stage: "complete", shellHttpStatus: shell.status, clientVersion,
          explore: { httpStatus: explore.status, sectionCount: exploreSections.length, sections: exploreSections },
          newReleaseAlbums: { browseId: "FEmusic_new_releases_albums", httpStatus: albums.status, sectionCount: albumSections.length, sections: albumSections }
        }, { headers });
      } catch (error) {
        return Response.json({ ok: false, stage: "exception", message: String(error?.message || error) }, { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
      }
    }

    if (url.pathname === "/_site/music/events") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const country = String(url.searchParams.get("country") || request.cf?.country || "PH").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "PH";
      const liveId = env.ASTROTUNE_LIVE.idFromName(country);
      return env.ASTROTUNE_LIVE.get(liveId).fetch("https://astrotune-live/events");
    }

    if (url.pathname === "/_site/music/charts") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });

      const country = String(request.cf?.country || "PH").toLowerCase().replace(/[^a-z]/g, "").slice(0, 2) || "ph";
      const clean = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
      const norm = value => clean(value).toLowerCase().replace(/\(feat\.?[^)]*\)|\[feat\.?[^\]]*\]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
      const get = async (url, accept = "application/json") => fetch(url, {
        headers: { Accept: accept, "User-Agent": "AstroTune-Web/1.0 (music discovery)" },
        cache: "no-store"
      });
      let spotifyToken = "";
      let spotifyTokenUntil = 0;
      const getSpotifyToken = async () => {
        if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return "";
        if (spotifyToken && Date.now() < spotifyTokenUntil) return spotifyToken;
        try {
          const response = await fetch("https://accounts.spotify.com/api/token", {
            method: "POST",
            headers: {
              Authorization: "Basic " + btoa(env.SPOTIFY_CLIENT_ID + ":" + env.SPOTIFY_CLIENT_SECRET),
              "Content-Type": "application/x-www-form-urlencoded"
            },
            body: "grant_type=client_credentials"
          });
          if (!response.ok) return "";
          const data = await response.json();
          spotifyToken = data.access_token || "";
          spotifyTokenUntil = Date.now() + Math.max(60, Number(data.expires_in || 3600) - 60) * 1000;
          return spotifyToken;
        } catch { return ""; }
      };
      const spotifyCatalogSearch = async (item, kind) => {
        const token = await getSpotifyToken();
        if (!token) return "";
        try {
          const type = kind === "album" ? "album" : "track";
          const query = (kind === "album" ? "album:" : "track:") + item.title + " artist:" + item.artist;
          const response = await fetch("https://api.spotify.com/v1/search?type=" + type + "&limit=5&market=" + country.toUpperCase() + "&q=" + encodeURIComponent(query), {
            headers: { Authorization: "Bearer " + token, Accept: "application/json" },
            cf: { cacheTtl: 86400, cacheEverything: true }
          });
          if (!response.ok) return "";
          const data = await response.json();
          const items = kind === "album" ? data.albums?.items || [] : data.tracks?.items || [];
          const titleOf = value => norm(value.name);
          const artistOf = value => norm((value.artists || []).map(artist => artist.name).join(" "));
          const wantedTitle = norm(item.title), wantedArtist = norm(item.artist);
          const match = items.find(value => titleOf(value) === wantedTitle && artistOf(value) === wantedArtist) ||
            items.find(value => titleOf(value) === wantedTitle);
          if (!match) return "";
          item.url = item.url || match.external_urls?.spotify || "";
          return kind === "album" ? (match.images?.[0]?.url || "") : (match.album?.images?.[0]?.url || "");
        } catch { return ""; }
      };
      const youtubeArtwork = async item => {
        if (!env.YOUTUBE_API_KEY) return "";
        try {
          const query = item.artist + " " + item.title + " official audio";
          const endpoint = "https://youtube.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&regionCode=" +
            country.toUpperCase() + "&q=" + encodeURIComponent(query) + "&key=" + encodeURIComponent(env.YOUTUBE_API_KEY);
          const response = await fetch(endpoint, { headers: { Accept: "application/json" }, cf: { cacheTtl: 86400, cacheEverything: true } });
          if (!response.ok) return "";
          const data = await response.json();
          const wantedTitle = norm(item.title), wantedArtist = norm(item.artist);
          const match = (data.items || []).find(value => {
            const text = norm(value.snippet?.title);
            const channel = norm(value.snippet?.channelTitle);
            return text.includes(wantedTitle) && (text.includes(wantedArtist) || channel.includes(wantedArtist));
          }) || (data.items || [])[0];
          const thumbnails = match?.snippet?.thumbnails || {};
          return thumbnails.maxres?.url || thumbnails.high?.url || thumbnails.medium?.url || "";
        } catch { return ""; }
      };
      const mapApple = item => ({
        id: String(item.id || item.url || item.name),
        title: item.name || item.title || "Untitled",
        artist: item.artistName || "Unknown artist",
        image: item.artworkUrl100 ? item.artworkUrl100.replace(/\d+x\d+bb\.jpg/i, "600x600bb.jpg") : "",
        url: item.url || "",
        releaseDate: item.releaseDate || "",
        source: "Apple Music"
      });
      const mapDeezer = item => ({
        id: String(item.id || item.link || item.title),
        title: item.title || "Untitled",
        artist: item.artist?.name || "Unknown artist",
        image: item.album?.cover_xl || item.album?.cover_big || item.cover_xl || item.cover_big || "",
        url: item.link || "",
        releaseDate: item.release_date || "",
        source: "Deezer"
      });
      const merge = (...groups) => {
        const seen = new Set(), output = [];
        for (const item of groups.flat()) {
          const key = norm(item.title) + "|" + norm(item.artist);
          if (!norm(item.title) || !norm(item.artist) || seen.has(key)) continue;
          seen.add(key); output.push(item);
        }
        return output;
      };
      const mergeInterleaved = (...groups) => {
        const output = [], seen = new Set();
        const lists = groups.map(group => Array.isArray(group) ? group : []);
        const max = Math.max(0, ...lists.map(group => group.length));
        for (let index = 0; index < max; index++) {
          for (const group of lists) {
            const item = group[index];
            if (!item) continue;
            const key = norm(item.title) + "|" + norm(item.artist);
            if (!norm(item.title) || !norm(item.artist) || seen.has(key)) continue;
            seen.add(key); output.push(item);
          }
        }
        return output;
      };
      const appleFeed = async (feed, limit, type) => {
        let lastError = "unavailable";
        for (const host of ["https://rss.marketingtools.apple.com", "https://rss.applemarketingtools.com"]) {
          try {
            const response = await get(host + "/api/v2/" + country + "/music/" + feed + "/" + limit + "/" + type + ".json", "application/json", 60);
            if (!response.ok) { lastError = String(response.status); continue; }
            const json = await response.json();
            return (json.feed?.results || []).map(mapApple);
          } catch (error) { lastError = String(error?.message || error); }
        }
        throw new Error("Apple " + feed + " feed unavailable: " + lastError);
      };
      const spotifyChart = async () => {
        try {
          const response = await get("https://kworb.net/spotify/country/" + country + "_daily.html", "text/html", 60);
          if (!response.ok) return [];
          const html = await response.text(), rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)], output = [];
          for (const row of rows) {
            const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(match => match[1]);
            if (cells.length < 3) continue;
            const links = [...row[1].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
            const texts = links.map(link => clean(link[2])).filter(Boolean);
            if (texts.length < 2) continue;
            const trackLink = links.find(link => /\/track\//i.test(link[1]));
            const trackId = trackLink?.[1].match(/\/track\/([A-Za-z0-9]+)/i)?.[1] || "";
            const artist = texts[0], title = texts[1];
            if (!artist || !title || /^artist$/i.test(artist)) continue;
            output.push({
              id: trackId || artist + "-" + title,
              title, artist, image: "",
              url: trackId ? "https://open.spotify.com/track/" + trackId : "https://kworb.net/spotify/country/" + country + "_daily.html",
              source: "Spotify chart"
            });
            if (output.length >= 50) break;
          }
          return output;
        } catch { return []; }
      };
      const spotifyRecentSearch = async kind => {
        const token = await getSpotifyToken();
        if (!token) return [];
        try {
          const years = [new Date().getFullYear(), new Date().getFullYear() - 1];
          const responses = await Promise.all(years.map(year => fetch("https://api.spotify.com/v1/search?type=" + kind + "&limit=50&market=" + country.toUpperCase() + "&q=" + encodeURIComponent("year:" + year), {
            headers: { Authorization: "Bearer " + token, Accept: "application/json" },
            cf: { cacheTtl: 21600, cacheEverything: true }
          })));
          const payloads = await Promise.all(responses.map(async response => response.ok ? response.json() : null));
          const data = kind === "album"
            ? { albums: { items: payloads.flatMap(value => value?.albums?.items || []) } }
            : { tracks: { items: payloads.flatMap(value => value?.tracks?.items || []) } };
          if (kind === "album") return (data.albums?.items || []).map(album => ({
            id: album.id, title: album.name || "Untitled album",
            artist: (album.artists || []).map(value => value.name).join(", ") || "Unknown artist",
            image: album.images?.[0]?.url || "", url: album.external_urls?.spotify || "",
            releaseDate: album.release_date || "", source: "Spotify recent releases"
          }));
          return (data.tracks?.items || []).map(track => ({
            id: track.id, title: track.name || "Untitled",
            artist: (track.artists || []).map(value => value.name).join(", ") || "Unknown artist",
            image: track.album?.images?.[0]?.url || "", url: track.external_urls?.spotify || "",
            releaseDate: track.album?.release_date || "", source: "Spotify recent catalogue"
          }));
        } catch { return []; }
      };
      const youtubeChart = async () => {
        const chartUrl = "https://charts.youtube.com/charts/TopSongs/" + country + "/weekly";
        try {
          const response = await get(chartUrl, "text/html", 60);
          if (!response.ok) return { items: [], available: false, url: chartUrl };
          const html = await response.text();
          const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)], items = [];
          for (const row of rows) {
            const links = [...row[1].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
            const texts = links.map(link => clean(link[2])).filter(Boolean);
            if (texts.length < 2) continue;
            const title = texts[0], artist = texts[1];
            if (title.length > 120 || artist.length > 120) continue;
            const video = links.find(link => link[1].includes("youtube.com/watch") || link[1].includes("youtu.be/"));
            const videoUrl = video ? (video[1].startsWith("http") ? video[1] : "https://www.youtube.com" + video[1]) : "";
            let videoId = "";
            if (videoUrl) {
              try {
                const parsedVideo = new URL(videoUrl);
                videoId = parsedVideo.searchParams.get("v") || parsedVideo.pathname.split("/").filter(Boolean).pop() || "";
              } catch {}
            }
            items.push({
              id: videoUrl || title + "-" + artist, title, artist,
              image: videoId ? "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg" : "",
              url: videoUrl || chartUrl,
              source: "YouTube Music Charts"
            });
            if (items.length >= 50) break;
          }
          return { items, available: true, url: chartUrl };
        } catch { return { items: [], available: false, url: chartUrl }; }
      };
      const youtubeApiChart = async () => {
        if (!env.YOUTUBE_API_KEY) return [];
        try {
          const endpoint = "https://youtube.googleapis.com/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&regionCode=" +
            country.toUpperCase() + "&videoCategoryId=10&maxResults=50&key=" + encodeURIComponent(env.YOUTUBE_API_KEY);
          const response = await get(endpoint, "application/json", 60);
          if (!response.ok) return [];
          const data = await response.json();
          return (data.items || []).map(video => {
            const snippet = video.snippet || {};
            const thumbs = snippet.thumbnails || {};
            const image = thumbs.maxres?.url || thumbs.high?.url || thumbs.medium?.url || "";
            return {
              id: video.id,
              title: snippet.title || "Untitled video",
              artist: snippet.channelTitle || "Unknown channel",
              image,
              url: "https://www.youtube.com/watch?v=" + video.id,
              source: "YouTube popular music videos"
            };
          }).filter(item => item.title && item.artist);
        } catch { return []; }
      };
      const youtubeRecentMusic = async () => {
        if (!env.YOUTUBE_API_KEY) return [];
        try {
          const publishedAfter = new Date(Date.now() - 30 * 86400000).toISOString();
          const endpoint = "https://youtube.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&order=date&maxResults=50&regionCode=" +
            country.toUpperCase() + "&publishedAfter=" + encodeURIComponent(publishedAfter) + "&q=" +
            encodeURIComponent("official music video") + "&key=" + encodeURIComponent(env.YOUTUBE_API_KEY);
          const response = await get(endpoint, "application/json", 60);
          if (!response.ok) return [];
          const data = await response.json();
          return (data.items || []).filter(video => video.id?.videoId).map(video => {
            const snippet = video.snippet || {}, thumbs = snippet.thumbnails || {};
            return {
              id: video.id.videoId, title: snippet.title || "Untitled video",
              artist: snippet.channelTitle || "Unknown artist",
              image: thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || "",
              url: "https://www.youtube.com/watch?v=" + video.id.videoId,
              releaseDate: snippet.publishedAt || "", source: "YouTube recent music videos"
            };
          });
        } catch { return []; }
      };
      // Guest-mode YouTube Music editorial release feed. This is the same public
      // WEB_REMIX browse route verified by /_site/music/innertube-release-probe.
      const youtubeMusicNewReleases = async () => {
        try {
          const shell = await fetch("https://music.youtube.com/", {
            headers: {
              Accept: "text/html",
              "Accept-Language": "en-US,en;q=0.9",
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            },
            cf: { cacheTtl: 300, cacheEverything: true }
          });
          if (!shell.ok) return [];
          const html = await shell.text();
          const clientVersion = html.match(/INNERTUBE_CLIENT_VERSION.{0,32}?([0-9]+\.[0-9]{8}\.[0-9]+\.[0-9]+)/)?.[1] || html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || "1.20261213.16.00";
          if (!clientVersion) return [];
          const response = await fetch("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false", {
            method: "POST",
            headers: {
              Accept: "application/json", "Content-Type": "application/json",
              Origin: "https://music.youtube.com", Referer: "https://music.youtube.com/",
              "X-Origin": "https://music.youtube.com", "X-YouTube-Client-Name": "67",
              "X-YouTube-Client-Version": clientVersion,
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            },
            body: JSON.stringify({
              context: { client: { clientName: "WEB_REMIX", clientVersion, hl: "en", gl: country.toUpperCase() }, user: { lockedSafetyMode: false }, request: { useSsl: true } },
              browseId: "FEmusic_new_releases_albums"
            }),
            cf: { cacheTtl: 300, cacheEverything: true }
          });
          if (!response.ok) return [];
          const data = await response.json();
          const sections = data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
          const textOf = value => (value?.runs || []).map(run => run.text || "").join("").trim();
          const items = [];
          for (const section of sections) {
            const rows = section.gridRenderer?.items || section.musicCarouselShelfRenderer?.contents || [];
            for (const row of rows) {
              const item = row.musicTwoRowItemRenderer || {};
              const nav = item.navigationEndpoint?.browseEndpoint || item.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint || {};
              const title = textOf(item.title);
              const subtitle = textOf(item.subtitle);
              if (!title || !nav.browseId) continue;
              const parts = subtitle.split(/\s*[•·]\s*/);
              const releaseType = parts[0] || "";
              const artist = parts.slice(1).join(" • ").trim() || "Unknown artist";
              const thumbnail = item.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
              items.push({
                id: nav.browseId, title, artist, image: thumbnail,
                url: "https://music.youtube.com/browse/" + encodeURIComponent(nav.browseId),
                releaseType, dateVerified: false, dateLabel: "YouTube Music editorial pick · release date not supplied", source: "YouTube Music new releases"
              });
            }
          }
          return items;
        } catch { return []; }
      };
      const recentAlbums = async (from, to, limit = 100) => {
        const date = value => value.toISOString().slice(0, 10);
        const query = "firstreleasedate:[" + date(from) + " TO " + date(to) + "] AND primarytype:album";
        try {
          const response = await get("https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=" + limit + "&query=" + encodeURIComponent(query), "application/json", 1800);
          if (!response.ok) return [];
          const data = await response.json();
          return (data["release-groups"] || []).map(item => ({
            id: item.id, title: item.title || "Untitled album",
            artist: (item["artist-credit"] || []).map(part => part.name || part.artist?.name || "").filter(Boolean).join("") || "Unknown artist",
            image: "", url: "https://musicbrainz.org/release-group/" + item.id,
            releaseDate: item["first-release-date"] || "", source: "MusicBrainz"
          })).sort((x, y) => y.releaseDate.localeCompare(x.releaseDate));
        } catch { return []; }
      };
      let artworkRequests = 0;
      const artworkFetch = async (url, accept = "application/json") => {
        if (artworkRequests >= 25) return null;
        artworkRequests++;
        try { return await get(url, accept, 86400); } catch { return null; }
      };
      const artwork = async (item, kind) => {
        if (item.image) return item;
        const title = norm(item.title), artist = norm(item.artist), term = item.artist + " " + item.title;
        if (!title || !artist) return item;
        for (const storefront of ["ph", "us", "gb"]) {
          try {
            const entity = kind === "album" ? "album" : "song";
            const response = await artworkFetch("https://itunes.apple.com/search?country=" + storefront + "&entity=" + entity + "&limit=15&term=" + encodeURIComponent(term));
            if (!response?.ok) continue;
            const results = (await response.json()).results || [];
            const getTitle = value => norm(kind === "album" ? value.collectionName : value.trackName);
            const getArtist = value => norm(value.artistName);
            const match = results.find(value => getTitle(value) === title && getArtist(value) === artist) ||
              results.find(value => getTitle(value) === title);
            const image = match?.artworkUrl100 || match?.artworkUrl60;
            if (image) { item.image = image.replace(/\d+x\d+bb\.(jpg|png)/i, "600x600bb.$1"); item.artworkProvider = "iTunes"; return item; }
          } catch {}
        }
        const spotifyImage = await spotifyCatalogSearch(item, kind);
        if (spotifyImage) { item.image = spotifyImage; item.artworkProvider = "Spotify"; return item; }
        // Never use video thumbnails as music cover art: lyric, dance and unrelated uploads
        // frequently return black or misleading thumbnails.
        try {
          const kindPath = kind === "album" ? "album" : "track";
          const response = await artworkFetch("https://api.deezer.com/search/" + kindPath + "?q=" + encodeURIComponent(term) + "&limit=15");
          if (response?.ok) {
            const results = (await response.json()).data || [];
            const match = results.find(value => norm(value.title) === title && (!value.artist?.name || norm(value.artist.name) === artist)) ||
              results.find(value => norm(value.title) === title);
            const image = kind === "album" ? (match?.cover_xl || match?.cover_big) : (match?.album?.cover_xl || match?.album?.cover_big);
            if (image) { item.image = image; item.artworkProvider = "Deezer"; return item; }
          }
        } catch {}
        if (!item.image && kind === "album" && /^[0-9a-f-]{36}$/i.test(String(item.id || ""))) {
          const response = await artworkFetch("https://coverartarchive.org/release-group/" + item.id + "/front-500", "image/*");
          if (response?.ok && response.headers.get("content-type")?.startsWith("image/")) {
            item.image = response.url;
            item.artworkProvider = "Cover Art Archive";
          }
        }
        return item;
      };

      try {
        const results = await Promise.allSettled([
          appleFeed("most-played", 50, "songs"),
          appleFeed("new-releases", 50, "songs"),
          appleFeed("new-releases", 50, "albums"),
          spotifyChart(),
          get("https://api.deezer.com/chart/0/tracks?limit=50", "application/json", 60).then(async response => response.ok ? ((await response.json()).data || []).map(mapDeezer) : []),
          get("https://api.deezer.com/editorial/0/releases?limit=50", "application/json", 60).then(async response => response.ok ? ((await response.json()).data || []).map(mapDeezer) : []),
          youtubeChart(),
          youtubeApiChart()
        ]);
        const value = (index, fallback = []) => results[index].status === "fulfilled" ? results[index].value : fallback;
        const appleMost = value(0), appleNewSongs = value(1), appleAlbums = value(2);
        const spotify = value(3), deezerTracks = value(4), deezerAlbums = value(5);
        const youtube = value(6, { items: [], available: false, url: "https://charts.youtube.com/charts/TopSongs/" + country + "/weekly" });
        const youtubeApi = value(7);
        const youtubeMusicAlbums = await youtubeMusicNewReleases();
        const youtubeMusicSingles = youtubeMusicAlbums
          .filter(item => /^single$/i.test(item.releaseType))
          .map(item => ({ ...item, source: "YouTube Music new single releases" }));
        // Independent catalogue fallbacks: charted albums are filtered by their actual release date.
        const [appleTopAlbums, deezerChartAlbums] = await Promise.all([
          appleFeed("most-played", 100, "albums").catch(() => []),
          get("https://api.deezer.com/chart/0/albums?limit=50", "application/json", 60)
            .then(async response => response.ok ? ((await response.json()).data || []).map(mapDeezer) : [])
            .catch(() => [])
        ]);
        // Apple publishes new albums more consistently than a separate new-songs feed.
        // Expand a handful of those albums into their track listings using the public iTunes lookup endpoint.
        const lookupAppleAlbumTracks = async album => {
          const appleId = String(album.id || "").match(/(\d{6,})/)?.[1] || "";
          const mapTracks = results => (results || [])
            .filter(track => track.trackName && track.wrapperType !== "collection")
            .filter(track => {
              const sameCollection = appleId && String(track.collectionId || "") === appleId;
              const sameName = norm(track.collectionName || "") === norm(album.title || "");
              return sameCollection || sameName;
            })
            .map(track => ({
              id: String(track.trackId || track.trackViewUrl || track.trackName),
              title: track.trackName, artist: track.artistName || album.artist,
              image: track.artworkUrl100 ? track.artworkUrl100.replace(/\d+x\d+bb\.(jpg|png)/i, "600x600bb.$1") : album.image,
              url: track.trackViewUrl || album.url, releaseDate: track.releaseDate || album.releaseDate,
              source: "Apple Music new album tracks"
            }));
          try {
            // Resolve the exact Apple collection directly. Avoid parallel text searches,
            // which trigger iTunes Search API rate limits (HTTP 429).
            if (!appleId) return [];
            const response = await get("https://itunes.apple.com/lookup?id=" + encodeURIComponent(appleId) + "&entity=song&country=" + country, "application/json", 1800);
            if (!response.ok) {
              releaseLookupDiagnostics.appleSearchHttpErrors.push(response.status);
              return [];
            }
            const data = await response.json();
            const results = data.results || [];
            const tracks = mapTracks(results);
            releaseLookupDiagnostics.appleSearchResults += results.length;
            releaseLookupDiagnostics.appleMatchedTracks += tracks.length;
            if (!tracks.length) releaseLookupDiagnostics.appleNoMatches++;
            return tracks;
          } catch {
            releaseLookupDiagnostics.appleLookupErrors++;
            return [];
          }
        };
        const releaseLookupDiagnostics = {
          appleSearchHttpErrors: [], appleSearchResults: 0, appleMatchedTracks: 0, appleNoMatches: 0, appleLookupErrors: 0,
          deezerTrackHttpErrors: [], deezerTrackResults: 0, deezerTrackApiErrors: 0, deezerTrackFetchErrors: 0
        };
        // Expand only genuinely recent albums; avoid spending requests on old chart catalogue.
        const appleTrackAlbums = merge(appleAlbums, appleTopAlbums)
          .filter(album => {
            const date = Date.parse(album.releaseDate || "");
            return Number.isFinite(date) && date <= Date.now() && date >= Date.now() - 30 * 86400000;
          })
          .slice(0, 40);
        // Serialize catalogue lookups to avoid burst traffic and provider throttling.
        const appleAlbumTrackGroups = [];
        for (const album of appleTrackAlbums.slice(0, 20)) {
          appleAlbumTrackGroups.push(await lookupAppleAlbumTracks(album));
        }
        const appleAlbumTracks = appleAlbumTrackGroups.flat();
        // Chart album feeds can omit release dates; hydrate them from Deezer album metadata.
        const deezerChartAlbumDetails = await Promise.all(deezerChartAlbums.slice(0, 30).map(async album => {
          const albumId = String(album.id || "").match(/\d+/)?.[0];
          if (!albumId) return null;
          try {
            const response = await get("https://api.deezer.com/album/" + albumId, "application/json", 1800);
            if (!response.ok) return null;
            const detail = await response.json();
            if (!detail?.id || detail.error) return null;
            return { id: String(detail.id), title: detail.title || album.title,
              artist: detail.artist?.name || album.artist,
              image: detail.cover_xl || detail.cover_big || album.image || "",
              url: detail.link || album.url, releaseDate: detail.release_date || "",
              source: "Deezer album catalogue" };
          } catch { return null; }
        }));
        const deezerVerifiedChartAlbums = deezerChartAlbumDetails.filter(Boolean);
        const trackAlbumCutoff = Date.now() - 30 * 86400000;
        const deezerTrackAlbums = merge(
          deezerAlbums.filter(item => !item.releaseDate || (Date.parse(item.releaseDate) <= Date.now() && Date.parse(item.releaseDate) >= trackAlbumCutoff)),
          deezerVerifiedChartAlbums.filter(item => Date.parse(item.releaseDate || "") <= Date.now() && Date.parse(item.releaseDate || "") >= trackAlbumCutoff)
        );
        const deezerTrackGroups = [];
        for (const album of deezerTrackAlbums.slice(0, 20)) {
          const albumId = String(album.id || "").match(/\d+/)?.[0];
          if (!albumId) { deezerTrackGroups.push([]); continue; }
          try {
            const response = await get("https://api.deezer.com/album/" + albumId + "/tracks?limit=15", "application/json", 1800);
            if (!response.ok) {
              releaseLookupDiagnostics.deezerTrackHttpErrors.push(response.status);
              deezerTrackGroups.push([]);
              continue;
            }
            const data = await response.json();
            if (data.error) {
              releaseLookupDiagnostics.deezerTrackApiErrors++;
              deezerTrackGroups.push([]);
              continue;
            }
            releaseLookupDiagnostics.deezerTrackResults += (data.data || []).length;
            deezerTrackGroups.push((data.data || []).map(track => ({
              id: String(track.id), title: track.title || "Untitled",
              artist: track.artist?.name || album.artist, image: album.image || "",
              url: track.link || album.url, releaseDate: album.releaseDate || "",
              source: "Deezer new album tracks"
            })));
          } catch {
            releaseLookupDiagnostics.deezerTrackFetchErrors++;
            deezerTrackGroups.push([]);
          }
        }
        const deezerNewTracks = deezerTrackGroups.flat();
        const today = new Date(), weekAgo = new Date(today.getTime() - 7 * 86400000), monthAgo = new Date(today.getTime() - 30 * 86400000);
        const mbWeek = await recentAlbums(weekAgo, today), mbMonth = await recentAlbums(monthAgo, today);
        const isRecentTrackRelease = item => {
          const date = Date.parse(item.releaseDate || "");
          return Number.isFinite(date) && date <= Date.now() && date >= Date.now() - 30 * 86400000;
        };
        const primaryNewSongs = mergeInterleaved(
          appleNewSongs.filter(isRecentTrackRelease),
          ...appleAlbumTrackGroups.map(group => group.filter(isRecentTrackRelease).slice(0, 3)),
          ...deezerTrackGroups.map(group => group.filter(isRecentTrackRelease).slice(0, 3))
        );
        const primaryWeekAlbums = merge(appleAlbums.slice(0, 20), deezerAlbums, deezerVerifiedChartAlbums, mbWeek);
        const primaryRecentAlbums = merge(appleAlbums.slice(20), mbMonth, deezerAlbums, deezerVerifiedChartAlbums);
        // Use Spotify catalogue and recent YouTube music uploads to fill gaps when release feeds are sparse.
        const needsTrackFallback = primaryNewSongs.length < 10;
        const needsAlbumFallback = primaryWeekAlbums.length < 10 || primaryRecentAlbums.length < 10;
        const [spotifyRecentTracks, spotifyRecentAlbums] = await Promise.all([
          needsTrackFallback ? spotifyRecentSearch("track") : Promise.resolve([]),
          needsAlbumFallback ? spotifyRecentSearch("album") : Promise.resolve([])
        ]);
        const releasedWithin = (item, days) => {
          const date = Date.parse(item.releaseDate || "");
          return Number.isFinite(date) && date <= Date.now() && date >= Date.now() - days * 86400000;
        };
        const spotifyNewTracks = spotifyRecentTracks.filter(item => releasedWithin(item, 30));
        const spotifyWeekAlbums = spotifyRecentAlbums.filter(item => releasedWithin(item, 7));
        const spotifyMonthAlbums = spotifyRecentAlbums.filter(item => releasedWithin(item, 30));
        const mostPlayed = mergeInterleaved(appleMost, youtubeApi, youtube.items, spotify, deezerTracks).slice(0, 30);
        // If editorial release feeds fail, use chart/catalogue tracks only when their own
        // release metadata proves they were released within the last 30 days.
        const recentChartTracks = merge(
          appleMost.filter(item => releasedWithin(item, 30)),
          deezerTracks.filter(item => releasedWithin(item, 30))
        );
        const bestNewSongs = merge(primaryNewSongs, youtubeMusicSingles, spotifyNewTracks, recentChartTracks).slice(0, 20);
        // Keep release sections date-accurate; never use general YouTube uploads as song releases.
        const inReleaseWindow = (item, days) => {
          const timestamp = Date.parse(item.releaseDate || "");
          return Number.isFinite(timestamp) && timestamp <= Date.now() && timestamp >= Date.now() - days * 86400000;
        };
        // Apple and Deezer "new releases" feeds are already curated release feeds.
        // Keep their feed ordering instead of dropping everything when a provider omits or
        // delays its releaseDate metadata. Apply date windows to catalogue/search fallbacks.
        const isStandaloneRelease = item => {
          const title = norm(item.title), artist = norm(item.artist);
          return !/\b(dj mix|radio mix|continuous mix|compilation|greatest hits|best of|karaoke|instrumental collection|bgm channel)\b/i.test(title)
            && !/\b(various artists|bgm channel|cafe music bgm)\b/i.test(artist);
        };
        // "New This Week" must only contain releases with a verifiable date.
        // The YouTube Music editorial grid has no release-date field, so it belongs
        // in Recent Releases, not in a date-bounded weekly section.
        const newThisWeek = merge(
          appleAlbums.filter(item => inReleaseWindow(item, 7) && isStandaloneRelease(item)),
          appleTopAlbums.filter(item => inReleaseWindow(item, 7) && isStandaloneRelease(item)),
          deezerAlbums.filter(item => inReleaseWindow(item, 7) && isStandaloneRelease(item)),
          deezerVerifiedChartAlbums.filter(item => inReleaseWindow(item, 7) && isStandaloneRelease(item)),
          mbWeek.filter(item => inReleaseWindow(item, 7) && isStandaloneRelease(item)),
          spotifyWeekAlbums.filter(isStandaloneRelease)
        ).slice(0, 20);
        // Verified, date-bearing releases always take priority. YouTube Music's
        // editorial feed has no date field, so retain it only as clearly labelled picks.
        const verifiedRecentReleases = merge(
          appleAlbums.filter(item => inReleaseWindow(item, 30) && isStandaloneRelease(item)),
          appleTopAlbums.filter(item => inReleaseWindow(item, 30) && isStandaloneRelease(item)),
          deezerAlbums.filter(item => inReleaseWindow(item, 30) && isStandaloneRelease(item)),
          deezerVerifiedChartAlbums.filter(item => inReleaseWindow(item, 30) && isStandaloneRelease(item)),
          mbMonth.filter(item => inReleaseWindow(item, 30) && isStandaloneRelease(item)),
          spotifyMonthAlbums.filter(isStandaloneRelease)
        );
        const editorialRecentReleases = youtubeMusicAlbums.filter(isStandaloneRelease).map(item => ({
          ...item, dateVerified: false, dateLabel: "YouTube Music editorial pick · release date not supplied"
        }));
        const recentReleases = merge(verifiedRecentReleases, editorialRecentReleases).slice(0, 20);
        const [mostArt, newArt, weekArt, recentArt] = await Promise.all([
          Promise.all(mostPlayed.map(item => artwork(item, "track"))),
          Promise.all(bestNewSongs.map(item => artwork(item, "track"))),
          Promise.all(newThisWeek.map(item => artwork(item, "album"))),
          Promise.all(recentReleases.map(item => artwork(item, "album")))
        ]);
        const chartPayload = {
          generatedAt: Date.now(),
          country: country.toUpperCase(),
          mostPlayed: mostArt, bestNewSongs: newArt, newThisWeek: weekArt, recentReleases: recentArt,
          source: "Apple Music + Spotify + YouTube + Deezer + MusicBrainz",
          youtubeChartsUrl: youtube.url,
          youtubeChartImported: youtube.items.length > 0,
          youtubeApiVideos: youtubeApi.length,
          providers: {
            apple: appleMost.length + appleNewSongs.length + appleAlbums.length > 0,
            spotify: spotify.length > 0 || spotifyRecentTracks.length > 0 || spotifyRecentAlbums.length > 0,
            youtube: youtube.items.length > 0 || youtubeApi.length > 0 || youtubeMusicAlbums.length > 0,
            deezer: deezerTracks.length + deezerAlbums.length > 0,
            musicbrainz: mbWeek.length + mbMonth.length > 0
          },
          sectionSources: {
            mostPlayed: "Apple Music, YouTube Music, Spotify and Deezer",
            bestNewSongs: "YouTube Music editorial new singles plus dated releases and catalogue matches from connected providers",
            newThisWeek: "Date-verified releases from Apple Music, Deezer, MusicBrainz and Spotify; YouTube Music items are excluded until a release date is available",
            recentReleases: "Date-verified releases from connected providers first, followed by clearly labelled YouTube Music editorial picks without supplied dates"
          },
          diagnostics: {
            appleMost: appleMost.length,
            appleNewSongs: appleNewSongs.length,
            appleNewAlbums: appleAlbums.length,
            appleTopAlbums: appleTopAlbums.length,
            appleAlbumTracks: appleAlbumTracks.length,
            appleTrackAlbums: appleTrackAlbums.length,
            releaseLookup: releaseLookupDiagnostics,
            deezerChartTracks: deezerTracks.length,
            deezerNewAlbums: deezerAlbums.length,
            deezerChartAlbums: deezerChartAlbums.length,
            deezerVerifiedChartAlbums: deezerVerifiedChartAlbums.length,
            deezerAlbumTracks: deezerNewTracks.length,
            spotifyChart: spotify.length,
            spotifyRecentTracks: spotifyRecentTracks.length,
            spotifyRecentAlbums: spotifyRecentAlbums.length,
            musicBrainzWeek: mbWeek.length,
            musicBrainzMonth: mbMonth.length,
            youtubeMusicNewReleases: youtubeMusicAlbums.length,
            youtubeMusicNewSingles: youtubeMusicSingles.length,
            bestNewSongs: bestNewSongs.length,
            newThisWeek: newThisWeek.length
          }
        };
        const liveId = env.ASTROTUNE_LIVE.idFromName(country.toUpperCase());
        await env.ASTROTUNE_LIVE.get(liveId).fetch("https://astrotune-live/publish", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chartPayload)
        });
        return Response.json(chartPayload, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate", "Access-Control-Allow-Origin": "*" } });
      } catch (error) {
        return Response.json({ error: "music_charts_unavailable", message: String(error?.message || "Public music sources unavailable") }, { status: 502, headers: { "Cache-Control": "no-store" } });
      }
    }

    if (url.pathname === "/_site/music/artwork") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const title = url.searchParams.get("title") || "";
      const artist = url.searchParams.get("artist") || "";
      const kind = url.searchParams.get("kind") === "album" ? "album" : "track";
      if (!title || !artist || title.length > 180 || artist.length > 180) return Response.json({ image: "" }, { status: 400 });
      const term = artist + " " + title;
      const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      for (const storefront of ["ph", "us", "gb"]) {
        try {
          const response = await fetch("https://itunes.apple.com/search?country=" + storefront + "&entity=" + (kind === "album" ? "album" : "song") + "&limit=15&term=" + encodeURIComponent(term), { cf: { cacheTtl: 86400, cacheEverything: true } });
          if (!response.ok) continue;
          const results = (await response.json()).results || [];
          const wanted = normalize(title), wantedArtist = normalize(artist);
          const match = results.find(item => normalize(kind === "album" ? item.collectionName : item.trackName) === wanted && normalize(item.artistName) === wantedArtist) ||
            results.find(item => normalize(kind === "album" ? item.collectionName : item.trackName) === wanted);
          const image = match?.artworkUrl100 || match?.artworkUrl60 || "";
          if (image) return Response.json({ image: image.replace(/\d+x\d+bb\.(jpg|png)/i, "600x600bb.$1"), provider: "iTunes" }, { headers: { "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" } });
        } catch {}
      }
      try {
        const response = await fetch("https://api.deezer.com/search/" + (kind === "album" ? "album" : "track") + "?q=" + encodeURIComponent(term) + "&limit=10", { cf: { cacheTtl: 86400, cacheEverything: true } });
        if (response.ok) {
          const results = (await response.json()).data || [];
          const match = results.find(item => normalize(item.title) === normalize(title) && (!item.artist?.name || normalize(item.artist.name) === normalize(artist))) || results.find(item => normalize(item.title) === normalize(title));
          const image = kind === "album" ? (match?.cover_xl || match?.cover_big) : (match?.album?.cover_xl || match?.album?.cover_big);
          if (image) return Response.json({ image, provider: "Deezer" }, { headers: { "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" } });
        }
      } catch {}
      return Response.json({ image: "" }, { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } });
    }

    if (url.pathname === "/_site/release") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      if (!env.GITHUB_RELEASE_API_URL) {
        return Response.json({ error: "release_service_not_configured" }, { status: 503 });
      }

      try {
        const upstream = await fetch(env.GITHUB_RELEASE_API_URL, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "AstroTune-Web"
          },
          cf: { cacheTtl: 300, cacheEverything: true }
        });
        if (!upstream.ok) {
          return Response.json({ error: "release_lookup_failed" }, { status: upstream.status === 404 ? 404 : 502 });
        }

        const release = await upstream.json();
        const body = String(release.body || "").replace(/https?:\/\/github\.com\/[^\s)\]]+/gi, "");
        const assets = (Array.isArray(release.assets) ? release.assets : [])
          .filter(asset => asset && !String(asset.name || "").toLowerCase().endsWith(".zip"))
          .map(asset => ({
            id: asset.id,
            name: asset.name || "",
            size: Number(asset.size || 0),
            content_type: asset.content_type || "application/octet-stream"
          }));
        return Response.json({
          tag_name: release.tag_name || "",
          name: release.name || "",
          published_at: release.published_at || null,
          body,
          assets
        }, {
          headers: { "Cache-Control": "public, max-age=300" }
        });
      } catch {
        return Response.json({ error: "release_lookup_failed" }, { status: 502 });
      }
    }

    const assetDownloadMatch = url.pathname.match(/^\/download\/(\d+)$/);
    if (assetDownloadMatch) {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      if (!env.GITHUB_RELEASE_API_URL) {
        return new Response("Download service is not configured.", { status: 503 });
      }
      try {
        const releaseResponse = await fetch(env.GITHUB_RELEASE_API_URL, {
          headers: { Accept: "application/vnd.github+json", "User-Agent": "AstroTune-Web" },
          cf: { cacheTtl: 60, cacheEverything: true }
        });
        if (!releaseResponse.ok) return new Response("The latest release could not be loaded.", { status: 502 });
        const release = await releaseResponse.json();
        const asset = (Array.isArray(release.assets) ? release.assets : [])
          .find(item => String(item.id) === assetDownloadMatch[1]);
        if (!asset || !asset.browser_download_url || String(asset.name || "").toLowerCase().endsWith(".zip")) {
          return new Response("This release file is not available.", { status: 404 });
        }
        const upstream = await fetch(asset.browser_download_url, { redirect: "follow" });
        if (!upstream.ok) return new Response("The selected release file is currently unavailable.", { status: upstream.status });
        const safeName = String(asset.name || "AstroTune-download").replace(/[\r\n"\\]/g, "_");
        return new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type": asset.content_type || upstream.headers.get("Content-Type") || "application/octet-stream",
            "Content-Disposition": 'attachment; filename="' + safeName + '"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch {
        return new Response("The download service is temporarily unavailable.", { status: 502 });
      }
    }

    if (url.pathname === "/download") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      if (!env.GITHUB_APK_DOWNLOAD_URL) {
        return new Response("Download service is not configured.", { status: 503 });
      }

      try {
        const upstream = await fetch(env.GITHUB_APK_DOWNLOAD_URL, { redirect: "follow" });
        if (!upstream.ok) {
          return new Response("The latest APK is currently unavailable.", { status: upstream.status });
        }
        return new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.android.package-archive",
            "Content-Disposition": 'attachment; filename="AstroTune-prod-universal-release.apk"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch {
        return new Response("The download service is temporarily unavailable.", { status: 502 });
      }
    }

    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(fetch("https://astrotune-web.mlbbat.workers.dev/_site/music/charts?scheduled=" + controller.scheduledTime, {
      headers: { Accept: "application/json" },
      cf: { cacheTtl: 0, cacheEverything: false }
    }).catch(() => null));
  }
};

export class AstroTuneLiveCharts {
  constructor(state) {
    this.state = state;
    this.clients = new Set();
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/publish" && request.method === "POST") {
      const payload = await request.json();
      const serialized = JSON.stringify(payload);
      const previous = await this.state.storage.get("snapshot");
      const changed = previous !== serialized;
      if (changed) {
        await this.state.storage.put("snapshot", serialized);
        const frame = "event: charts\ndata: " + serialized + "\n\n";
        const encoder = new TextEncoder();
        for (const client of this.clients) {
          try { client.enqueue(encoder.encode(frame)); }
          catch { this.clients.delete(client); }
        }
      }
      return Response.json({ ok: true, changed });
    }
    if (url.pathname === "/events" && request.method === "GET") {
      let client, heartbeat;
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start: async controller => {
          client = controller;
          this.clients.add(controller);
          controller.enqueue(encoder.encode(": connected\n\n"));
          heartbeat = setInterval(() => {
            try { controller.enqueue(encoder.encode(": keep-alive\n\n")); }
            catch { clearInterval(heartbeat); this.clients.delete(controller); }
          }, 20000);
          const snapshot = await this.state.storage.get("snapshot");
          if (snapshot) controller.enqueue(encoder.encode("event: charts\ndata: " + snapshot + "\n\n"));
        },
        cancel: () => {
          if (heartbeat) clearInterval(heartbeat);
          if (client) this.clients.delete(client);
        }
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no"
        }
      });
    }
    return new Response("Not found", { status: 404 });
  }
}
