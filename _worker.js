export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/_site/music/charts") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      try {
        const country = String(request.cf?.country || "US").toLowerCase().replace(/[^a-z]/g, "").slice(0, 2) || "us";
        const hosts = ["https://rss.marketingtools.apple.com", "https://rss.applemarketingtools.com"];
        const getFeed = async (feed, limit, type) => {
          let lastStatus = 0;
          for (const host of hosts) {
            try {
              const response = await fetch(host + "/api/v2/" + country + "/music/" + feed + "/" + limit + "/" + type + ".json", {
                headers: { Accept: "application/json", "User-Agent": "AstroTune-Web/1.0" },
                cf: { cacheTtl: 900, cacheEverything: true }
              });
              if (response.ok) {
                const json = await response.json();
                return (json.feed?.results || []).map(item => ({
                  id: item.id || item.url || item.name,
                  title: item.name || item.title || "Untitled",
                  artist: item.artistName || "Unknown artist",
                  image: item.artworkUrl100 ? item.artworkUrl100.replace(/\d+x\d+bb\.jpg/i, "600x600bb.jpg") : "",
                  url: item.url || "",
                  releaseDate: item.releaseDate || ""
                }));
              }
              lastStatus = response.status;
            } catch {}
          }
          throw new Error("Apple feed failed: " + feed + "/" + type + " (" + lastStatus + ")");
        };
        const [mostPlayed, bestNewFeed, newAlbums] = await Promise.all([
          getFeed("most-played", 10, "songs"),
          getFeed("new-releases", 10, "songs").catch(() => []),
          getFeed("new-releases", 50, "albums").catch(() => [])
        ]);
        if (!mostPlayed.length) throw new Error("Apple most-played feed returned no songs");
        const bestNewSongs = bestNewFeed.length ? bestNewFeed : mostPlayed.slice(0, 10);
        // Some storefronts do not expose the new-releases albums feed.
        // Keep the chart endpoint healthy and fall back to available song data.
        const albumFallback = newAlbums.length ? newAlbums : bestNewSongs;
        const newThisWeek = albumFallback.slice(0, 10);
        const recentReleases = albumFallback.slice(10, 25);
        return Response.json({
          country: country.toUpperCase(), mostPlayed, bestNewSongs,
          newThisWeek, recentReleases, source: "Apple Music RSS"
        }, { headers: { "Cache-Control": "public, max-age=900", "Access-Control-Allow-Origin": "*" } });
      } catch (error) {
        return Response.json({
          error: "music_charts_unavailable",
          message: String(error?.message || "Apple Music feed request failed")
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
