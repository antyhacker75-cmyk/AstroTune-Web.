export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/_site/music/charts") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const jsonFetch = async (path) => {
        const response = await fetch("https://api.deezer.com" + path, {
          headers: { Accept: "application/json", "User-Agent": "AstroTune-Web/1.0" },
          cf: { cacheTtl: 1800, cacheEverything: true }
        });
        if (!response.ok) throw new Error("Deezer request failed (" + response.status + ")");
        const data = await response.json();
        if (data.error) throw new Error("Deezer API: " + (data.error.message || "request failed"));
        return data;
      };
      const trackItem = (item, album) => ({
        id: String(item.id || item.link || item.title),
        title: item.title || item.title_short || "Untitled",
        artist: item.artist?.name || album?.artist?.name || "Unknown artist",
        image: item.album?.cover_xl || item.album?.cover_big || album?.cover_xl || album?.cover_big || "",
        url: item.link || album?.link || "",
        releaseDate: album?.release_date || ""
      });
      const albumItem = (item) => ({
        id: String(item.id || item.link || item.title),
        title: item.title || "Untitled album",
        artist: item.artist?.name || "Unknown artist",
        image: item.cover_xl || item.cover_big || item.cover_medium || "",
        url: item.link || "",
        releaseDate: item.release_date || ""
      });
      try {
        const [trackChart, editorial] = await Promise.all([
          jsonFetch("/chart/0/tracks?limit=25"),
          jsonFetch("/editorial/0/releases?limit=30").catch(() => ({ data: [] }))
        ]);
        const mostPlayed = (trackChart.data || []).map(item => trackItem(item)).filter(item => item.title);
        const releases = (editorial.data || []).map(albumItem).filter(item => item.title);
        // Build the new-song row from tracks belonging to editorial release albums.
        // Each album is fetched separately so this row is not a copy of the chart.
        const releaseAlbums = (editorial.data || []).slice(0, 8);
        const releaseTrackLists = await Promise.all(releaseAlbums.map(async album => {
          try {
            const tracks = await jsonFetch("/album/" + encodeURIComponent(album.id) + "/tracks?limit=10");
            return (tracks.data || []).map(track => trackItem(track, album));
          } catch {
            return [];
          }
        }));
        const seenTracks = new Set();
        const bestNewSongs = releaseTrackLists.flat().filter(track => {
          const key = (track.title + "|" + track.artist).toLowerCase();
          if (seenTracks.has(key)) return false;
          seenTracks.add(key);
          return true;
        }).slice(0, 10);
        if (!mostPlayed.length) throw new Error("Deezer returned no chart tracks");
        return Response.json({
          country: "Global",
          mostPlayed,
          bestNewSongs,
          newThisWeek: releases.slice(0, 10),
          recentReleases: releases.slice(10, 25),
          source: "Deezer public charts",
          sectionSources: {
            mostPlayed: "Deezer Global Chart",
            bestNewSongs: "Tracks from Deezer editorial releases",
            newThisWeek: "Deezer editorial releases",
            recentReleases: "Deezer editorial releases"
          }
        }, { headers: { "Cache-Control": "public, max-age=1800", "Access-Control-Allow-Origin": "*" } });
      } catch (error) {
        return Response.json({
          error: "music_charts_unavailable",
          message: String(error?.message || "Deezer music data unavailable")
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
