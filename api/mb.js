// Cinedor: asks MovieBox for a title's video links with the page address it requires
// (a browser can't send that header itself). Only these three lookups are allowed.
export const config = { runtime: "edge" };

const HOSTS = ["https://h5-api.aoneroom.com", "https://moviebox01.com"];
const ROUTES = { play: "/subject/play", download: "/subject/download", caption: "/subject/caption" };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const out = (body, status, cache) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache ? "public, s-maxage=300, max-age=60" : "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

export default async function handler(req) {
  if (req.method !== "GET") return out({ error: "GET only" }, 405);
  const u = new URL(req.url);
  const route = ROUTES[u.searchParams.get("r") || ""];
  const id = u.searchParams.get("subjectId") || "";
  const path = (u.searchParams.get("detailPath") || "movie").replace(/[^\w-]/g, "").slice(0, 120) || "movie";
  if (!route || !/^\d{5,25}$/.test(id)) return out({ error: "Bad request" }, 400);
  const num = (k) => String(Math.max(0, Math.min(999, parseInt(u.searchParams.get(k) || "0", 10) || 0)));
  const q = new URLSearchParams({ subjectId: id, detailPath: path });
  if (route === ROUTES.caption) {
    const sid = u.searchParams.get("id") || "";
    if (!/^\d{5,25}$/.test(sid)) return out({ error: "Bad request" }, 400);
    q.set("format", "MP4");
    q.set("id", sid);
  } else {
    q.set("se", num("se"));
    q.set("ep", num("ep"));
    q.set("streamSignType", "1");
  }
  const referer = "https://movie-box.co/movies/" + path + "?id=" + id;
  for (const host of HOSTS) {
    try {
      const r = await fetch(host + "/wefeed-h5api-bff" + route + "?" + q, {
        headers: { Referer: referer, Origin: "https://movie-box.co", "User-Agent": UA, Accept: "application/json", "X-Client-Info": '{"timezone":"Asia/Dhaka"}' },
      });
      const j = await r.json();
      if (j && j.code === 0) return out({ code: 0, data: j.data }, 200, true);
    } catch (e) {
      /* try the next host */
    }
  }
  return out({ error: "Not available right now" }, 502);
}
