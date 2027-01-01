export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/_site/music/charts") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });

      const cleanText = value => String(value || "")
        .replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/\s+/g, " ").trim();
      const normalize = value => cleanText(value).toLowerCase()
        .replace(/\(feat\.?[^)]*\)|\[feat\.?[^\]]*\]/g, "")
        .replace(/[^a-z0-9]+/g, " ").trim();
      const cachedFetch = async (url, accept = "application/json", ttl = 21600) => fetch(url, {
        headers: { Accept: accept, "User-Agent": "AstroTune-Web/1.0 (music discovery)" },
        cf: { cacheTtl: ttl, cacheEverything: true }
      });

      const coverArtArchive = async (type, id) => {
        if (!id) return "";
        try {
          const response = await cachedFetch("https://coverartarchive.org/" + type + "/" + encodeURIComponent(id) + "/front-500", "image/avif,image/webp,image/*,*/*", 86400);
          if (response.ok && response.headers.get("content-type")?.startsWith("image/")) return response.url;
        } catch {}
        return "";
      };

      const resolveArtwork = async (item, kind) => {
        if (item.image) return item;
        const wantedTitle = normalize(item.title);
        const wantedArtist = normalize(item.artist);
        const term = [item.artist, item.title].filter(Boolean).join(" ");
        if (!wantedTitle || !wantedArtist) return item;

        // iTunes Search is public and keyless. Try PH, US and GB catalogues.
        for (const country of ["ph", "us", "gb"]) {
          try {
            const entity = kind === "album" ? "album" : "song";
            const endpoint = "https://itunes.apple.com/search?country=" + country + "&entity=" + entity + "&limit=15&term=" + encodeURIComponent(term);
            const response = await cachedFetch(endpoint, "application/json", 86400);
            if (!response.ok) continue;
            const data = await response.json();
            const results = data.results || [];
            const titleOf = result => normalize(kind === "album" ? result.collectionName : result.trackName);
            const artistOf = result => normalize(result.artistName);
            const exact = results.find(result => titleOf(result) === wantedTitle && artistOf(result) === wantedArtist);
            const titleMatch = results.find(result => titleOf(result) === wantedTitle);
            const close = results.find(result => titleOf(result).includes(wantedTitle) || wantedTitle.includes(titleOf(result)));
            const match = exact || titleMatch || close;
            const art = match?.artworkUrl100 || match?.artworkUrl60 || "";
            if (art) {
              item.image = art.replace(/\d+x\d+bb\.(jpg|png)/i, "600x600bb.$1");
              item.artworkProvider = "iTunes";
              return item;
            }
          } catch {}
        }

        // Deezer's public search is an independent fallback catalogue.
        try {
          const endpoint = "https://api.deezer.com/search/" + (kind === "album" ? "album" : "track") +
            "?q=" + encodeURIComponent(term) + "&limit=15";
          const response = await cachedFetch(endpoint, "application/json", 86400);
          if (response.ok) {
            const data = await response.json();
            const results = data.data || [];
            const titleOf = result => normalize(result.title);
            const artistOf = result => normalize(result.artist?.name);
            const exact = results.find(result => titleOf(result) === wantedTitle && (!artistOf(result) || artistOf(result) === wantedArtist));
            const match = exact || results.find(result => titleOf(result) === wantedTitle) ||
              results.find(result => titleOf(result).includes(wantedTitle) || wantedTitle.includes(titleOf(result)));
            const art = kind === "album"
              ? (match?.cover_xl || match?.cover_big || match?.cover_medium || "")
              : (match?.album?.cover_xl || match?.album?.cover_big || match?.album?.cover_medium || "");
            if (art) {
              item.image = art;
              item.artworkProvider = "Deezer";
              return item;
            }
          }
        } catch {}

        // MusicBrainz + Cover Art Archive for album releases and song recordings.
        try {
          if (kind === "album" && /^[0-9a-f-]{36}$/i.test(String(item.id || ""))) {
            item.image = await coverArtArchive("release-group", item.id);
            if (item.image) item.artworkProvider = "Cover Art Archive";
          } else {
            const query = 'recording:"' + item.title.replace(/["\\]/g, " ") + '" AND artist:"' + item.artist.replace(/["\\]/g, " ") + '"';
            const endpoint = "https://musicbrainz.org/ws/2/recording/?fmt=json&limit=5&query=" + encodeURIComponent(query);
            const response = await cachedFetch(endpoint, "application/json", 86400);
            if (response.ok) {
              const data = await response.json();
              const recordings = data.recordings || [];
              const recording = recordings.find(entry => normalize(entry.title) === wantedTitle) || recordings[0];
              const releases = recording?.releases || [];
              for (const release of releases.slice(0, 3)) {
                item.image = await coverArtArchive("release", release.id);
                if (item.image) {
                  item.artworkProvider = "Cover Art Archive";
                  break;
                }
              }
            }
          }
        } catch {}
        return item;
      };

      try {
        const chartResponse = await cachedFetch("https://kworb.net/spotify/country/ph_daily.html", "text/html", 1800);
        if (!chartResponse.ok) throw new Error("Philippines chart source returned " + chartResponse.status);
        const html = await chartResponse.text();
        const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
        const tracks = [];
        for (const row of rows) {
          const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(match => match[1]);
          if (cells.length < 4) continue;
          const links = [...cells[2].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
          if (links.length < 2) continue;
          const artist = cleanText(links[0][2]);
          const title = cleanText(links[1][2]);
          const days = Number.parseInt(cleanText(cells[3]), 10) || 0;
          if (!artist || !title || /^artist$/i.test(artist)) continue;
          const trackPath = links.find(link => /\/track\//i.test(link[1]))?.[1] || "";
          const trackId = trackPath.match(/\/track\/([A-Za-z0-9]+)/i)?.[1] || "";
          tracks.push({
            id: trackId || (artist + "-" + title).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
            title, artist, days,
            url: trackId ? "https://open.spotify.com/track/" + trackId : (trackPath.startsWith("http") ? trackPath : "https://kworb.net" + trackPath),
            image: ""
          });
          if (tracks.length >= 100) break;
        }
        if (!tracks.length) throw new Error("Could not read tracks from the public Philippines chart page");

        const dateOnly = date => date.toISOString().slice(0, 10);
        const today = new Date();
        const weekAgo = new Date(today.getTime() - 7 * 86400000);
        const monthAgo = new Date(today.getTime() - 30 * 86400000);
        const mbSearch = async (from, to) => {
          const query = "firstreleasedate:[" + dateOnly(from) + " TO " + dateOnly(to) + "] AND primarytype:album";
          const endpoint = "https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=100&query=" + encodeURIComponent(query);
          const response = await cachedFetch(endpoint, "application/json", 21600);
          if (!response.ok) throw new Error("MusicBrainz releases returned " + response.status);
          const data = await response.json();
          return (data["release-groups"] || []).map(item => {
            const credit = item["artist-credit"] || [];
            const artist = credit.map(part => part.name || part.artist?.name || "").filter(Boolean).join("");
            return {
              id: item.id, title: item.title || "Untitled release",
              artist: artist || "Unknown artist", image: "",
              url: "https://musicbrainz.org/release-group/" + item.id,
              releaseDate: item["first-release-date"] || ""
            };
          }).sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
        };

        const recentCatalog = await mbSearch(monthAgo, today).catch(() => []);
        const thisWeekCatalog = recentCatalog.filter(item => item.releaseDate >= dateOnly(weekAgo));
        const olderRecentCatalog = recentCatalog.filter(item => item.releaseDate < dateOnly(weekAgo));
        // Use low chart-tenure entries across the full 100-track chart, not only the top 30.
        const bestNewSongs = tracks.filter(track => track.days > 0 && track.days <= 45)
          .sort((a, b) => a.days - b.days).slice(0, 10);

        const [chartedWithArt, newSongsWithArt, weeklyWithArt, recentWithArt] = await Promise.all([
          Promise.all(tracks.slice(0, 10).map(item => resolveArtwork(item, "track"))),
          Promise.all(bestNewSongs.map(item => resolveArtwork(item, "track"))),
          Promise.all(thisWeekCatalog.slice(0, 10).map(item => resolveArtwork(item, "album"))),
          Promise.all(olderRecentCatalog.slice(0, 10).map(item => resolveArtwork(item, "album")))
        ]);

        return Response.json({
          country: "Philippines",
          mostPlayed: chartedWithArt,
          bestNewSongs: newSongsWithArt,
          newThisWeek: weeklyWithArt,
          recentReleases: recentWithArt,
          source: "Spotify Philippines chart + MusicBrainz + iTunes + Deezer + Cover Art Archive",
          artworkProviders: ["iTunes Search (PH/US/GB)", "Deezer Search", "MusicBrainz + Cover Art Archive"],
          sectionSources: {
            mostPlayed: "Spotify Philippines daily chart via Kworb",
            bestNewSongs: "Recent chart entries with 45 or fewer chart days",
            newThisWeek: "MusicBrainz album releases from the last 7 days",
            recentReleases: "MusicBrainz album releases from the last 30 days"
          }
        }, { headers: { "Cache-Control": "public, max-age=1800", "Access-Control-Allow-Origin": "*" } });
      } catch (error) {
        return Response.json({
          error: "music_charts_unavailable",
          message: String(error?.message || "Public music chart sources unavailable")
        }, { status: 502, headers: { "Cache-Control": "no-store" } });
      }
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
        return Response.json({
          tag_name: release.tag_name || "",
          name: release.name || "",
          published_at: release.published_at || null,
          body
        }, {
          headers: { "Cache-Control": "public, max-age=300" }
        });
      } catch {
        return Response.json({ error: "release_lookup_failed" }, { status: 502 });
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
  }
};
