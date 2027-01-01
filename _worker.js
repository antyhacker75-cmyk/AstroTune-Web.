export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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
        const body = String(release.body || "").replace(/https?:\\/\\/github\\.com\\/[^\\s)\\]]+/gi, "");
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
