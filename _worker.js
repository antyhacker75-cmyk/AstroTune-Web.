export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/_site/music/charts") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });

      const cleanText = (value) => String(value || "")
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/\s+/g, " ").trim();

      try {
        // Kworb publishes the Spotify country charts as ordinary HTML pages.
        // No Spotify developer account, token, or API key is needed.
        const chartResponse = await fetch("https://kworb.net/spotify/country/ph_daily.html", {
          headers: { "User-Agent": "AstroTune-Web/1.0", Accept: "text/html" },
          cf: { cacheTtl: 1800, cacheEverything: true }
        });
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
          if (tracks.length >= 30) break;
        }
        if (!tracks.length) throw new Error("Could not read tracks from the public Philippines chart page");

        // Spotify's public oEmbed endpoint supplies artwork without an API key.
        await Promise.all(tracks.slice(0, 15).map(async track => {
          if (!track.url.includes("open.spotify.com/track/")) return;
          try {
            const response = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(track.url), {
              headers: { Accept: "application/json" },
              cf: { cacheTtl: 86400, cacheEverything: true }
            });
            if (response.ok) {
              const data = await response.json();
              track.image = data.thumbnail_url || "";
            }
          } catch {}
        }));

        // MusicBrainz is a free public metadata database; read access needs no API key.
        const dateOnly = date => date.toISOString().slice(0, 10);
        const today = new Date();
        const weekAgo = new Date(today.getTime() - 7 * 86400000);
        const monthAgo = new Date(today.getTime() - 30 * 86400000);
        const mbSearch = async (from, to) => {
          const query = "firstreleasedate:[" + dateOnly(from) + " TO " + dateOnly(to) + "] AND primarytype:album";
          const endpoint = "https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=100&query=" + encodeURIComponent(query);
          const response = await fetch(endpoint, {
            headers: { Accept: "application/json", "User-Agent": "AstroTune-Web/1.0 (music discovery)" },
            cf: { cacheTtl: 21600, cacheEverything: true }
          });
          if (!response.ok) throw new Error("MusicBrainz releases returned " + response.status);
          const data = await response.json();
          return (data["release-groups"] || []).map(item => {
            const credit = item["artist-credit"] || [];
            const artist = credit.map(part => part.name || part.artist?.name || "").filter(Boolean).join("");
            return {
              id: item.id,
              title: item.title || "Untitled release",
              artist: artist || "Unknown artist",
              image: "https://coverartarchive.org/release-group/" + item.id + "/front-500",
              url: "https://musicbrainz.org/release-group/" + item.id,
              releaseDate: item["first-release-date"] || ""
            };
          }).sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
        };

        const recentCatalog = await mbSearch(monthAgo, today).catch(() => []);
        const thisWeekCatalog = recentCatalog.filter(item => item.releaseDate >= dateOnly(weekAgo));
        const olderRecentCatalog = recentCatalog.filter(item => item.releaseDate < dateOnly(weekAgo));
        const bestNewSongs = tracks.filter(track => track.days > 0 && track.days <= 14).slice(0, 10);
        return Response.json({
          country: "Philippines",
          mostPlayed: tracks.slice(0, 15),
          bestNewSongs,
          newThisWeek: thisWeekCatalog.slice(0, 10),
          recentReleases: olderRecentCatalog.slice(0, 15),
          source: "Kworb Spotify Philippines Daily Chart + MusicBrainz",
          sectionSources: {
            mostPlayed: "Spotify Philippines daily chart via Kworb",
            bestNewSongs: "New entries on the Spotify Philippines chart (first 14 chart days)",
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
