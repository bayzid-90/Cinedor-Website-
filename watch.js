/* Cinedor web: watch movies, series and anime from Cinedor's own servers.
 * Server 1 (catalog + streams) and Server 2 (catalog, streams and the video relay that adds the
 * headers the video hosts need). Works with touch, mouse, keyboard and TV remotes. */
(function () {
  "use strict";

  const S1 = "https://serverofficial.cinedor.workers.dev/api/v1";
  const S2 = "https://cinedor-server2.khanbhai19u.workers.dev";
  const S1_REFERER = "https://movie-box.co/";
  const view = document.getElementById("view");
  const CONFIG = "https://firestore.googleapis.com/v1/projects/cinedor-60aac/databases/(default)/documents/config/app?key=AIzaSyCddEpMsakf5vHeLlHuJLMPUCC50uTYOpY";
  const FB_KEY = "AIzaSyCddEpMsakf5vHeLlHuJLMPUCC50uTYOpY";
  const FB_DOCS = "https://firestore.googleapis.com/v1/projects/cinedor-60aac/databases/(default)/documents";
  let cfgP = null;
  /** The Admin panel's settings (the same file the app reads). */
  function getConfig() {
    if (!cfgP) cfgP = fetch(CONFIG).then((r) => r.json())
      .then((doc) => JSON.parse((doc.fields && doc.fields.json && doc.fields.json.stringValue) || "{}"))
      .catch(() => ({}));
    return cfgP;
  }
  // 18+ titles stay out of every list (like the app's Safe mode); they live only in the 18+ Zone.
  const MATURE = ["adult18plus", "18+", "(18)", "[18]", "hentai", "uncensored", "midnight", "erotic", "erotica", "porn", "xxx", "nsfw", "ecchi",
    "seduction", "seductive", "sensual", "nude", "naked", "nudity", "uncut", "unrated", "softcore", "hardcore", "lust", "hot web series",
    "bold web series", "adult web", "ullu", "kooku", "primeflix", "hotshots", "hotshot", "fliz", "rabbit movies", "hunters app", "besharams",
    "cineprime", "nuefliks", "voovi", "tadka prime", "triflicks", "atrangii", "bigshots", "hotx", "neonx", "mood x", "moodx", "jalva", "yessma", "kangan app"];
  const MATURE_RE = /\b(sex|sexy|sexual|adult|adults|bdsm|fetish|milf|nsfw|jav|av idol|r18|r-18|xxx)\b/;
  const isAdult = (it) => { const t = [it.title, it.genre, it.path].join(" ").toLowerCase(); return MATURE.some((k) => t.indexOf(k) >= 0) || MATURE_RE.test(t); };

  // ---------- small helpers ----------
  const enc = encodeURIComponent;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (t) => String(t || "").toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/[^a-z0-9ঀ-৿]+/g, " ").trim();
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  const cache = new Map();
  /** Section names from the servers sometimes carry emoji: Cinedor shows plain text. */
  const noEmoji = (t) => String(t || "").replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/gu, "").replace(/\s+/g, " ").trim();
  /** Viewer settings (same choices as the app's Me → Settings). */
  const SET_DEFAULT = { autoNext: true, sub: "English", subSize: "M", subBg: true, skip: 10, hold2x: true, lang: "Any", family: false };
  const settings = () => Object.assign({}, SET_DEFAULT, store.get("cd_settings", {}));
  const today = () => new Date().toISOString().slice(0, 10);
  const remindOn = (it) => store.get("cd_remind", []).some((x) => x.src === it.src && x.id === it.id);
  function toggleRemind(it) {
    const list = store.get("cd_remind", []).filter((x) => !(x.src === it.src && x.id === it.id));
    if (!remindOn(it)) list.unshift(it);
    store.set("cd_remind", list.slice(0, 100));
  }

  async function getJson(url, ms = 12000) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.t < 180000) return hit.v;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } });
      const v = await r.json();
      if (v && !v.error) cache.set(url, { t: Date.now(), v });
      return v;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  const safe = (p) => p.catch(() => null);

  function interleave(a, b) {
    const out = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i]) out.push(a[i]);
      if (b[i]) out.push(b[i]);
    }
    return out;
  }
  function uniq(items, keepAdult) {
    const seen = new Set();
    return items.filter((it) => {
      const k = it.src + ":" + norm(it.title);
      if (!it.title || seen.has(k)) return false;
      if (!keepAdult && isAdult(it)) return false;
      seen.add(k);
      return true;
    });
  }

  // ---------- Server 1 ----------
  // Server 1 first; when it's busy, the same catalog is asked straight from the viewer's browser
  // (like the app does), so titles and links keep coming.
  const MB_HOSTS = ["https://h5-api.aoneroom.com", "https://moviebox01.com"];
  let mbToken = "";
  let s1DownUntil = 0;
  async function mb(path, opt) {
    opt = opt || {};
    for (const h of MB_HOSTS) {
      try {
        const url = h + "/wefeed-h5api-bff" + path + (opt.query ? "?" + new URLSearchParams(opt.query) : "");
        const headers = { Accept: "application/json" };
        if (opt.body) headers["Content-Type"] = "application/json";
        if (mbToken) headers.Authorization = "Bearer " + mbToken;
        const r = await fetch(url, { method: opt.body ? "POST" : "GET", headers, body: opt.body ? JSON.stringify(opt.body) : undefined, referrerPolicy: "no-referrer" });
        const xu = r.headers.get("x-user");
        if (xu) { try { const t = JSON.parse(xu).token; if (t) mbToken = t; } catch (e) { /* ignore */ } }
        const j = await r.json();
        if (j && j.code === 0) return j;
        if (r.status === 401 || /token/i.test((j && j.message) || "")) mbToken = "";
      } catch (e) { /* next host */ }
    }
    return null;
  }
  async function mbToken0() { if (!mbToken) await mb("/subject/everyone-search"); }

  async function s1(route, p) {
    p = p || {};
    const qs = new URLSearchParams(Object.assign({ source: "moviebox" }, p)).toString();
    const directOnly = ["upcoming", "related", "comments", "platform", "caption", "reels"].indexOf(route) >= 0 || (route === "filter" && (p.country || p.genre || p.year));
    if (!directOnly && Date.now() > s1DownUntil) {
      const w = await getJson(S1 + "/" + route + "?" + qs, 9000);
      const ok = w && !w.error && w.data && (route !== "stream" || (w.data.streams || []).length);
      if (ok) return w;
      if (!w || w.error) s1DownUntil = Date.now() + 120000;
    }
    const key = "mb:" + route + ":" + qs;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < 180000) return hit.v;
    let v = null;
    if (route === "home") v = await mb("/home", { query: { host: "movie-box.co" } });
    else if (route === "trending") v = await mb("/subject/trending", { query: { page: p.page || 1, perPage: 28 } });
    else if (route === "ranking") v = await mb("/ranking-list/content", { query: { id: "872031290915189720", page: 1, perPage: 20 } });
    else if (route === "search") { await mbToken0(); v = await mb("/subject/search", { body: { keyword: p.q, page: Number(p.page) || 1, perPage: 24, subjectType: 0 } }); }
    else if (route === "filter") {
      // Channel 6 is music videos: anime = series channel + genre "Anime" (like the app).
      const body = { channelId: { tv: 2, series: 2, anime: 2 }[p.cat] || 1, page: Number(p.page) || 1, perPage: 24, sort: "ForYou" };
      if (p.genre) body.genre = p.genre; else if (p.cat === "anime") body.genre = "Anime";
      if (p.year) body.year = p.year;
      if (p.country) body.country = p.country;
      v = await mb("/subject/filter", { body });
    }
    else if (route === "upcoming") v = await mb("/upcoming-subject-list", { query: { page: p.page || 1, perPage: 24 } });
    else if (route === "reels") v = await mb("/subject/trending", { query: { page: p.page || 1, perPage: 24 } });
    else if (route === "related") v = await mb("/subject/detail-rec", { query: { subjectId: p.subjectId, page: 1, perPage: 18 } });
    else if (route === "comments") v = await mb("/post/list/subject", { query: { id: p.subjectId, page: 0, perPage: 20 } });
    else if (route === "platform") v = await mb("/platform/play-list", { query: { page: p.page || 1, perPage: 6, platform: p.platform } });
    else if (route === "caption") v = (await getJson("/api/mb?r=caption&id=" + enc(p.id) + "&subjectId=" + enc(p.subjectId) + "&detailPath=" + enc(p.detailPath || "movie"))) ||
      (await mb("/subject/caption", { query: { format: "MP4", id: p.id, subjectId: p.subjectId, detailPath: p.detailPath || "movie" } }));
    else if (route === "details") v = await mb("/detail", { query: { detailPath: p.detailPath, subjectId: p.subjectId } });
    else if (route === "stream") {
      await mbToken0();
      const q = { subjectId: p.subjectId, se: p.se || 0, ep: p.ep || 0, detailPath: p.detailPath, streamSignType: 1 };
      // Cinedor's own lookup on the website (it sends the page address MovieBox requires), then direct.
      const own = (r) => getJson("/api/mb?r=" + r + "&subjectId=" + enc(p.subjectId) + "&detailPath=" + enc(p.detailPath || "movie") + "&se=" + (p.se || 0) + "&ep=" + (p.ep || 0), 15000);
      let [a, b] = await Promise.all([own("play"), own("download")]);
      const none = (x) => !x || !x.data || !((x.data.streams || []).length || (x.data.downloads || []).length);
      if (none(a) && none(b)) [a, b] = await Promise.all([mb("/subject/play", { query: q }), mb("/subject/download", { query: q })]);
      const pd = (a && a.data) || {};
      const dd = (b && b.data) || {};
      v = { data: { streams: (pd.streams || []).concat((dd.downloads || []).map((x) => Object.assign({ format: "MP4" }, x))), captions: (pd.captions || []).concat(dd.captions || []), headers: { Referer: S1_REFERER } } };
    }
    if (v) cache.set(key, { t: Date.now(), v });
    return v;
  }

  // ---------- Server 1 (catalog JSON) ----------
  function imgOf(v) {
    if (!v) return "";
    if (typeof v === "string") return v;
    return v.url || v.thumbnail || "";
  }
  function s1Item(o) {
    if (!o || typeof o !== "object") return null;
    const s = o.subject && typeof o.subject === "object" ? o.subject : o;
    const id = s.subjectId || s.id;
    if (!id || !s.title) return null;
    const t = Number(s.subjectType);
    return {
      src: "s1",
      id: String(id),
      path: s.detailPath || "",
      title: s.title,
      poster: imgOf(s.cover) || imgOf(s.poster) || imgOf(o.image),
      backdrop: imgOf(o.image) || imgOf(s.stills) || imgOf(s.cover),
      year: String(s.releaseDate || s.year || "").slice(0, 4),
      release: /^\d{4}-\d{2}-\d{2}/.test(String(s.releaseDate || "")) ? String(s.releaseDate).slice(0, 10) : "",
      rating: s.imdbRatingValue || "",
      kind: t === 2 ? "series" : t === 6 || /anime/i.test(s.genre || "") ? "anime" : "movie",
      genre: s.genre || "",
    };
  }
  /** Every title found anywhere in a Server 1 answer. */
  function s1Items(json, keepAdult) {
    const out = [];
    (function walk(n, depth) {
      if (!n || depth > 6) return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
      if (typeof n !== "object") return;
      const it = (n.subjectId || (n.subject && n.subject.subjectId)) ? s1Item(n) : null;
      if (it) { out.push(it); return; }
      Object.keys(n).forEach((k) => walk(n[k], depth + 1));
    })(json && json.data ? json.data : json, 0);
    return uniq(out, keepAdult);
  }
  /** Home shelves from Server 1 ("operatingList"). */
  function s1Shelves(json) {
    const list = (json && json.data && (json.data.operatingList || json.data.list)) || [];
    const shelves = [];
    const banners = [];
    list.forEach((row) => {
      const items = s1Items(row.subjects || row.items || row.list || []);
      if (row.banner) banners.push(...s1Items(row.banner));
      const title = String(row.title || row.name || "").replace(/movie\s*box/gi, "Cinedor");
      if (items.length >= 4 && title) shelves.push({ title, items });
    });
    return { shelves, banners };
  }

  // ---------- Server 2 ----------
  function s2Item(o) {
    if (!o || !o.title || !o.path) return null;
    const series = o.path.indexOf("/series") === 0 || /\bS\d{1,2}\b|season/i.test(o.title);
    return {
      src: "s2", id: o.path, path: o.path, title: o.title, poster: o.poster || "", backdrop: o.poster || "",
      year: (o.title.match(/\((\d{4})\)/) || [])[1] || "",
      kind: /\banime\b/i.test(o.title) ? "anime" : series ? "series" : "movie",
    };
  }
  const s2Items = (json, keepAdult) => uniq(((json && json.items) || []).map(s2Item).filter(Boolean), keepAdult);

  /** "Panchayat (2026) S05 [Ep 01-08]" → "Panchayat S05" and "Ep 01-08". */
  const cleanName = (t) => String(t || "").replace(/\[[^\]]*\]/g, "").replace(/\(\d{4}\)/g, "").replace(/\s+/g, " ").trim() || t;
  const tagOf = (t) => (String(t || "").match(/\[([^\]]+)\]/) || [])[1] || "";


  // ---------- icons (Cinedor's own line icons, no emoji) ----------
  const ICONS = {
    play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    prev: '<path d="M6 5v14M18 6l-9 6 9 6z"/>',
    next: '<path d="M18 5v14M6 6l9 6-9 6z"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    share: '<path d="M14 5h5v5M19 5l-8 8M18 14v5H5V6h5"/>',
    film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
    sound: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" fill="currentColor" stroke="none"/>',
    heart: '<path d="M12 19.5s-7-4.3-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.2c0 5-7 9.3-7 9.3z" fill="currentColor" stroke="none"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7"/>',
    flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-1 2-2 3-4 4 0-1.5-.5-2.5-1-3C7 9 6 11.5 6 15a6 6 0 0 0 6 6z"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    tool: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.2L4 17l3 3 5.3-5.2a4 4 0 0 0 5.2-5.3l-2.4 2.4-2.6-.4-.4-2.6z"/>',
    bookmark: '<path d="M7 4h10v16l-5-3.5L7 20z"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    chat: '<path d="M5 5h14v10H10l-5 4z"/>',
    phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>',
    send: '<path d="M21 4 3 11l7 2.5L12.5 21z"/><path d="M10 13.5 21 4"/>',
    people: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 6.5a3 3 0 0 1 0 5.5M17 14.5a5.5 5.5 0 0 1 3.5 4.5"/>',
    note: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    back: '<path d="M9 6h11v12H9l-5-6z"/><path d="M12 10l4 4M16 10l-4 4"/>',
    bug: '<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7v12M4 11h4M16 11h4M5 17l3-1.5M19 17l-3-1.5M9 4l1.5 2M15 4l-1.5 2"/>',
    inbox: '<path d="M4 13l2-8h12l2 8v6H4z"/><path d="M4 13h5a3 3 0 0 0 6 0h5"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    cc: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10.5 10a2 2 0 1 0 0 4M17 10a2 2 0 1 0 0 4"/>',
    live: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
    home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
    tv: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/>',
    user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    hq: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M10 10v4M7 12h3M14 10h2a1.5 1.5 0 0 1 1.5 1.5v1A1.5 1.5 0 0 1 16 14h-2zM16.5 13.5 18 15"/>',
    speed: '<path d="M4.5 16a8 8 0 1 1 15 0"/><path d="M12 16l4-5"/>',
    lang: '<path d="M4 6h9M8.5 4v2M6 6c0 4 3 7 6 8M11 6c0 4-3 7-6 8"/><path d="M13 20l4-9 4 9M14.5 17h5"/>',
    season: '<rect x="6" y="3" width="15" height="13" rx="2"/><path d="M3 7v12a2 2 0 0 0 2 2h12"/><path d="M11.5 7v5l4-2.5z" fill="currentColor"/>',
    list: '<path d="M4 6h12M4 11h12M4 16h7M15 15v5l4-2.5z"/>',
    arrowl: '<path d="M15 5l-7 7 7 7"/>',
    rew10: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4v4h4"/><text x="12.2" y="15.4" font-size="7.4" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">10</text>',
    fwd10: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 4v4h-4"/><text x="11.8" y="15.4" font-size="7.4" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">10</text>',
    cast: '<path d="M3 17a4 4 0 0 1 4 4M3 13a8 8 0 0 1 8 8M3 9a12 12 0 0 1 12 12"/><path d="M7 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3"/>',
    ff: '<path d="M4 6l8 6-8 6zM12 6l8 6-8 6z" fill="currentColor" stroke="none"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
    history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4v4h4M12 8v4.5l3 2"/>',
    trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
    shield: '<path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7"/><path d="M19.5 4v4.5H15"/>',
    bellf: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4z" fill="currentColor" stroke="none"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    homef: '<path d="M3.5 11.2 12 4l8.5 7.2V20a1 1 0 0 1-1 1H15v-6.5H9V21H4.5a1 1 0 0 1-1-1z" fill="currentColor" stroke="none"/>',
    hearto: '<path d="M12 19.5s-7-4.3-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.2c0 5-7 9.3-7 9.3z"/>',
    livetv: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4M10.5 11v5l4-2.5z"/>',
    livetvf: '<rect x="3" y="7" width="18" height="13" rx="2" fill="currentColor" fill-opacity=".25"/><path d="M8 3l4 4 4-4"/><path d="M10.5 11v5l4-2.5z" fill="currentColor"/>',
    masks: '<path d="M3 4h9v6a4.5 4.5 0 0 1-9 0z"/><path d="M12 9h9v6a4.5 4.5 0 0 1-9 0"/><path d="M5.5 7.5h1M8.5 7.5h1M5.8 11a2 2 0 0 0 3.4 0M14.5 12.5h1M17.5 12.5h1M14.8 16.5a2 2 0 0 1 3.4 0"/>',
    masksf: '<path d="M3 4h9v6a4.5 4.5 0 0 1-9 0z" fill="currentColor"/><path d="M12 9h9v6a4.5 4.5 0 0 1-9 0" fill="currentColor"/><path d="M5.5 7.5h1M8.5 7.5h1M14.5 12.5h1M17.5 12.5h1" stroke="#0e1a24"/>',
    aif: '<path d="M10 3l2 5.5L17.5 10.5 12 12.5 10 18l-2-5.5L2.5 10.5 8 8.5z" fill="currentColor" stroke="none"/><path d="M18 14l.9 2.3 2.3.9-2.3.9L18 20.5l-.9-2.4-2.3-.9 2.3-.9zM18 2.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor" stroke="none"/>',
    userf: '<circle cx="12" cy="8.3" r="4" fill="currentColor" stroke="none"/><path d="M4 20.5a8 8 0 0 1 16 0z" fill="currentColor" stroke="none"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor"/>',
    premium: '<circle cx="12" cy="9.5" r="5.5"/><path d="M8.5 14l-1.5 7 5-2.5 5 2.5-1.5-7"/><path d="M12 7l.8 1.7 1.8.2-1.3 1.2.4 1.8-1.7-.9-1.7.9.4-1.8-1.3-1.2 1.8-.2z" fill="currentColor" stroke="none"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    aspect: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10V9h2M17 14v1h-2"/>',
    full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    fullx: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  };
  const ic = (name, cls) => '<svg class="i' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  /** Only web links (no "javascript:" and friends) from the Admin config. */
  const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || "").trim()) ? String(u).trim() : "");

  document.querySelectorAll("[data-ic]").forEach((el) => { el.innerHTML = ic(el.dataset.ic); });

  // ---------- links ----------
  function linkOf(it) {
    if (it.src === "s1") return "#/t/s1/" + enc(it.id) + "?p=" + enc(it.path) + "&n=" + enc(it.title);
    return "#/t/s2/" + enc(it.path) + "?n=" + enc(it.title);
  }

  // ---------- rendering pieces ----------
  function cardHtml(it, i, ranked) {
    return (
      '<a class="card" href="' + linkOf(it) + '" data-f>' +
      (ranked ? '<span class="num">' + (i + 1) + "</span>" : "") +
      '<div class="pic">' +
      (it.rating ? '<span class="badge">' + ic("star") + esc(it.rating) + "</span>" : "") +
      (it.poster ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") +
      "</div>" +
      '<div class="t">' + esc(cleanName(it.title)) + "</div>" + (it.year ? '<div class="y">' + esc(it.year) + "</div>" : "") + "</a>"
    );
  }
  function rowHtml(title, items, ranked, icon, seeAll) {
    if (!items || !items.length) return "";
    return (
      '<section class="row' + (ranked ? " rank" : "") + '"><h3><span>' + esc(title) + "</span>" + (seeAll ? '<a class="seeall" data-f href="' + esc(seeAll) + '">See all' + ic("arrowl", "chev") + "</a>" : "") + '</h3><div class="rail">' +
      items.map((it, i) => cardHtml(it, i, ranked)).join("") + "</div></section>"
    );
  }
  const skeletonRows = () =>
    '<div class="hero skel"></div>' +
    [0, 1].map(() => '<section class="row"><h3>&nbsp;</h3><div class="rail">' +
      Array.from({ length: 8 }, () => '<div class="card"><div class="pic skel"></div></div>').join("") + "</div></section>").join("");

  // ---------- pages ----------
  /** Home's "Live Now" channels and AniList's trending anime, loaded after the page shows. */
  async function homeExtras() {
    loadChannels().then((all) => {
      const box = document.getElementById("liveNow");
      if (!box || !all.length) return;
      const pick = all.filter((c) => c.logo).slice(0, 16);
      box.innerHTML = '<section class="row"><h3>' + ic("live", "red") + 'Live Now <a class="viewall" data-f href="#/live">View all</a></h3><div class="rail livetrack">' +
        pick.map((c) => '<button class="tvc" data-f data-ch="' + esc(c.key) + '"><span class="logo"><img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(c.logo) + '"></span><small>' + esc(c.name) + "</small></button>").join("") + "</div></section>";
      box.querySelectorAll("[data-ch]").forEach((b) => (b.onclick = () => playLive(all.find((c) => c.key === b.dataset.ch))));
    }).catch(() => {});
    try {
      const query = "query{Page(perPage:20){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){id title{english romaji} coverImage{large} averageScore seasonYear}}}";
      const r = await fetch("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query }) });
      const j = await r.json();
      const list = ((j.data && j.data.Page && j.data.Page.media) || []).filter((m) => m.coverImage && safeUrl(m.coverImage.large));
      const box = document.getElementById("topAnime");
      if (!box || !list.length) return;
      box.innerHTML = '<section class="row"><h3>' + ic("flame") + 'Trending Anime</h3><div class="rail">' + list.map((m) => {
        const t = m.title.english || m.title.romaji || "";
        return '<a class="card" data-f href="#/search/' + enc(t) + '"><div class="pic"><img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(safeUrl(m.coverImage.large)) + '">' + (m.averageScore ? '<span class="badge">' + ic("star") + (m.averageScore / 10).toFixed(1) + "</span>" : "") + '</div><div class="t">' + esc(t) + "</div></a>";
      }).join("") + "</div></section>";
    } catch (e) { /* AniList busy */ }
  }

  async function homePage() {
    view.innerHTML = skeletonRows();
    const [h1, tr, rk, h2, l2, cfg, up] = await Promise.all([
      safe(s1("home")),
      safe(s1("trending")),
      safe(s1("ranking")),
      safe(getJson(S2 + "/home")),
      safe(getJson(S2 + "/list?page=2")),
      getConfig(),
      safe(s1("upcoming")),
    ]);
    const slides = (cfg.carousel || []).map(cfgItem).filter(Boolean);
    const { shelves, banners } = s1Shelves(h1);
    const trending = s1Items(tr);
    const latest = s2Items(h2);
    const more2 = s2Items(l2);
    const s2all = uniq(latest.concat(more2));
    const heroList = uniq(slides.concat(interleave(banners.concat(trending), latest))).filter((x) => x.poster || x.backdrop).slice(0, 20);
    const top10 = (s1Items(rk).length ? s1Items(rk) : trending.length ? trending : s2all).slice(0, 10);
    const cont = cfg.sections && cfg.sections.continueWatching === false ? [] : store.get("cd_continue", []).slice(0, 20);

    let html = heroHtml(heroList);
    html += rowHtml("Top 10 Today", top10, true, "", "#/explore");
    html += rowHtml("Continue Watching", cont, false, "", "#/me/history");
    html += '<div id="liveNow"></div>';
    html += rowHtml("Trending now", trending.slice(10), false, "flame");
    html += rowHtml("Trending TV Series", trending.filter((x) => x.kind === "series"), false, "season");
    html += '<section class="row"><h3>' + ic("grid") + 'Browse by category</h3><div class="cats">' + GENRES.map((g) => '<button class="chip" data-f data-cat="' + esc(g) + '">' + esc(g) + "</button>").join("") + "</div></section>";
    html += '<div id="topAnime"></div>';
    html += rowHtml("New uploads", latest);
    html += rowHtml("Movies", s2all.filter((x) => x.kind === "movie"));
    html += rowHtml("Web Series", s2all.filter((x) => x.kind === "series"));
    shelves.forEach((s) => { html += rowHtml(noEmoji(s.title), s.items); });
    if (!shelves.some((x) => /coming soon/i.test(x.title))) html += rowHtml("Coming Soon", s1Items(up), false, "calendar");
    html += '<div id="platforms"></div>';
    if (!heroList.length && !shelves.length && !latest.length) html += '<p class="empty">Couldn’t reach the servers. Please try again in a moment.</p>';
    view.innerHTML = (cfg.maintenance && cfg.maintenance.enabled ? '<div class="notice">' + ic("tool") + esc(cfg.maintenance.message || "") + "</div>" : "") + html;
    startHero();
    showNotices(cfg);
    view.querySelectorAll("[data-cat]").forEach((b) => (b.onclick = () => { explore.genre = b.dataset.cat; explore.type = "movies"; location.hash = "#/explore"; }));
    homeExtras();
    // Streaming platforms (like the app's Netflix / Prime rows).
    const plats = [["Netflix", "Netflix"], ["PrimeVideo", "Prime Video"], ["Disney", "Disney+"], ["Hoichoi", "Hoichoi"], ["Zee5", "ZEE5"]];
    const lists = await Promise.all(plats.map(([k]) => Promise.all([1, 2, 3].map((pg) => safe(s1("platform", { platform: k, page: pg }))))));
    const box = document.getElementById("platforms");
    if (box) box.innerHTML = plats.map(([, name], i) => rowHtml("On " + name, uniq(lists[i].flatMap((j) => s1Items(j))))).join("");
  }

  /** A slide from the Admin panel's carousel ("cinedor://item?…" link). */
  function cfgItem(c) {
    if (!c || !c.title) return null;
    let q = new URLSearchParams();
    try { q = new URL(String(c.link || "").replace(/^cinedor:\/\//, "https://x/")).searchParams; } catch (e) { /* plain slide */ }
    const path = q.get("path") || q.get("id") || "";
    const src = /moviebox|^s1$/i.test(q.get("src") || "") ? "s1" : "s2";
    if (!path) return null;
    const it = src === "s2" ? s2Item({ title: c.title, path, poster: c.poster || q.get("p") || "" })
      : { src: "s1", id: q.get("id") || path, path: q.get("path") || "", title: c.title, poster: c.poster || "", kind: /series/i.test(c.type || "") ? "series" : "movie" };
    if (!it) return null;
    it.backdrop = c.backdrop || c.poster || it.poster;
    return it;
  }

  /** Admin notices: announcement (once), spotlight (every N hours). */
  function showNotices(cfg) {
    const seen = store.get("cd_notices", {});
    const now = Date.now();
    const pick = [cfg.announcement, cfg.spotlight].find((n) => n && n.enabled && n.id &&
      (n.showEveryHours ? now - (seen[n.id] || 0) > n.showEveryHours * 3600000 : !seen[n.id]));
    if (!pick || document.querySelector(".sheet") || (location.hash && location.hash !== "#/")) return;
    seen[pick.id] = now; store.set("cd_notices", seen);
    const box = document.createElement("div");
    box.className = "sheet";
    box.innerHTML = '<div class="sheet-box notice-box" role="dialog">' +
      (safeUrl(pick.image) ? '<img class="nimg" referrerpolicy="no-referrer" alt="" src="' + esc(safeUrl(pick.image)) + '">' : "") +
      "<h3>" + esc(pick.title || "") + "</h3>" + (pick.message ? "<p>" + esc(pick.message) + "</p>" : "") +
      '<div class="nbtns">' + (safeUrl(pick.buttonUrl) ? '<a class="btn play" target="_blank" rel="noopener noreferrer" data-f href="' + esc(safeUrl(pick.buttonUrl)) + '">' + esc(pick.buttonText || "Open") + "</a>" : "") +
      '<button class="btn" data-f id="nOk">' + esc(pick.buttonUrl ? "Close" : pick.buttonText || "OK") + "</button></div></div>";
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector("#nOk").onclick = close;
    box.addEventListener("click", (e) => { if (e.target === box) close(); });
  }

  /** Language word in a title ("… Hindi ORG", "[Tamil]") for the hero's white chip. */
  const langOf = (it) => (String(it.title + " " + (it.lang || "")).match(/\b(Hindi|English|Tamil|Telugu|Bangla|Bengali|Korean|Japanese|Chinese|Malayalam|Kannada|Urdu|Dual Audio)\b/i) || [])[1] || "";
  function heroHtml(items) {
    if (!items.length) return "";
    heroItems = items;
    return (
      '<section class="hero" id="hero"><div class="htrack" id="htrack">' +
      items.map((it, i) => {
        const chips = [it.rating ? '<span class="hc">' + ic("star") + esc(it.rating) + "</span>" : "", it.year ? '<span class="hc">' + esc(it.year) + "</span>" : "",
          langOf(it) ? '<span class="hc lang">' + esc(langOf(it)) + "</span>" : ""].join("");
        const genres = String(it.genre || "").split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
        return '<div class="hcard" data-i="' + i + '">' +
          '<img referrerpolicy="no-referrer" alt="" ' + (i < 3 ? "" : 'loading="lazy" ') + 'src="' + esc(it.poster || it.backdrop) + '">' +
          '<div class="hinfo">' + (chips ? '<div class="hchips">' + chips + "</div>" : "") +
          (genres.length ? '<div class="hchips">' + genres.map((g) => '<span class="hc">' + esc(g) + "</span>").join("") + "</div>" : "") +
          '<div class="hbtns"><a class="gpill play" data-f href="' + linkOf(it) + '&play=1">' + ic("play") + 'Play</a><button class="gpill ghost" data-f data-hlist="' + i + '">' + ic(inMyList(it) ? "check" : "plus") + "My List</button></div></div></div>";
      }).join("") +
      '</div><div class="dots">' + items.map((_, i) => '<button aria-label="Slide ' + (i + 1) + '"' + (i === 0 ? ' class="on"' : "") + "></button>").join("") + "</div></section>"
    );
  }
  let heroTimer = null;
  let heroItems = [];
  const inMyList = (it) => store.get("cd_list", []).some((x) => x.src === it.src && x.id === it.id);
  function startHero() {
    clearInterval(heroTimer);
    const hero = document.getElementById("hero");
    if (!hero) return;
    const cards = [...hero.querySelectorAll(".hcard")];
    const dots = hero.querySelectorAll(".dots button");
    const n = cards.length;
    let cur = 0;
    const place = () => {
      cards.forEach((c, i) => {
        let d = i - cur;
        if (d > n / 2) d -= n;
        if (d < -n / 2) d += n;
        c.dataset.pos = d === 0 ? "0" : d === 1 ? "1" : d === -1 ? "-1" : d > 0 ? "2" : "-2";
      });
      dots.forEach((x, i) => x.classList.toggle("on", i === cur));
    };
    const show = (k) => { cur = (k + n) % n; place(); };
    const restart = () => { clearInterval(heroTimer); heroTimer = setInterval(() => show(cur + 1), 6000); };
    dots.forEach((d, i) => d.addEventListener("click", () => { show(i); restart(); }));
    cards.forEach((c, i) => c.addEventListener("click", (e) => {
      if (c.dataset.pos !== "0") { e.preventDefault(); show(i); restart(); return; }
      if (e.target.closest("a, button")) return;
      location.hash = linkOf(heroItems[i]);
    }));
    hero.querySelectorAll("[data-hlist]").forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const it = heroItems[Number(b.dataset.hlist)];
      const list = store.get("cd_list", []).filter((x) => !(x.src === it.src && x.id === it.id));
      const add = !inMyList(it);
      if (add) list.unshift(it);
      store.set("cd_list", list.slice(0, 200));
      b.innerHTML = ic(add ? "check" : "plus") + "My List";
    }));
    // Swipe left / right
    let sx = null;
    hero.addEventListener("pointerdown", (e) => { sx = e.clientX; });
    let swiped = 0;
    hero.addEventListener("pointerup", (e) => { if (sx === null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 40) { swiped = Date.now(); show(cur + (dx < 0 ? 1 : -1)); restart(); } });
    hero.addEventListener("click", (e) => { if (Date.now() - swiped < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
    place();
    restart();
  }

  /** Movies / Series / Anime: both servers, endless. */
  async function categoryPage(kind) {
    const label = { movies: "Movies", series: "Series", anime: "Anime", kdrama: "K-Drama", cdrama: "C-Drama" }[kind];
    const cat = { movies: "movies", series: "tv", anime: "anime", kdrama: "tv", cdrama: "tv" }[kind];
    const want = { movies: "movie", series: "series", anime: "anime", kdrama: "series", cdrama: "series" }[kind];
    // Same requests as the app: Korean / Chinese / Taiwanese / Hong Kong series, plus Server 2.
    const countries = { kdrama: ["Korea"], cdrama: ["China", "Taiwan", "Hong Kong"] }[kind];
    const s2Word = { kdrama: "Korean", cdrama: "Chinese" }[kind];
    // Like the app: a poster carousel, Trending and Top Rated rows, then every title.
    view.innerHTML = '<div id="catTop"><div class="hero skel"></div></div><section class="row"><h3><span>All ' + label + '</span></h3></section><div class="page grid-page"><div class="grid" id="grid"></div><div class="more" id="more"></div></div>';
    const grid = document.getElementById("grid");
    const more = document.getElementById("more");
    const seen = new Set();
    let page = 0;
    let busy = false;
    let done = false;
    async function load() {
      if (busy || done) return;
      busy = true;
      page++;
      more.innerHTML = '<span class="empty">Loading…</span>';
      let a, b;
      if (countries) {
        const parts = await Promise.all(countries.map((country) => safe(s1("filter", { cat, page, country }))));
        a = { data: parts.map((x) => x && x.data) };
        b = page === 1 ? await safe(getJson(S2 + "/search?q=" + s2Word)) : null;
      } else {
        [a, b] = await Promise.all([
          safe(s1("filter", { cat, page })),
          safe(getJson(S2 + "/list?page=" + page)),
        ]);
      }
      const l1 = s1Items(a).filter((x) => countries || kind === "anime" || x.kind === want);
      const l2 = s2Items(b).filter((x) => countries ? x.kind !== "movie" : x.kind === want);
      const fresh = interleave(l1, l2).filter((x) => { const k = x.src + norm(x.title); if (seen.has(k)) return false; seen.add(k); return true; });
      if (page === 1) {
        const top = document.getElementById("catTop");
        const withPic = fresh.filter((x) => x.poster);
        const rated = fresh.filter((x) => Number(x.rating) > 0).sort((x, y) => Number(y.rating) - Number(x.rating));
        if (top) top.innerHTML = heroHtml(withPic.slice(0, 8)) + rowHtml("Trending", fresh.slice(0, 20)) + rowHtml("Top Rated", rated.slice(0, 20)) +
          rowHtml("New", fresh.filter((x) => x.year).sort((x, y) => Number(y.year) - Number(x.year)).slice(0, 20));
        startHero();
      }
      grid.insertAdjacentHTML("beforeend", fresh.map((it) => cardHtml(it)).join(""));
      const ps = document.getElementById("psub");
      if (ps && CAT_SUB[kind]) ps.textContent = CAT_SUB[kind][1] + " • " + seen.size + " titles";
      if (!s1Items(a).length && (countries || !s2Items(b).length)) done = true;
      more.innerHTML = done ? (seen.size ? "" : '<p class="empty">Nothing here right now.</p>') : '<button class="btn" id="moreBtn" data-f>Load more</button>';
      const btn = document.getElementById("moreBtn");
      if (btn) btn.onclick = load;
      busy = false;
      // Keep filling while the screen isn't full yet.
      if (!done && document.body.scrollHeight < innerHeight * 1.6) load();
    }
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) load(); }, { rootMargin: "600px" });
    io.observe(more);
    pageCleanup = () => io.disconnect();
    load();
  }

  async function searchPage(q) {
    view.innerHTML = '<div class="page"><h1>Results for “' + esc(q) + '”</h1><div class="grid" id="grid">' +
      Array.from({ length: 12 }, () => '<div class="card"><div class="pic skel"></div></div>').join("") + "</div></div>";
    const [a, b] = await Promise.all([
      safe(s1("search", { q })),
      safe(getJson(S2 + "/search?q=" + enc(q))),
    ]);
    const words = norm(q).split(" ").filter(Boolean);
    const score = (it) => { const t = norm(it.title); return (t.indexOf(norm(q)) === 0 ? 3 : 0) + words.filter((w) => t.indexOf(w) >= 0).length; };
    const items = interleave(s1Items(a), s2Items(b)).sort((x, y) => score(y) - score(x));
    const grid = document.getElementById("grid");
    if (grid) grid.innerHTML = items.length ? items.map((it) => cardHtml(it)).join("") : '<p class="empty">No titles found. Try another name.</p>';
  }

  function myListPage() {
    const list = store.get("cd_list", []);
    view.innerHTML = '<div class="page"><h1>My List</h1>' +
      (list.length ? '<div class="grid">' + list.map((it) => cardHtml(it)).join("") + "</div>" : '<p class="empty">Nothing saved yet. Tap “+ My List” on any title.</p>') + "</div>";
  }

  // ---------- Explore (filters, like the app) ----------
  const GENRES = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "History", "Horror", "Music", "Mystery", "Romance", "Sci-Fi", "Thriller", "War", "Western"];
  const COUNTRIES = [["Bangladesh", "Bangladesh"], ["India", "India"], ["United States", "USA"], ["United Kingdom", "UK"], ["South Korea", "Korea"], ["China", "China"], ["Japan", "Japan"], ["Turkey", "Turkey"], ["Pakistan", "Pakistan"], ["Thailand", "Thailand"], ["France", "France"]];
  const PLATFORMS = [["Netflix", "Netflix"], ["PrimeVideo", "Prime Video"], ["Disney", "Disney+"], ["AppleTV", "Apple TV+"], ["Hulu", "Hulu"], ["Zee5", "ZEE5"], ["Hoichoi", "Hoichoi"], ["Viu", "Viu"]];
  const explore = { type: "movies", genre: "", year: "", country: "", platform: "" };

  function explorePage() {
    const years = [""].concat(Array.from({ length: 16 }, (_, i) => String(new Date().getFullYear() - i)));
    const group = (title, key, list) => '<div class="fgroup"><h4>' + title + '</h4><div class="chips scrollx">' +
      list.map(([v, l]) => '<button class="chip' + (explore[key] === v ? " on" : "") + '" data-f data-k="' + key + '" data-v="' + esc(v) + '">' + esc(l) + "</button>").join("") + "</div></div>";
    view.innerHTML = '<div class="page"><h1>Explore</h1>' +
      group("Type", "type", [["movies", "Movies"], ["tv", "Series"], ["anime", "Anime"]]) +
      group("Platform", "platform", [["", "All"]].concat(PLATFORMS)) +
      group("Genre", "genre", [["", "All"]].concat(GENRES.map((g) => [g, g]))) +
      group("Year", "year", years.map((y) => [y, y || "All"])) +
      group("Country", "country", [["", "All"]].concat(COUNTRIES)) +
      '<div class="grid" id="grid"></div><div class="more" id="more"></div></div>';
    view.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => {
      explore[b.dataset.k] = b.dataset.v;
      if (b.dataset.k === "platform" && b.dataset.v) { explore.genre = explore.year = explore.country = ""; }
      else if (b.dataset.k !== "platform") explore.platform = "";
      const y = scrollY; explorePage(); scrollTo(0, y);
    }));
    const grid = document.getElementById("grid");
    const more = document.getElementById("more");
    const seen = new Set();
    let page = 0, busy = false, done = false;
    async function load() {
      if (busy || done) return;
      busy = true; page++;
      more.innerHTML = '<span class="empty">Loading…</span>';
      let items = [];
      if (explore.platform) {
        const parts = await Promise.all([0, 1, 2].map((i) => safe(s1("platform", { platform: explore.platform, page: (page - 1) * 3 + i + 1 }))));
        items = parts.flatMap((j) => s1Items(j));
      } else {
        const p = { cat: explore.type, page };
        if (explore.genre) p.genre = explore.genre;
        if (explore.year) p.year = explore.year;
        if (explore.country) p.country = explore.country;
        items = s1Items(await safe(s1("filter", p)));
      }
      const fresh = items.filter((x) => !seen.has(x.id) && seen.add(x.id));
      grid.insertAdjacentHTML("beforeend", fresh.map((it) => cardHtml(it)).join(""));
      if (!items.length) done = true;
      more.innerHTML = done ? (seen.size ? "" : '<p class="empty">Nothing found. Try other filters.</p>') : "";
      busy = false;
      if (!done && document.body.scrollHeight < innerHeight * 1.6) load();
    }
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) load(); }, { rootMargin: "600px" });
    io.observe(more);
    pageCleanup = () => io.disconnect();
    load();
  }

  // ---------- Shorts (trailers, swipe up) ----------
  function reelsOf(json) {
    const out = [];
    const list = (json && json.data && (json.data.subjectList || json.data.items || json.data.list)) || [];
    (Array.isArray(list) ? list : []).forEach((raw) => {
      const o = raw.subject || raw;
      const t = o.trailer || {};
      const v = t.videoAddress || {};
      const url = v.url || v.playUrl || t.url || "";
      const it = s1Item(o);
      if (!it || !/^https?:/.test(url) || isAdult(it)) return;
      it.video = url;
      out.push(it);
    });
    return out;
  }
  async function shortsPage() {
    view.innerHTML = '<div class="reels" id="reels"><div class="reel skel"></div></div>';
    const box = document.getElementById("reels");
    const seen = new Set();
    let page = 0, busy = false;
    const io = new IntersectionObserver((ents) => ents.forEach((e) => {
      const v = e.target.querySelector("video");
      if (!v) return;
      if (e.isIntersecting) { if (!v.src) v.src = v.dataset.src; v.play().catch(() => {}); }
      else v.pause();
    }), { threshold: 0.6 });
    async function load() {
      if (busy) return;
      busy = true; page++;
      const [a, b] = await Promise.all([safe(s1("reels", { page })), safe(s1("upcoming", { page }))]);
      const items = reelsOf(a).concat(reelsOf(b)).filter((x) => !seen.has(x.video) && seen.add(x.video));
      if (page === 1) box.innerHTML = items.length ? "" : '<p class="empty">No shorts right now. Please try again later.</p>';
      items.forEach((it) => {
        const el = document.createElement("section");
        el.className = "reel";
        el.innerHTML = '<video loop playsinline muted preload="none" data-src="' + esc(it.video) + '"' + (it.poster ? ' poster="' + esc(it.poster) + '"' : "") + "></video>" +
          '<div class="rinfo"><h3>' + esc(it.title) + "</h3><div class=\"meta\">" + [it.year, it.genre && it.genre.split(",")[0], it.rating && "IMDb " + it.rating].filter(Boolean).map((m) => "<span>" + esc(m) + "</span>").join("") + "</div>" +
          '<a class="btn play" data-f href="' + linkOf(it) + '">' + ic("play") + 'Watch full</a><button class="btn rsound" data-f>' + ic("mute") + "Sound</button></div>";
        const v = el.querySelector("video");
        v.addEventListener("error", () => { if (v.src && v.src.indexOf(S2) !== 0) v.src = relay(v.dataset.src, S1_REFERER); });
        v.addEventListener("click", () => (v.paused ? v.play() : v.pause()));
        el.querySelector(".rsound").onclick = () => { v.muted = !v.muted; el.querySelector(".rsound").innerHTML = ic(v.muted ? "mute" : "sound") + "Sound"; };
        box.appendChild(el);
        io.observe(el);
      });
      busy = false;
      const last = box.lastElementChild;
      if (items.length && last) { const end = new IntersectionObserver((e) => { if (e[0].isIntersecting) { end.disconnect(); load(); } }); end.observe(last); }
    }
    pageCleanup = () => { io.disconnect(); box.querySelectorAll("video").forEach((v) => v.pause()); };
    load();
  }

  // ---------- Music (Audius, plus songs from the Admin panel) ----------
  const audio = document.getElementById("audio");
  const mbar = document.getElementById("mbar");
  let auHost = "";
  let queue = [], qi = -1;
  async function audius(path) {
    if (!auHost) {
      const r = await getJson("https://api.audius.co");
      const hosts = ((r && r.data) || []).filter((h) => /^https:/.test(h));
      auHost = hosts[Math.floor(Math.random() * hosts.length)] || "https://api.audius.co";
    }
    const sep = path.indexOf("?") >= 0 ? "&" : "?";
    let j = await getJson(auHost + "/v1" + path + sep + "app_name=Cinedor");
    if (!j || !j.data) { auHost = "https://api.audius.co"; j = await getJson(auHost + "/v1" + path + sep + "app_name=Cinedor"); }
    return ((j && j.data) || []).filter((o) => o.id && o.is_streamable !== false).map((o) => ({
      title: o.title, artist: (o.user && o.user.name) || "", cover: (o.artwork && (o.artwork["480x480"] || o.artwork["150x150"])) || "",
      url: auHost + "/v1/tracks/" + o.id + "/stream?app_name=Cinedor", genre: o.genre || "",
    }));
  }
  const MUSIC_GENRES = ["All", "Electronic", "Hip-Hop/Rap", "Pop", "R&B/Soul", "Alternative", "Rock", "Lo-Fi", "Ambient", "Acoustic"];
  let musicGenre = "All";
  async function musicPage(qtext) {
    view.innerHTML = '<div class="page"><h1>Music</h1><form class="msearch" id="mForm"><input id="mq" data-f placeholder="Search songs or artists…" value="' + esc(qtext || "") + '"><button class="btn" data-f>Search</button></form>' +
      '<div class="chips scrollx" id="mg">' + MUSIC_GENRES.map((g) => '<button class="chip' + (g === musicGenre && !qtext ? " on" : "") + '" data-f data-mg="' + esc(g) + '">' + esc(g) + "</button>").join("") + "</div>" +
      '<div class="tracks" id="tracks">' + Array.from({ length: 8 }, () => '<div class="track skel"></div>').join("") + "</div></div>";
    document.getElementById("mForm").onsubmit = (e) => { e.preventDefault(); const v = document.getElementById("mq").value.trim(); if (v) musicPage(v); };
    view.querySelectorAll("[data-mg]").forEach((b) => (b.onclick = () => { musicGenre = b.dataset.mg; musicPage(); }));
    const cfg = await getConfig();
    const admin = qtext ? [] : (cfg.musicTracks || []).filter((t) => t && /^https?:/.test(t.url || "")).map((t) => ({ title: t.title, artist: t.artist || "Cinedor", cover: t.cover || "", url: t.url }));
    const list = admin.concat(qtext ? await audius("/tracks/search?query=" + enc(qtext)) : await audius("/tracks/trending?time=week" + (musicGenre === "All" ? "" : "&genre=" + enc(musicGenre))));
    const box = document.getElementById("tracks");
    if (!box) return;
    box.innerHTML = list.length ? list.map((t, i) =>
      '<button class="track" data-f data-t="' + i + '"><span class="tc">' + (t.cover ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(t.cover) + '">' : ic("note")) + "</span>" +
      '<span class="tt"><b>' + esc(t.title) + "</b><small>" + esc(t.artist) + "</small></span><span class=\"tp\">" + ic("play") + "</span></button>").join("") : '<p class="empty">No songs found.</p>';
    box.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => { queue = list; playTrack(Number(b.dataset.t)); }));
  }
  function playTrack(i) {
    if (!queue[i]) return;
    qi = i;
    const t = queue[i];
    audio.src = t.url;
    audio.play().catch(() => {});
    mbar.hidden = false;
    document.getElementById("mTitle").textContent = t.title;
    document.getElementById("mArtist").textContent = t.artist;
    document.getElementById("mCover").src = t.cover || "/assets/logo.png";
    document.body.classList.add("has-mbar");
  }
  document.getElementById("mPrev").onclick = () => playTrack(qi - 1);
  document.getElementById("mNext").onclick = () => playTrack(qi + 1);
  document.getElementById("mPlay").onclick = () => (audio.paused ? audio.play() : audio.pause());
  document.getElementById("mClose").onclick = () => { audio.pause(); mbar.hidden = true; document.body.classList.remove("has-mbar"); };
  audio.addEventListener("play", () => (document.getElementById("mPlay").innerHTML = ic("pause")));
  audio.addEventListener("pause", () => (document.getElementById("mPlay").innerHTML = ic("play")));
  audio.addEventListener("ended", () => playTrack(qi + 1));
  audio.addEventListener("timeupdate", () => { document.getElementById("mBar").style.width = (audio.duration ? (audio.currentTime / audio.duration) * 100 : 0) + "%"; });

  // ---------- Me ----------
  // ---------- Me (same layout as the app: profile, quick tiles, menu) ----------
  const AV_SHAPES = ["50%", "28%", "hex", "dia", "star", "leaf"];
  const profile = () => Object.assign({ name: "Movie fan", av: 4 }, store.get("cd_profile", {}));
  function avatarHtml(pr, size) {
    const sh = AV_SHAPES[pr.av] || "50%";
    const cls = /%/.test(sh) ? "" : " av-" + sh;
    return '<span class="avatar' + cls + '" style="--s:' + size + "px" + (/%/.test(sh) ? ";--r:" + sh : "") + '">' + esc((pr.name.trim()[0] || "M").toUpperCase()) + "</span>";
  }
  async function mePage(sub) {
    if (sub === "history") return historyPage();
    if (sub === "settings") return settingsPage();
    if (sub === "reminders") return remindersPage();
    if (sub === "about") return aboutPage();
    const cfg = await getConfig();
    const pr = profile();
    const st = settings();
    const hist = store.get("cd_continue", []);
    const links = [];
    if (cfg.community && cfg.community.enabled) {
      if (cfg.community.buttonUrl) links.push([cfg.community.buttonUrl, cfg.community.buttonText || "Telegram", "send"]);
      if (cfg.community.secondaryUrl) links.push([cfg.community.secondaryUrl, cfg.community.secondaryText || "Facebook", "people"]);
    } else if (cfg.social && cfg.social.telegramGroup) links.push([cfg.social.telegramGroup, "Telegram Group", "send"]);
    const row = (href, icon, title, sub, ext, badge) => '<a class="mrow" data-f href="' + esc(href) + '"' + (ext ? ' target="_blank" rel="noopener noreferrer"' : "") + '><span class="mic2">' + ic(icon) + "</span><span class=\"mtx\"><b>" + esc(title) + "</b><small>" + esc(sub) + "</small></span>" + (badge ? '<span class="mbadge">' + esc(badge) + "</span>" : "") + ic("arrowl", "chev") + "</a>";
    const nList = store.get("cd_list", []).length;
    view.innerHTML = '<div class="page me"><h1 class="metitle">Me</h1>' +
      '<div class="pcardx"><div class="pcard-av">' + avatarHtml(pr, 74) + '</div><div class="pcard-t"><b>' + esc(pr.name) + "</b><small>" + nList + " in My List · " + hist.length + ' watched</small></div><button class="gpill" id="editProfile" data-f>' + ic("pen") + "Edit</button></div>" +
      '<a class="mmusic" data-f href="#/music"><span class="mmi">' + ic("note") + '</span><span><b>Cinedor Music</b><small>Free songs · search · favourites</small></span></a>' +
      '<div class="mtiles">' +
      '<a class="mtile t1" data-f href="#/explore"><span class="aci">' + ic("compass") + "</span><b>Explore</b><small>Find anything</small></a>" +
      '<a class="mtile t2" data-f href="#/shorts"><span class="aci">' + ic("play") + "</span><b>Shorts</b><small>Quick clips</small></a>" +
      '<a class="mtile t3" data-f href="#/mylist"><span class="aci">' + ic("bookmark") + "</span><b>My List</b><small>" + nList + " saved</small></a>" +
      "</div>" +
      '<div class="menu">' +
      row("#/mylist", "bookmark", "Library", "My List (" + nList + ")") +
      row("#/me/history", "history", "Watch history", hist.length + " watched") +
      row("#/me/reminders", "bell", "Reminders", store.get("cd_remind", []).length + " coming soon") +
      (st.family ? "" : row("#/adult", "lock", "18+ Zone", "Locked with PIN · tap to open", false, "18+")) +
      row("#/feedback", "chat", "Feedback & help", "Report a problem or request a title") +
      row("#/ai", "ai", "Cinedor Ai", "Can't find a movie? Ask the AI") +
      row("#/me/settings", "gear", "Settings", "Player, subtitles & privacy") +
      row("#/me/about", "info", "About", "Cinedor · version & info") +
      "</div><div class=\"menu\">" +
      row("/app", "phone", "Get the App", "Android & TV · offline downloads") +
      row("/app#donate", "heart", "Support Cinedor", "Help keep it free") +
      links.filter(([u]) => safeUrl(u)).map(([u, l, i]) => row(safeUrl(u), i, l, "Join the Cinedor family", true)).join("") +
      "</div></div>";
    document.getElementById("editProfile").onclick = editProfile;
  }
  function editProfile() {
    const pr = profile();
    const box = document.createElement("div");
    box.className = "sheet";
    const draw = () => {
      box.innerHTML = '<div class="sheet-box" role="dialog" aria-label="Edit profile"><div class="sheet-head"><b>Edit profile</b><button class="pbtn" data-f data-x aria-label="Close">' + ic("close") + "</button></div>" +
        '<div class="pedit">' + avatarHtml(pr, 58) + '<label>Display name<input id="pName" data-f maxlength="24" value="' + esc(pr.name) + '"></label></div>' +
        '<h5>Choose an avatar</h5><div class="avs">' + AV_SHAPES.map((_, i) => '<button class="avb' + (i === pr.av ? " on" : "") + '" data-f data-av="' + i + '">' + avatarHtml(Object.assign({}, pr, { av: i }), 52) + "</button>").join("") + "</div>" +
        '<button class="btn play wide" data-f id="pSave">Save</button></div>';
      box.querySelector("[data-x]").onclick = () => box.remove();
      box.querySelectorAll("[data-av]").forEach((b) => (b.onclick = () => { pr.name = box.querySelector("#pName").value.trim() || pr.name; pr.av = Number(b.dataset.av); draw(); }));
      box.querySelector("#pSave").onclick = () => { pr.name = (box.querySelector("#pName").value.trim() || "Movie fan").slice(0, 24); store.set("cd_profile", pr); box.remove(); mePage(); };
    };
    draw();
    box.addEventListener("click", (e) => { if (e.target === box) box.remove(); });
    document.body.appendChild(box);
    box.querySelector("#pName").focus();
  }
  function subHead(title, extra) {
    return '<div class="subhead"><a class="pbtn" data-f href="#/me" aria-label="Back">' + ic("arrowl") + "</a><h1>" + esc(title) + "</h1>" + (extra || "") + "</div>";
  }
  function historyPage() {
    const hist = store.get("cd_continue", []);
    const pos = store.get("cd_pos", {});
    view.innerHTML = '<div class="page">' + subHead("Watch history", hist.length ? '<button class="chip danger" id="clearHist" data-f>' + ic("trash") + "Clear all</button>" : "") +
      (hist.length ? '<div class="hlist">' + hist.map((it, i) => {
        const p = Object.keys(pos).filter((k) => k.indexOf(it.src + ":" + it.id + ":") === 0).map((k) => pos[k]).sort((a, b) => b - a)[0] || 0;
        return '<div class="hrow"><a class="hpic" data-f href="' + linkOf(it) + '">' + (it.poster ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") + '</a><a class="htx" href="' + linkOf(it) + '"><b>' + esc(cleanName(it.title)) + "</b><small>" + esc([it.year, it.kind === "series" ? "Series" : it.kind === "anime" ? "Anime" : "Movie", p ? "Stopped at " + fmt(p) : ""].filter(Boolean).join(" · ")) + '</small></a><a class="chip" data-f href="' + linkOf(it) + '&play=1">' + ic("play") + 'Resume</a><button class="pbtn" data-f data-rm="' + i + '" aria-label="Remove">' + ic("close") + "</button></div>";
      }).join("") + "</div>"
        : '<div class="emptybox">' + ic("history") + "<b>No Watch History Yet</b><small>Start playing anything and your progress is saved here.</small></div>") + "</div>";
    const ch = document.getElementById("clearHist");
    if (ch) ch.onclick = () => { if (confirm("Clear watch history?")) { store.set("cd_continue", []); store.set("cd_pos", {}); historyPage(); } };
    view.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { const l = store.get("cd_continue", []); l.splice(Number(b.dataset.rm), 1); store.set("cd_continue", l); historyPage(); }));
  }
  function remindersPage() {
    const list = store.get("cd_remind", []);
    const t = today();
    view.innerHTML = '<div class="page">' + subHead("Reminders") +
      (list.length ? '<div class="hlist">' + list.map((it, i) => '<div class="hrow"><a class="hpic" data-f href="' + linkOf(it) + '">' + (it.poster ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") + '</a><a class="htx" href="' + linkOf(it) + '"><b>' + esc(cleanName(it.title)) + "</b><small>" + (it.release && it.release <= t ? "Out now · tap to watch" : "Coming " + esc(it.release || it.year || "soon")) + '</small></a><button class="pbtn" data-f data-rm="' + i + '" aria-label="Remove">' + ic("close") + "</button></div>").join("") + "</div>"
        : '<div class="emptybox">' + ic("bell") + "<b>No Release Reminders</b><small>Open a Coming Soon title and tap “Remind me”.</small></div>") + "</div>";
    view.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { const l = store.get("cd_remind", []); l.splice(Number(b.dataset.rm), 1); store.set("cd_remind", l); remindersPage(); }));
  }
  function settingsPage() {
    const st = settings();
    const seg = (key, opts) => '<div class="seg" data-key="' + key + '">' + opts.map(([v, l]) => '<button class="' + (String(st[key]) === String(v) ? "on" : "") + '" data-f data-v="' + esc(String(v)) + '">' + esc(l) + "</button>").join("") + "</div>";
    const tog = (key, title, sub) => '<label class="srow"><span><b>' + esc(title) + "</b><small>" + esc(sub) + '</small></span><input type="checkbox" class="sw" data-f data-key="' + key + '"' + (st[key] ? " checked" : "") + "></label>";
    const blk = (title, sub, ctl) => '<div class="srow col"><span><b>' + esc(title) + "</b><small>" + esc(sub) + "</small></span>" + ctl + "</div>";
    view.innerHTML = '<div class="page settings">' + subHead("Settings") +
      "<h5>Player</h5><div class=\"menu\">" +
      tog("autoNext", "Play next episode", "Starts the next episode when one ends") +
      tog("hold2x", "Hold for 2× speed", "Press and hold the video to play at 2× speed") +
      blk("Double-tap skip", "Seconds to jump when you double-tap a side", seg("skip", [[5, "5s"], [10, "10s"], [30, "30s"]])) +
      blk("Preferred language", "Plays this audio first when a title has it", seg("lang", [["Any", "Any"], ["Hindi", "Hindi"], ["Bangla", "Bangla"], ["English", "English"], ["Tamil", "Tamil"]])) +
      "</div><h5>Subtitles</h5><div class=\"menu\">" +
      blk("Subtitle language", "Turned on by itself when available", seg("sub", [["Off", "Off"], ["English", "English"], ["Bengali", "Bangla"], ["Hindi", "Hindi"], ["Arabic", "Arabic"]])) +
      blk("Subtitle size", "How big subtitles look on the video", seg("subSize", [["S", "S"], ["M", "M"], ["L", "L"], ["XL", "XL"]])) +
      tog("subBg", "Subtitle background", "Dark box behind subtitles for easier reading") +
      "</div><h5>Privacy</h5><div class=\"menu\">" +
      tog("family", "Family-Safe Mode", "Hides the 18+ Zone on this device") +
      '<button class="srow" data-f id="clrH"><span><b>Clear watch history</b><small>Remove Continue Watching and saved playback positions</small></span>' + ic("trash") + "</button>" +
      '<button class="srow" data-f id="rst"><span><b>Reset settings</b><small>Back to Cinedor’s defaults</small></span>' + ic("history") + "</button>" +
      "</div></div>";
    const save = (k, v) => { const cur = store.get("cd_settings", {}); cur[k] = v; store.set("cd_settings", cur); };
    view.querySelectorAll(".seg").forEach((g) => g.querySelectorAll("button").forEach((b) => (b.onclick = () => {
      const v = b.dataset.v;
      save(g.dataset.key, /^\d+$/.test(v) ? Number(v) : v);
      g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    })));
    view.querySelectorAll(".sw").forEach((c) => (c.onchange = () => save(c.dataset.key, c.checked)));
    document.getElementById("clrH").onclick = () => { if (confirm("Clear watch history?")) { store.set("cd_continue", []); store.set("cd_pos", {}); } };
    document.getElementById("rst").onclick = () => { if (confirm("Reset settings?")) { store.set("cd_settings", {}); settingsPage(); } };
  }
  async function aboutPage() {
    const cfg = await getConfig();
    view.innerHTML = '<div class="page about">' + subHead("About") +
      '<div class="aboutbox"><img src="/assets/logo.png" alt="" width="84" height="84"><h2>Cinedor</h2><p class="note">Movies, series, anime, K-Drama, C-Drama, live TV and music, free. Same catalog as the Cinedor app.</p>' +
      '<div class="chips"><a class="chip" data-f href="/app">' + ic("phone") + 'Get the App</a><a class="chip" data-f href="#/feedback">' + ic("chat") + "Feedback</a></div>" +
      (cfg.latestVersion ? '<p class="note">Latest app version: ' + esc(String(cfg.latestVersion)) + "</p>" : "") +
      '<p class="note">Your list, history and settings stay on this device only.</p></div></div>';
  }

  // ---------- Cinedor Ai (describe a film in your own words) ----------
  const AI_URL = "https://fragrant-dust-19c9.khanbhai19u.workers.dev/ai";
  const aiChat = [];
  async function findTitles(q) {
    const [a, b] = await Promise.all([safe(s1("search", { q })), safe(getJson(S2 + "/search?q=" + enc(q)))]);
    return interleave(s1Items(a), s2Items(b));
  }
  function aiPage() {
    view.innerHTML = '<div class="page ai"><div class="subhead"><a class="pbtn" data-f href="#/me" aria-label="Back">' + ic("arrowl") + '</a><h1><span class="aimark">' + ic("ai") + "</span>Cinedor Ai</h1></div>" +
      '<div class="aichat" id="aiChat"></div>' +
      '<form class="aibar" id="aiForm"><input id="aiQ" data-f maxlength="600" autocomplete="off" placeholder="Describe a movie or series… (Bangla, Banglish or English)"><button class="pplay sm" data-f aria-label="Send">' + ic("send") + "</button></form></div>";
    const box = document.getElementById("aiChat");
    const draw = () => {
      box.innerHTML = (aiChat.length ? "" : '<div class="emptybox">' + ic("ai") + "<b>Can’t remember the name?</b><small>Tell Cinedor Ai what you remember: the story, an actor, a scene. It finds it in Cinedor.</small></div>") +
        aiChat.map((m) => '<div class="bub ' + (m.me ? "me" : "ai") + '">' + (m.wait ? '<span class="tdots"><i></i><i></i><i></i></span>' : esc(m.text)) +
          (m.items && m.items.length ? '<div class="aires">' + m.items.map((it) => cardHtml(it)).join("") + "</div>" : "") + "</div>").join("");
      box.scrollTop = box.scrollHeight;
      window.scrollTo(0, document.body.scrollHeight);
    };
    draw();
    document.getElementById("aiForm").onsubmit = async (e) => {
      e.preventDefault();
      const inp = document.getElementById("aiQ");
      const text = inp.value.trim();
      if (!text || aiChat.some((m) => m.wait)) return;
      inp.value = "";
      aiChat.push({ me: true, text });
      const wait = { wait: true };
      aiChat.push(wait);
      draw();
      let reply = "", items = [];
      try {
        const a = await fbToken();
        if (!a) throw new Error("Sign-in failed. Check your internet.");
        const hist = store.get("cd_continue", []).slice(0, 10).map((x) => cleanName(x.title)).join(", ");
        const msgs = [];
        if (hist) msgs.push({ role: "user", content: "(Background about me, not a question. Use it when I ask for suggestions or about my history.) I watched: " + hist }, { role: "assistant", content: "ঠিক আছে, আপনার দেখা মুভিগুলো মনে রাখলাম।" });
        aiChat.filter((m) => !m.wait).slice(-8).forEach((m) => msgs.push({ role: m.me ? "user" : "assistant", content: m.text }));
        const r = await fetch(AI_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + a.tok }, body: JSON.stringify({ messages: msgs }) });
        const j = await r.json().catch(() => ({}));
        if (!j.ok) throw new Error(j.error || "Cinedor Ai is busy. Try again.");
        reply = j.reply || "";
        const qs = [...new Set([].concat(j.titles || [], j.keywords || []).map((t) => String(t).replace(/\s*\(\d{4}\)\s*$/, "").trim()).filter((t) => t.length > 1))].slice(0, 6);
        const found = await Promise.all(qs.map((q) => findTitles(q).catch(() => [])));
        const seen = new Set();
        found.forEach((list, i) => {
          const nq = norm(qs[i]);
          const hit = list.find((it) => norm(it.title).indexOf(nq) >= 0 || nq.indexOf(norm(cleanName(it.title))) >= 0) || list[0];
          if (hit && !seen.has(hit.src + hit.id)) { seen.add(hit.src + hit.id); items.push(hit); }
        });
      } catch (err) { reply = String((err && err.message) || "Cinedor Ai is busy. Try again."); }
      const i = aiChat.indexOf(wait);
      if (i >= 0) aiChat.splice(i, 1, { text: reply || "Sorry, I couldn’t find it. Tell me a little more?", items });
      if (document.getElementById("aiChat")) draw();
    };
    document.getElementById("aiQ").focus();
  }

  // ---------- 18+ Zone (PIN) ----------
  async function sha(text) {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  function pinPad(title, sub, onDone) {
    view.innerHTML = '<div class="page pinpage"><h1>18+ Zone</h1><p class="note">' + esc(sub) + '</p><h3>' + esc(title) + '</h3>' +
      '<div class="pindots" id="dots"><i></i><i></i><i></i><i></i></div><div class="pinpad">' +
      ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k) => k ? '<button class="pk" data-f data-k="' + k + '"' + (k === "del" ? ' aria-label="Delete"' : "") + ">" + (k === "del" ? ic("back") : k) + "</button>" : "<span></span>").join("") +
      '</div><p class="pinmsg" id="pinMsg"></p></div>';
    let pin = "";
    const dots = () => document.querySelectorAll("#dots i").forEach((d, i) => d.classList.toggle("on", i < pin.length));
    const press = (k) => {
      if (k === "del") pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
      dots();
      if (pin.length === 4) { const v = pin; pin = ""; setTimeout(() => { dots(); onDone(v); }, 150); }
    };
    view.querySelectorAll(".pk").forEach((b) => (b.onclick = () => press(b.dataset.k)));
    const keys = (e) => { if (!document.querySelector(".pinpad")) return document.removeEventListener("keydown", keys); if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") { e.stopPropagation(); press("del"); } };
    document.addEventListener("keydown", keys, true);
  }
  function adultPage() {
    if (settings().family) { view.innerHTML = '<div class="page">' + subHead("18+ Zone") + '<div class="emptybox">' + ic("shield") + '<b>Family-Safe Mode is on</b><small>Turn it off in Me → Settings to open the 18+ Zone.</small></div></div>'; return; }
    const lock = store.get("cd_pin", null);
    const unlocked = (() => { try { return sessionStorage.getItem("cd_adult") === "1"; } catch (e) { return false; } })();
    if (unlocked && lock) return adultList();
    if (!lock) {
      pinPad("Set a 4-digit PIN", "Only for adults (18+). The PIN stays on this device.", (first) => {
        pinPad("Enter the PIN again", "Only for adults (18+). The PIN stays on this device.", async (again) => {
          if (again !== first) { adultPage(); return; }
          const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
          store.set("cd_pin", { salt, hash: await sha(salt + ":" + first) });
          try { sessionStorage.setItem("cd_adult", "1"); } catch (e) { /* ignore */ }
          adultList();
        });
      });
      return;
    }
    pinPad("Enter your PIN", "This section is locked.", async (v) => {
      // 5 wrong tries lock it for 30 seconds (like the app).
      const fail = store.get("cd_pin_fail", { n: 0, until: 0 });
      const m = document.getElementById("pinMsg");
      if (Date.now() < fail.until) { if (m) m.textContent = "Too many tries. Wait " + Math.ceil((fail.until - Date.now()) / 1000) + " seconds."; return; }
      if ((await sha(lock.salt + ":" + v)) === lock.hash) {
        store.set("cd_pin_fail", { n: 0, until: 0 });
        try { sessionStorage.setItem("cd_adult", "1"); } catch (e) { /* ignore */ }
        adultList();
      } else {
        fail.n++;
        if (fail.n >= 5) { fail.n = 0; fail.until = Date.now() + 30000; }
        store.set("cd_pin_fail", fail);
        if (m) m.textContent = fail.until > Date.now() ? "Too many tries. Wait 30 seconds." : "Wrong PIN. Try again.";
      }
    });
  }
  async function adultList() {
    view.innerHTML = '<div class="page"><h1>18+ Zone</h1><div class="grid" id="grid">' + Array.from({ length: 12 }, () => '<div class="card"><div class="pic skel"></div></div>').join("") + "</div></div>";
    const words = ["ullu", "kooku", "primeflix", "hot web series", "uncut web series", "hotshots", "primeshots", "besharams", "nuefliks", "voovi", "tadka prime", "atrangii", "bigshots", "neonx", "moodx", "jalva", "yessma", "erotic", "uncut", "adult"];
    const [a, b] = await Promise.all([
      Promise.all(words.map((q) => safe(s1("search", { q })))),
      Promise.all(["18+", "uncut", "ullu", "hot"].map((q) => safe(getJson(S2 + "/search?q=" + enc(q))))),
    ]);
    const lists = a.map((j) => s1Items(j, true).filter(isAdult)).concat(b.map((j) => s2Items(j, true).filter(isAdult)));
    const out = [];
    const seen = new Set();
    for (let i = 0; i < 40; i++) lists.forEach((l) => { const it = l[i]; if (it && !seen.has(it.src + it.id)) { seen.add(it.src + it.id); out.push(it); } });
    const grid = document.getElementById("grid");
    if (grid) grid.innerHTML = out.length ? out.map((it) => cardHtml(it)).join("") : '<p class="empty">Nothing here right now.</p>';
  }

  // ---------- Feedback (goes to the Admin panel, like the app) ----------
  async function fbToken() {
    const saved = store.get("cd_fb", {});
    if (saved.tok && Date.now() < saved.exp) return saved;
    const r = saved.refresh
      ? await fetch("https://securetoken.googleapis.com/v1/token?key=" + FB_KEY, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&refresh_token=" + enc(saved.refresh) })
      : await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + FB_KEY, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"returnSecureToken":true}' });
    if (!r.ok) { if (saved.refresh) store.set("cd_fb", {}); return null; }
    const j = await r.json();
    const out = { tok: j.idToken || j.id_token, refresh: j.refreshToken || j.refresh_token, uid: j.localId || j.user_id, exp: Date.now() + ((Number(j.expiresIn || j.expires_in) || 3600) - 120) * 1000 };
    store.set("cd_fb", out);
    return out;
  }
  const FB_TYPES = [["film", "Video not playing"], ["cc", "Subtitles"], ["download", "Download"], ["bug", "Website problem"], ["inbox", "Request a title"], ["bulb", "Idea"], ["pen", "Other"]];
  async function feedbackPage() {
    let type = FB_TYPES[0][1];
    view.innerHTML = '<div class="page fb"><h1>Feedback &amp; help</h1><p class="note">Tell us what went wrong or which title you want. The Cinedor team reads every message.</p>' +
      '<div class="chips" id="fbt">' + FB_TYPES.map(([icon, t], i) => '<button class="chip' + (i ? "" : " on") + '" data-f data-t="' + esc(t) + '">' + ic(icon) + esc(t) + "</button>").join("") + "</div>" +
      '<textarea id="fbm" data-f rows="5" maxlength="2000" placeholder="Write here… (title name, what happened)"></textarea>' +
      '<input id="fbc" data-f maxlength="200" placeholder="Email or Telegram (optional)">' +
      '<button class="btn play" id="fbs" data-f>Send</button><p class="note" id="fbmsg"></p>' +
      '<div class="sec"><h4>Your messages</h4><div id="mine"><p class="empty">Loading…</p></div></div></div>';
    view.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => { type = b.dataset.t; view.querySelectorAll("[data-t]").forEach((x) => x.classList.toggle("on", x === b)); }));
    const str = (v) => ({ stringValue: String(v) });
    document.getElementById("fbs").onclick = async () => {
      const msg = document.getElementById("fbm").value.trim();
      const out = document.getElementById("fbmsg");
      if (msg.length < 3) { out.textContent = "Please write a little more."; return; }
      out.textContent = "Sending…";
      const a = await fbToken().catch(() => null);
      const fields = { uid: str(a ? a.uid : ""), category: str(type), message: str(msg), contact: str(document.getElementById("fbc").value.trim()), status: str("open"), reply: str(""),
        device: str("Website · " + navigator.userAgent.slice(0, 120)), country: str((navigator.language || "").split("-")[1] || ""), appVersion: str("web"), createdAt: { timestampValue: new Date().toISOString() } };
      const r = a ? await fetch(FB_DOCS + "/feedback", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + a.tok }, body: JSON.stringify({ fields }) }).catch(() => null) : null;
      if (r && r.ok) { out.textContent = "Sent. Thank you!"; document.getElementById("fbm").value = ""; loadMine(); }
      else out.textContent = "Couldn’t send right now. Please try again.";
    };
    async function loadMine() {
      const box = document.getElementById("mine");
      const a = await fbToken().catch(() => null);
      if (!box) return;
      if (!a) { box.innerHTML = '<p class="empty">Nothing yet.</p>'; return; }
      const q = { structuredQuery: { from: [{ collectionId: "feedback" }], where: { fieldFilter: { field: { fieldPath: "uid" }, op: "EQUAL", value: { stringValue: a.uid } } }, limit: 50 } };
      const r = await fetch(FB_DOCS + ":runQuery", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + a.tok }, body: JSON.stringify(q) }).then((x) => x.json()).catch(() => []);
      const f = (d, k) => (d.fields && d.fields[k] && (d.fields[k].stringValue || d.fields[k].timestampValue)) || "";
      const items = (Array.isArray(r) ? r : []).map((x) => x.document).filter(Boolean).sort((x, y) => f(y, "createdAt").localeCompare(f(x, "createdAt")));
      box.innerHTML = items.length ? items.map((d) => '<div class="fbitem"><b>' + esc(f(d, "category")) + '</b> <span class="st ' + esc(f(d, "status")) + '">' + esc(f(d, "status") === "open" ? "Waiting" : f(d, "status")) + "</span><p>" + esc(f(d, "message")) + "</p>" +
        (f(d, "reply") ? '<p class="reply">' + ic("chat") + esc(f(d, "reply")) + "</p>" : "") + "</div>").join("") : '<p class="empty">Nothing yet.</p>';
    }
    loadMine();
  }

  // ---------- Live TV ----------
  const TV_LISTS = ["/tv/tv_channels.m3u", "/tv/tv_more.m3u", "/tv/tv_bdxi.m3u",
    "https://iptv-org.github.io/iptv/countries/bd.m3u", "https://iptv-org.github.io/iptv/countries/in.m3u"];
  const TV_GROUPS = [
    ["Kids", "kids kidz cartoon pogo nick duronto yay jungle green gold cbbc cbeebies jimjam baby"],
    ["Sports", "sport kabaddi khel dazn fifa mutv setanta ten gazi ptv sports t sports"],
    ["News", "news khabar samachar aaj tak ndtv times now republic tv9 ekhon dbc somoy jamuna independent ekattor channel 24 cnbc wion abp india today bloomberg sky news"],
    ["Music", "music 9xm mastiii beats gaane hits tunes sangeet mtv gaan zing jalwa tashan"],
    ["Movies", "movie cinema cineplex flix goldmines pitaara manoranjan anmol big magic"],
    ["Documentary", "discovery national geographic nat geo animal planet history travelxp docubay food"],
    ["Devotional", "iqra islam peace tv madani aastha bhakti sanskar god jesus church gurbani darshan"],
  ];
  function tvGroup(name, given) {
    const n = " " + name.toLowerCase() + " ";
    for (const [g, words] of TV_GROUPS) if (words.split(" ").some((w) => w.length > 2 && n.indexOf(w) >= 0)) return g;
    return /bangla|bd/i.test(given || "") ? "Bangla" : "Entertainment";
  }
  const tvKey = (name) => String(name || "").toLowerCase().replace(/\s*\(\d+p\)|\[[^\]]*\]/g, "").replace(/[^a-z0-9]/g, "");
  function parseM3u(text, origin) {
    const out = [];
    let cur = null;
    String(text || "").split(/\r?\n/).forEach((line) => {
      line = line.trim();
      if (line.indexOf("#EXTINF") === 0) {
        const attr = (k) => (line.match(new RegExp(k + '="([^"]*)"')) || [])[1] || "";
        const name = line.slice(line.lastIndexOf(",") + 1).replace(/\s*\(\d+p\)\s*|\s*\[[^\]]*\]\s*/g, " ").trim();
        cur = { name, logo: attr("tvg-logo"), group: attr("group-title"), country: origin, ref: "" };
      } else if (cur && line.indexOf("#EXTVLCOPT:http-referrer=") === 0) {
        cur.ref = line.split("=").slice(1).join("=");
      } else if (cur && /^https?:\/\//.test(line)) {
        cur.url = line;
        out.push(cur);
        cur = null;
      }
    });
    return out;
  }
  let tvCache = null;
  async function loadChannels() {
    if (tvCache) return tvCache;
    const texts = await Promise.all(TV_LISTS.map((u) => fetch(u).then((r) => (r.ok ? r.text() : "")).catch(() => "")));
    const cfg = await getConfig();
    if (cfg.tvPlaylistUrl && /^https?:/.test(cfg.tvPlaylistUrl)) texts.unshift(await fetch(cfg.tvPlaylistUrl).then((r) => r.text()).catch(() => ""));
    const raw = [];
    // Channels added in the Admin panel come first.
    (cfg.tvChannels || []).forEach((c) => {
      if (c && c.name && /^https?:/.test(c.url || "") && c.enabled !== false) raw.push({ name: c.name.trim(), url: c.url.trim(), logo: c.logo || "", group: c.group || "", ref: c.referer || "", admin: true });
    });
    texts.forEach((t, i) => raw.push(...parseM3u(t, i === texts.length - 1 ? "in" : "bd")));
    const overrides = {};
    (cfg.tvOverrides || []).forEach((o) => { const k = o.key || tvKey(o.orig); if (k) overrides[k] = o; });
    const byKey = new Map();
    raw.forEach((c) => {
      const k = tvKey(c.name);
      if (!k) return;
      const o = overrides[k];
      if (o && o.hidden) return;
      if (!byKey.has(k)) byKey.set(k, { key: k, name: (o && o.name) || c.name, logo: (o && o.logo) || c.logo, group: c.group, links: [], admin: !!c.admin });
      const ch = byKey.get(k);
      if (!ch.logo && c.logo) ch.logo = c.logo;
      if (o && o.url && !ch.links.some((l) => l.url === o.url)) ch.links.unshift({ url: o.url, ref: o.referer || "" });
      if (!ch.links.some((l) => l.url === c.url)) ch.links.push({ url: c.url, ref: c.ref });
    });
    tvCache = [...byKey.values()].map((c) => Object.assign(c, { kind: tvGroup(c.name, c.group) }));
    return tvCache;
  }

  async function tvPage() {
    // Same layout as the app's Live TV: logo header, channel search, groups, numbered cards with a heart.
    view.innerHTML = '<div class="page tvpage"><div class="tvhead"><img class="tvlogo" src="/assets/logo.png" alt="" width="66" height="66"><div class="tvht"><h1>Live TV</h1><small id="tvCount">Loading channels…</small></div><span class="livepill">LIVE</span></div>' +
      '<label class="tvsearch">' + ic("search") + '<input id="tvQ" data-f type="search" autocomplete="off" placeholder="চ্যানেল খুঁজুন…" aria-label="Find a channel"></label>' +
      '<div class="chips scrollx" id="tvGroups"></div><h2 class="tvh" id="tvH">সব চ্যানেল</h2><div class="tvgrid" id="tvGrid">' +
      Array.from({ length: 9 }, () => '<div class="tvcard skel"></div>').join("") + "</div></div>";
    const all = await loadChannels();
    const favs = () => store.get("cd_tvfav", []);
    const cnt = document.getElementById("tvCount");
    if (cnt) cnt.textContent = all.length + " চ্যানেল";
    const groups = ["All"].concat(favs().length ? ["Favourites"] : [], ["Bangla", "News", "Sports", "Entertainment", "Movies", "Music", "Kids", "Documentary", "Devotional"].filter((g) => all.some((c) => c.kind === g)));
    let pick = "All";
    let term = "";
    const draw = () => {
      const f = favs();
      const list = all.filter((c) => (pick === "All" || (pick === "Favourites" ? f.indexOf(c.key) >= 0 : c.kind === pick)) && (!term || norm(c.name).indexOf(term) >= 0));
      const grid = document.getElementById("tvGrid");
      if (!grid) return;
      document.getElementById("tvH").textContent = pick === "All" ? "সব চ্যানেল" : pick;
      grid.innerHTML = list.length ? list.slice(0, 600).map((c) =>
        '<div class="tvcard" role="button" tabindex="0" data-f data-ch="' + esc(c.key) + '">' +
        '<div class="tvlogo2"><span class="tvno"><i></i>' + (all.indexOf(c) + 1) + '</span><button class="tvfav' + (f.indexOf(c.key) >= 0 ? " on" : "") + '" data-fav="' + esc(c.key) + '" aria-label="Favourite">' + ic(f.indexOf(c.key) >= 0 ? "heart" : "hearto") + "</button>" +
        (c.logo ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(c.logo) + '">' : '<i class="ini">' + esc(c.name.slice(0, 2).toUpperCase()) + "</i>") + "</div>" +
        "<b>" + esc(c.name) + "</b><small>" + esc(/\b(4k|uhd)\b/i.test(c.name) ? "4K" : /\bhd\b/i.test(c.name) ? "HD" : c.kind || "Live") + "</small></div>").join("") : '<p class="empty">No channels found.</p>';
      grid.querySelectorAll("[data-ch]").forEach((b) => {
        const go = () => playLive(all.find((c) => c.key === b.dataset.ch));
        b.onclick = (e) => { if (!e.target.closest(".tvfav")) go(); };
        b.onkeydown = (e) => { if (e.key === "Enter") go(); };
      });
      grid.querySelectorAll("[data-fav]").forEach((b) => (b.onclick = (e) => {
        e.stopPropagation();
        const l = favs(); const k = b.dataset.fav; const i = l.indexOf(k);
        if (i >= 0) l.splice(i, 1); else l.unshift(k);
        store.set("cd_tvfav", l.slice(0, 200));
        b.classList.toggle("on", i < 0); b.innerHTML = ic(i < 0 ? "heart" : "hearto");
      }));
      document.getElementById("tvGroups").innerHTML = groups.map((g) => '<button class="gpill' + (g === pick ? " on" : "") + '" data-f data-g="' + g + '">' + g + "</button>").join("");
      document.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => { pick = b.dataset.g; draw(); }));
    };
    let t = null;
    document.getElementById("tvQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { term = norm(e.target.value); draw(); }, 150); };
    draw();
  }

  function playLive(ch) {
    if (!ch) return;
    openPlayer("LIVE · " + ch.name);
    setSubs([]);
    // http links can't play on an https page: those always go through the relay.
    const options = ch.links.map((l, i) => ({ url: l.url, ref: l.ref, label: "Link " + (i + 1), hls: true, mustRelay: l.url.indexOf("http://") === 0 }));
    playing = { key: "live:" + ch.key, options, live: true };
    pQuality.innerHTML = options.map((o, i) => '<option value="' + i + '">' + esc(o.label) + "</option>").join("");
    pQuality.value = "0";
    load(options[0], 0, 0);
  }

  // ---------- detail ----------
  let current = null; // { item, seasons:[{se, eps:[n]}], se, ep, versions }

  async function detailPage(src, id, qs) {
    view.innerHTML = '<div class="detail"><div class="dwrap"><div class="dposter skel"></div><div class="dinfo"><h1>&nbsp;</h1></div></div></div>';
    let d = null;
    if (src === "s1") d = await s1Detail(id, qs.get("p") || "", qs.get("n") || "");
    else {
      d = await s2Detail(id);
      // Server 2 gives titles a new address now and then: find it again by its name.
      if ((!d || (!d.streams.length && !d.seasons.length)) && qs.get("n")) {
        const name = qs.get("n");
        const r = await getJson(S2 + "/search?q=" + enc(name.replace(/\s*[\[(].*$/, "")));
        const hit = s2Items(r).find((x) => norm(x.title) === norm(name)) || s2Items(r).find((x) => norm(x.title).indexOf(norm(name.replace(/\s*[\[(].*$/, ""))) === 0);
        if (hit && hit.path !== id) d = (await s2Detail(hit.path)) || d;
      }
    }
    if (!d) { view.innerHTML = '<div class="page"><p class="empty">This title couldn’t be loaded. Please try again.</p></div>'; return; }
    current = d;
    renderDetail();
    if (d.item.src === "s2") loadVersions(d);
    if (qs.get("play") === "1") play(d.se, d.ep);
  }

  async function s1Detail(id, path, name) {
    const j = await s1("details", { subjectId: id, detailPath: path, title: name });
    const data = j && j.data;
    if (!data) return null;
    const s = data.subject || {};
    const item = s1Item(s) || { src: "s1", id, path, title: name, poster: "" };
    item.path = item.path || path;
    const seasons = ((data.resource && data.resource.seasons) || [])
      .map((x) => {
        const n = Number(x.se || 0);
        const all = String(x.allEp || "").split(",").map(Number).filter((v) => v > 0);
        const eps = all.length ? all : Array.from({ length: Number(x.maxEp || 0) }, (_, i) => i + 1);
        return { se: n, eps };
      })
      .filter((x) => x.se > 0 && x.eps.length)
      .sort((a, b) => a.se - b.se);
    const cast = (data.stars || s.stars || data.cast || []).filter((c) => c && c.name).slice(0, 20)
      .map((c) => ({ name: c.name, role: c.character || c.role || "", pic: imgOf(c.avatarUrl) || imgOf(c.avatar) || "" }));
    const dubs = (data.dubs || s.dubs || (data.resource && data.resource.dubs) || [])
      .filter((x) => x && typeof x === "object" && (x.subjectId || x.id))
      .map((x) => ({ id: String(x.subjectId || x.id), path: x.detailPath || "", name: x.lanName || x.language || x.name || "" }))
      .filter((x) => x.name);
    const tr = (s.trailer || data.trailer || {}).videoAddress || {};
    return { item, synopsis: s.description || "", genre: s.genre || "", seasons, cast, dubs, trailer: tr.url || "", se: seasons.length ? seasons[0].se : 0, ep: seasons.length ? seasons[0].eps[0] : 0 };
  }

  async function s2Detail(path) {
    const j = await getJson(S2 + "/detail?path=" + enc(path), 20000);
    if (!j || j.error) return null;
    const item = s2Item({ title: j.title, path, poster: j.poster }) || { src: "s2", id: path, path, title: j.title || "" };
    const bySe = new Map();
    const epStreams = new Map();
    (j.episodes || []).forEach((e) => {
      const se = Math.max(1, Number(e.season || 1));
      const ep = Number(e.episode || 0);
      if (ep <= 0) return;
      if (!bySe.has(se)) bySe.set(se, new Set());
      bySe.get(se).add(ep);
      if (e.streams && e.streams.length) epStreams.set(se + ":" + ep, e.streams);
    });
    let seasons = [...bySe.entries()].map(([se, set]) => ({ se, eps: [...set].sort((a, b) => a - b) })).sort((a, b) => a.se - b.se);
    // A film is sent as one "episode": treat it as a film (its MP4 links join the film's own).
    let streams = j.streams || [];
    if (item.kind === "movie" && seasons.length === 1 && seasons[0].eps.length === 1) {
      const one = epStreams.get(seasons[0].se + ":" + seasons[0].eps[0]) || [];
      const seen = new Set(streams.map((x) => x.url));
      streams = streams.concat(one.filter((x) => x && x.url && !seen.has(x.url)));
      seasons = [];
    }
    return {
      item, synopsis: String(j.synopsis || "").replace(/^download\s+/i, ""), seasons, referer: (j.referer || "").replace(/\/$/, "") + "/",
      streams, epStreams,
      se: seasons.length ? seasons[0].se : 0, ep: seasons.length ? seasons[0].eps[0] : 0,
    };
  }

  /** Other language versions of the same title on Server 2 ("… [Hindi]", "… [Tamil]"). */
  async function loadVersions(d) {
    const base = d.item.title.replace(/\s*[\[(].*$/, "").trim();
    if (base.length < 2) return;
    const r = await getJson(S2 + "/search?q=" + enc(base));
    const vs = s2Items(r).filter((x) => x.path !== d.item.path && norm(x.title.replace(/\s*[\[(].*$/, "")) === norm(base));
    d.versions = vs;
    if (current !== d || !vs.length) return;
    const el = document.getElementById("versions");
    if (el) el.innerHTML = '<h4>Other versions</h4><div class="chips">' +
      vs.slice(0, 12).map((v) => '<a class="chip" data-f href="' + linkOf(v) + '">' + esc([cleanName(v.title), tagOf(v.title)].filter(Boolean).join(" · ").slice(0, 48)) + "</a>").join("") + "</div>";
  }

  /** More like this, comments and (for anime) AniList info. Loaded once per title. */
  async function loadExtras(d) {
    const it = d.item;
    if (!d.extras) {
      d.extras = (async () => {
        const out = { related: [], comments: [], ani: null };
        const jobs = [];
        if (it.src === "s1") {
          jobs.push(safe(s1("related", { subjectId: it.id })).then((j) => { out.related = s1Items(j).filter((x) => x.id !== it.id); }));
          jobs.push(safe(s1("comments", { subjectId: it.id })).then((j) => {
            const list = (j && j.data && (j.data.items || j.data.list || j.data.posts)) || [];
            out.comments = (Array.isArray(list) ? list : []).map((c) => ({
              text: c.content || c.text || "", who: (c.user && (c.user.nickname || c.user.name)) || c.nickname || "Cinedor viewer",
              pic: (c.user && imgOf(c.user.avatar || c.user.avatarUrl)) || "", likes: c.likeCount || c.likes || 0,
            })).filter((c) => c.text && c.text.length < 400 && !spam(c.text + " " + c.who)).slice(0, 15);
          }));
        } else {
          jobs.push(safe(getJson(S2 + "/search?q=" + enc(cleanName(it.title).split(" ").slice(0, 2).join(" ")))).then((j) => { out.related = s2Items(j).filter((x) => x.path !== it.path); }));
        }
        if (it.kind === "anime" || /anime|animation/i.test(d.genre || "")) jobs.push(aniInfo(cleanName(it.title)).then((a) => { out.ani = a; }));
        await Promise.all(jobs);
        return out;
      })();
    }
    const x = await d.extras;
    if (current !== d) return;
    const rel = document.getElementById("related");
    if (rel) rel.innerHTML = x.related.length ? '<div class="grid">' + x.related.slice(0, 24).map((it) => cardHtml(it)).join("") + "</div>" : '<p class="empty">No similar titles listed yet.</p>';
    const com = document.getElementById("comments");
    if (com && x.comments.length) com.innerHTML = "<h4>Comments · " + x.comments.length + "</h4>" + x.comments.map((c) =>
      '<div class="cmt"><span class="ph">' + (c.pic ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(c.pic) + '">' : esc(c.who.slice(0, 1))) + "</span><div><b>" + esc(c.who) + "</b>" + (c.likes ? " <small>" + ic("heart") + c.likes + "</small>" : "") + "<p>" + esc(c.text) + "</p></div></div>").join("");
    const an = document.getElementById("anilist");
    if (an && x.ani) {
      const a = x.ani;
      an.innerHTML = '<h4>AniList</h4><div class="chips">' + [a.averageScore && "Score " + (a.averageScore / 10).toFixed(1), a.status && a.status.replace(/_/g, " ").toLowerCase(),
        a.episodes && a.episodes + " episodes", a.nextAiringEpisode && "Ep " + a.nextAiringEpisode.episode + " in " + Math.floor(a.nextAiringEpisode.timeUntilAiring / 86400) + "d " + Math.floor((a.nextAiringEpisode.timeUntilAiring % 86400) / 3600) + "h",
        a.studios && a.studios.nodes && a.studios.nodes[0] && a.studios.nodes[0].name].filter(Boolean).map((t) => '<span class="chip">' + esc(t) + "</span>").join("") + "</div>";
    }
  }
  // Comments with ads, phone numbers, links or 18+ words are left out.
  const spam = (t) => /\d{7,}|whats\s*app|telegram|crypto|usdt|paypal|premium|http|www\.|@|\bdm\b|\bsex|escort|fund|loan|hack|price|\$\d/i.test(t) || isAdult({ title: t }) ||
    /[^aeiou\s\d]{8,}/i.test(t);
  async function aniInfo(title) {
    try {
      const q = "query($s:String){Media(search:$s,type:ANIME){averageScore status episodes nextAiringEpisode{episode timeUntilAiring} studios(isMain:true){nodes{name}}}}";
      const r = await fetch("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query: q, variables: { s: title } }) });
      const j = await r.json();
      return (j && j.data && j.data.Media) || null;
    } catch (e) { return null; }
  }

  /** Other audio versions of this title (Server 1 dubs, Server 2 language copies). */
  function langList(d) {
    const it = d.item;
    if (it.src === "s1") return (d.dubs || []).map((x) => ({ name: x.name, on: x.id === it.id, href: "#/t/s1/" + enc(x.id) + "?p=" + enc(x.path) + "&n=" + enc(it.title) }));
    const vs = d.versions || [];
    return vs.length ? [{ name: tagOf(it.title) || "This version", on: true, href: "" }].concat(vs.slice(0, 12).map((v) => ({ name: tagOf(v.title) || cleanName(v.title), on: false, href: "#/t/s2/" + enc(v.path) + "?n=" + enc(v.title) }))) : [];
  }
  function renderDetail() {
    const d = current;
    const it = d.item;
    const inList = store.get("cd_list", []).some((x) => x.src === it.src && x.id === it.id);
    const cur = d.seasons.find((s) => s.se === d.se);
    const langs = langList(d);
    // Keep a playing video alive while the page redraws.
    const playingHere = !player.hidden && player.classList.contains("inline");
    if (playingHere) document.body.insertBefore(player, document.getElementById("mbar"));
    const act = (key, icon, label, on, primary) =>
      '<button class="act' + (on ? " on" : "") + (primary ? " primary" : "") + '" data-f data-act="' + key + '"><span class="aci">' + ic(icon) + "</span><span>" + label + "</span></button>";
    const acts = [
      act("dl", "download", "Download", false, true),
      act("list", inList ? "check" : "list", "My List", inList),
      act("share", "share", "Share"),
      langs.length > 1 ? act("audio", "lang", "Language", d.panel === "audio") : "",
      act("sub", "cc", "Subtitle"),
      act("quality", "hq", "Quality"),
      cur ? act("ep", "list", "Episode", d.panel === "ep") : "",
      d.seasons.length > 1 ? act("season", "season", "Season", d.panel === "season") : "",
      d.trailer ? act("trailer", "film", "Trailer") : "",
      it.release && it.release > today() ? act("remind", "calendar", remindOn(it) ? "Reminder on" : "Remind me", remindOn(it)) : "",
    ].join("");
    let panel = "";
    if (d.panel === "audio") panel = "<h5>Language</h5><div class=\"chips\">" + langs.map((x) => x.href ? '<a class="gpill' + (x.on ? " on" : "") + '" data-f href="' + esc(x.href) + '">' + esc(x.name) + "</a>" : '<span class="gpill on">' + esc(x.name) + "</span>").join("") + "</div>";
    if (d.panel === "season") panel = "<h5>Season</h5><div class=\"chips\">" + d.seasons.map((x) => '<button class="gpill' + (x.se === d.se ? " on" : "") + '" data-se="' + x.se + '" data-f>Season ' + x.se + "</button>").join("") + "</div>";
    if (d.panel === "ep" && cur) panel = "<h5>Season " + d.se + " · " + cur.eps.length + " episodes</h5><div class=\"eps\">" + cur.eps.map((e) => '<button class="epn' + (e === d.ep ? " on" : "") + '" data-ep="' + e + '" data-f>' + String(e).padStart(2, "0") + "</button>").join("") + "</div>";
    const tab = d.tab || "for";
    const chips = [d.seasons.length ? d.seasons.length + (d.seasons.length > 1 ? " Seasons" : " Season") : "", it.year, it.kind === "anime" ? "Anime" : it.kind === "series" ? "" : "Movie", it.rating && "IMDb " + it.rating].filter(Boolean);
    view.innerHTML =
      '<div class="detail">' +
      '<div class="dframe" id="dframe">' + (it.backdrop || it.poster ? '<img referrerpolicy="no-referrer" alt="" src="' + esc(it.backdrop || it.poster) + '">' : "") +
      '<div class="dfov"><div class="dftop"><button class="pbtn pback" id="dBack" data-f aria-label="Back">' + ic("arrowl") + '</button><span class="dft">' + esc(it.title) + "</span></div>" +
      '<button class="pplay dfplay" id="playBtn" data-f aria-label="Play">' + ic("play") + "</button>" +
      (d.seasons.length ? '<span class="dfep">S' + d.se + " · E" + d.ep + "</span>" : "") + "</div></div>" +
      '<div class="dbody">' +
      '<div class="dtop"><div class="dposter">' + (it.poster ? '<img referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") + "</div>" +
      '<div class="dinfo"><h1>' + esc(it.title) + "</h1>" +
      (chips.length ? '<div class="dchips">' + chips.map((m) => '<span class="dtag">' + esc(m) + "</span>").join("") + "</div>" : "") +
      (d.genre ? '<div class="genres">' + esc(String(d.genre).split(",").map((g) => g.trim()).filter(Boolean).join(" · ")) + "</div>" : "") +
      "</div></div>" +
      (d.synopsis ? '<p class="syn" id="syn">' + esc(d.synopsis) + '</p><button class="showmore" id="synMore" data-f>Show more</button>' : "") +
      '<div class="acts">' + acts + "</div>" +
      (panel ? '<div class="apanel">' + panel + "</div>" : "") +
      "</div>" +
      '<div class="sec" id="versions"></div><div class="sec" id="anilist"></div>' +
      '<div class="dtabs"><button class="dtab' + (tab === "for" ? " on" : "") + '" data-tabk="for" data-f>For you</button>' +
      (d.cast && d.cast.length ? '<button class="dtab' + (tab === "cast" ? " on" : "") + '" data-tabk="cast" data-f>Cast</button>' : "") +
      '<button class="dtab' + (tab === "com" ? " on" : "") + '" data-tabk="com" data-f>Comments</button></div>' +
      '<div class="dpane" id="related"' + (tab === "for" ? "" : " hidden") + '><p class="empty">Loading…</p></div>' +
      (d.cast && d.cast.length ? '<div class="dpane"' + (tab === "cast" ? "" : " hidden") + ' id="castPane"><div class="cast">' + d.cast.map((c) =>
        '<a class="person" data-f href="#/search/' + enc(c.name) + '"><span class="ph">' + (c.pic ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(c.pic) + '">' : esc(c.name.slice(0, 1))) + "</span><b>" + esc(c.name) + "</b><small>" + esc(c.role) + "</small></a>").join("") + "</div></div>" : "") +
      '<div class="dpane" id="comments"' + (tab === "com" ? "" : " hidden") + '><p class="empty">No comments yet.</p></div>' +
      "</div>";
    if (playingHere) { const f = document.getElementById("dframe"); f.appendChild(player); f.classList.add("playing"); }
    view.querySelectorAll("[data-tabk]").forEach((b) => (b.onclick = () => { d.tab = b.dataset.tabk; view.querySelectorAll("[data-tabk]").forEach((x) => x.classList.toggle("on", x === b));
      const show = { for: "related", cast: "castPane", com: "comments" }[d.tab];
      ["related", "castPane", "comments"].forEach((id) => { const el = document.getElementById(id); if (el) el.hidden = id !== show; }); }));
    document.getElementById("dBack").onclick = () => { if (history.length > 1) history.back(); else location.hash = "#/"; };
    const sm = document.getElementById("synMore");
    if (sm) sm.onclick = () => { const x = document.getElementById("syn"); x.classList.toggle("open"); sm.textContent = x.classList.contains("open") ? "Show less" : "Show more"; };
    const whenPlaying = async (fn) => { if (player.hidden || !playing || playing.trailer) await play(d.se, d.ep); fn(); };
    const on = (k, fn) => { const b = view.querySelector('[data-act="' + k + '"]'); if (b) b.onclick = fn; };
    const toggle = (k) => () => { d.panel = d.panel === k ? "" : k; renderDetail(); };
    on("audio", toggle("audio"));
    on("season", toggle("season"));
    on("ep", toggle("ep"));
    document.getElementById("playBtn").onclick = () => play(d.se, d.ep);
    on("trailer", () => {
      openPlayer(it.title + " · Trailer");
      playing = { key: "trailer", options: [{ url: d.trailer, ref: S1_REFERER, label: "Trailer" }], trailer: true };
      pQuality.innerHTML = '<option value="0">Trailer</option>';
      setSubs([]);
      load(playing.options[0], 0, 9);
    });
    on("share", async () => {
      const url = location.href;
      try { if (navigator.share) await navigator.share({ title: it.title, url }); else { await navigator.clipboard.writeText(url); view.querySelector('[data-act="share"] span:last-child').textContent = "Copied"; } } catch (e) { /* cancelled */ }
    });
    loadExtras(d);
    on("dl", () => openDownloads(d.se, d.ep));
    on("sub", () => whenPlaying(() => pickFrom(pSub, "Subtitles")));
    on("quality", () => whenPlaying(() => { if (pQuality.options.length) pickFrom(pQuality, "Video quality"); }));
    on("remind", () => { toggleRemind(it); renderDetail(); });
    on("list", () => {
      const list = store.get("cd_list", []).filter((x) => !(x.src === it.src && x.id === it.id));
      if (!inList) list.unshift(it);
      store.set("cd_list", list.slice(0, 200));
      renderDetail();
    });
    view.querySelectorAll("[data-se]").forEach((b) => (b.onclick = () => {
      const s = d.seasons.find((x) => x.se === Number(b.dataset.se));
      d.se = s.se; d.ep = s.eps[0]; d.panel = "ep"; renderDetail();
    }));
    view.querySelectorAll("[data-ep]").forEach((b) => (b.onclick = () => { d.ep = Number(b.dataset.ep); play(d.se, d.ep); }));
  }

  // ---------- player ----------
  const player = document.getElementById("player");
  const video = document.getElementById("video");
  const pTitle = document.getElementById("pTitle");
  const pQuality = document.getElementById("pQuality");
  const pMsg = document.getElementById("pMsg");
  let hls = null;
  let playing = null; // { key, options, item, se, ep }

  const relay = (url, ref) => S2 + "/stream?url=" + enc(url) + "&ref=" + enc(ref || "");
  const qNum = (q) => { const m = String(q || "").match(/(\d{3,4})/); return m ? Number(m[1]) : /4k|uhd/i.test(q) ? 2160 : /auto/i.test(q) ? 9999 : 0; };

  async function streamOptions(d, se, ep) {
    if (d.item.src === "s1") {
      const j = await s1("stream", { subjectId: d.item.id, detailPath: d.item.path, se, ep });
      const data = (j && j.data) || {};
      const ref = (data.headers && data.headers.Referer) || S1_REFERER;
      const opts = (data.streams || []).filter((s) => s && s.url).map((s) => ({
        url: s.url, ref, id: s.id || "", direct: true,
        label: (s.resolutions ? s.resolutions + "p" : s.quality || "HD"),
        hls: /m3u8/i.test(s.url) || /hls/i.test(s.format || ""),
      }));
      let caps = data.captions || [];
      const sid = (opts.find((o) => o.id) || {}).id;
      if (!caps.length && sid) { const c = await safe(s1("caption", { id: sid, subjectId: d.item.id, detailPath: d.item.path })); caps = (c && c.data && c.data.captions) || []; }
      const seenCap = new Set();
      opts.captions = caps.filter((c) => c && c.url && !seenCap.has(c.url) && seenCap.add(c.url))
        .map((c) => ({ url: c.url, label: c.lanName || c.label || c.lan || "Subtitle" }));
      return opts;
    }
    const raw = d.seasons.length ? d.epStreams.get(se + ":" + ep) || [] : d.streams;
    let list = raw;
    if (!list.length && d.seasons.length) {
      const again = await s2Detail(d.item.path);
      list = (again && again.epStreams.get(se + ":" + ep)) || [];
    }
    // Every file size Server 2 has (1080p, 720p, 480p…) for the quality menu and downloads.
    const qj = await getJson(S2 + "/qualities?path=" + enc(d.item.path) + (d.seasons.length ? "&season=" + se + "&ep=" + ep : ""), 20000);
    const more = (qj && qj.streams) || [];
    const seen = new Set();
    return list.concat(more).filter((s) => s && s.url && !seen.has(s.url) && seen.add(s.url)).map((s) => ({
      url: s.url, ref: d.referer, label: s.quality || (s.type === "hls" ? "Auto" : "HD"),
      hls: s.type === "hls" || /m3u8|\/m\//.test(s.url),
    }));
  }

  async function play(se, ep) {
    const d = current;
    const it = d.item;
    // Preferred audio language (Me → Settings): open that dub instead, once per title.
    const want = settings().lang;
    if (want && want !== "Any" && it.src === "s1" && d.dubs && d.dubs.length > 1 && !d.langTried) {
      d.langTried = true;
      const has = (x) => new RegExp(want === "Bangla" ? "bangla|bengali" : want, "i").test(x.name || "");
      const mine = d.dubs.find((x) => x.id === it.id);
      const pick = d.dubs.find(has);
      if (pick && pick.id !== it.id && !(mine && has(mine))) { location.hash = "#/t/s1/" + enc(pick.id) + "?p=" + enc(pick.path) + "&n=" + enc(it.title) + "&play=1"; return; }
    }
    openPlayer(it.title + (d.seasons.length ? " · S" + se + " E" + ep : ""));
    pMsg.hidden = true; $("pSpin").hidden = false;
    const labels = new Set();
    const found = await streamOptions(d, se, ep);
    setSubs(found.captions || []);
    const options = found.sort((a, b) => qNum(b.label) - qNum(a.label))
      .filter((o) => !labels.has(o.label) && labels.add(o.label));
    if (!options.length) { $("pSpin").hidden = true; pMsg.style.color = "#fecaca"; pMsg.textContent = "No video found for this one right now. Try another version or come back later."; return; }
    const key = it.src + ":" + it.id + ":" + se + ":" + ep;
    playing = { key, options, item: it, se, ep };
    pQuality.innerHTML = options.map((o, i) => '<option value="' + i + '">' + esc(o.label) + "</option>").join("");
    // Start with 1080p or the best below it, so it starts fast; "Auto" (adaptive) wins when present.
    let start = options.findIndex((o) => /auto/i.test(o.label));
    if (start < 0) start = options.findIndex((o) => qNum(o.label) <= 1080);
    if (start < 0) start = 0;
    pQuality.value = String(start);
    const resume = store.get("cd_pos", {})[key] || 0;
    load(options[start], resume, 0);
    // Continue watching
    const cont = store.get("cd_continue", []).filter((x) => !(x.src === it.src && x.id === it.id));
    cont.unshift(it);
    store.set("cd_continue", cont.slice(0, 30));
  }

  /** The same film / episode on Server 2, found by its name (and year). */
  async function s2Twin(it, se, ep) {
    const base = (t) => norm(cleanName(t).replace(/\s+S\d{1,2}\b.*$/i, "").replace(/\s+season\s*\d+.*$/i, ""));
    const name = cleanName(it.title).replace(/\s+S\d{1,2}\b.*$/i, "").trim();
    if (name.length < 2) return [];
    const r = await safe(getJson(S2 + "/search?q=" + enc(name), 12000));
    let cands = s2Items(r).filter((x) => base(x.title) === base(it.title) && (!it.year || !x.year || x.year === String(it.year)));
    if (se) {
      const re = new RegExp("\\bS0?" + se + "\\b|season\\s*0?" + se + "\\b", "i");
      cands = cands.filter((x) => re.test(x.title)).concat(cands.filter((x) => !re.test(x.title)));
    }
    for (const c of cands.slice(0, 3)) {
      const d2 = await safe(s2Detail(c.path));
      if (!d2) continue;
      if (se && d2.seasons.length && !d2.seasons.some((x) => x.se === se)) {
        // A season-only listing ("… S05") numbers its season 1.
        if (d2.seasons.length !== 1) continue;
        se = d2.seasons[0].se;
      }
      const opts = await safe(streamOptions(d2, se, ep));
      if (opts && opts.length) return opts;
    }
    return [];
  }
  async function useTwin(p, at) {
    pMsg.hidden = false; pMsg.style.color = ""; pMsg.textContent = "Switching to Server 2…";
    $("pSpin").hidden = false;
    const found = await s2Twin(p.item, p.se, p.ep);
    if (playing !== p) return;
    const labels = new Set();
    const opts = found.sort((a, b) => qNum(b.label) - qNum(a.label)).filter((o) => !labels.has(o.label) && labels.add(o.label));
    if (!opts.length) {
      // Nothing on Server 2: go on with Server 1's other qualities.
      const i = Number(pQuality.value);
      if (i + 1 < p.options.length) { pQuality.value = String(i + 1); load(p.options[i + 1], at, 1); return; }
      $("pSpin").hidden = true;
      pMsg.style.color = "#fecaca";
      pMsg.textContent = "This video won’t play right now. Please try again in a little while.";
      return;
    }
    p.options = opts;
    pQuality.innerHTML = opts.map((o, i) => '<option value="' + i + '">' + esc(o.label) + "</option>").join("");
    let start = opts.findIndex((o) => /auto/i.test(o.label));
    if (start < 0) start = opts.findIndex((o) => qNum(o.label) <= 1080);
    if (start < 0) start = 0;
    pQuality.value = String(start);
    load(opts[start], at, 0);
  }

  function load(opt, at, tries, direct) {
    pMsg.hidden = true;
    syncTray();
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute("src");
    const fail = () => {
      // HLS through the relay failed: try the host directly once.
      if (opt.hls && !direct && !opt.mustRelay && window.Hls && Hls.isSupported()) { load(opt, at, tries, true); return; }
      if (opt.hls && direct === true && playing && playing.live && !opt.triedRelay) { opt.triedRelay = true; load(opt, at, tries, false); return; }
      // Server 1's video host refuses many browsers: play the same title from Server 2 instead.
      if (playing && playing.item && playing.item.src === "s1" && !playing.twin) { playing.twin = true; useTwin(playing, at); return; }
      // Try the next quality when one doesn't play.
      const i = Number(pQuality.value);
      if (playing && i + 1 < playing.options.length && tries < 4) {
        pQuality.value = String(i + 1);
        load(playing.options[i + 1], video.currentTime || at, tries + 1);
      } else {
        $("pSpin").hidden = true;
        pMsg.hidden = false; pMsg.style.color = "#fecaca";
        pMsg.textContent = "This video won’t play right now. Please try another quality or version.";
      }
    };
    // Live channels: try the channel's own address first, the relay after.
    if (opt.hls && playing && playing.live && !opt.mustRelay && direct === undefined) direct = true;
    if (opt.hls && window.Hls && Hls.isSupported()) {
      const ref = opt.ref;
      hls = new Hls({
        maxBufferLength: 30,
        // Every playlist and piece goes through Cinedor's relay (it adds the headers the host needs).
        xhrSetup(xhr, url) { if (!direct && url.indexOf(S2) !== 0) xhr.open("GET", relay(url, ref), true); },
      });
      hls.on(Hls.Events.ERROR, (_, e) => { if (e.fatal) fail(); });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (at > 5) video.currentTime = at; video.play().catch(() => {}); });
      hls.loadSource(opt.url);
      hls.attachMedia(video);
    } else {
      // Server 1 files: straight from the video host first (no page address is sent), then the relay.
      const useDirect = opt.direct && !opt.triedDirect;
      video.src = useDirect ? opt.url : relay(opt.url, opt.ref);
      video.onerror = () => { if (useDirect) { opt.triedDirect = true; load(opt, at, tries, direct); } else fail(); };
      video.onloadedmetadata = () => { if (at > 5) video.currentTime = at; video.play().catch(() => {}); };
    }
  }

  // ---------- subtitles, speed, picture-in-picture ----------
  const pSub = document.getElementById("pSub");
  const pSpeed = document.getElementById("pSpeed");
  let caps = [];
  function setSubs(list) {
    caps = list;
    pSub.innerHTML = '<option value="-1">CC Off</option>' + list.map((c, i) => '<option value="' + i + '">' + esc(c.label) + "</option>").join("");
    document.getElementById("bSub").hidden = !list.length;
    const want = (settings().sub || "English").toLowerCase();
    const i = want === "off" ? -1 : list.findIndex((c) => c.label.toLowerCase().indexOf(want) >= 0);
    pSub.value = String(i);
    showSub(i);
  }
  async function showSub(i) {
    [...video.querySelectorAll("track")].forEach((t) => { if (t.src.indexOf("blob:") === 0) URL.revokeObjectURL(t.src); t.remove(); });
    const c = caps[i];
    if (!c) return;
    let text = await fetch(c.url).then((r) => (r.ok ? r.text() : "")).catch(() => "");
    if (!text) text = await fetch(relay(c.url, S1_REFERER)).then((r) => (r.ok ? r.text() : "")).catch(() => "");
    if (!text || caps[i] !== c) return;
    if (!/^WEBVTT/.test(text.trim())) text = "WEBVTT\n\n" + text.replace(/\r/g, "").replace(/(\d+:\d+:\d+),(\d+)/g, "$1.$2");
    const tr = document.createElement("track");
    tr.kind = "subtitles"; tr.label = c.label; tr.default = true;
    tr.src = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
    video.appendChild(tr);
    setTimeout(() => { if (video.textTracks[0]) video.textTracks[0].mode = "showing"; }, 50);
  }
  pSub.onchange = () => {
    const i = Number(pSub.value);
    const set = store.get("cd_settings", {});
    set.sub = i < 0 ? "Off" : caps[i].label.split(/[\s(]/)[0];
    store.set("cd_settings", set);
    showSub(i);
  };
  pSpeed.onchange = () => { video.playbackRate = Number(pSpeed.value) || 1; };
  video.addEventListener("loadedmetadata", () => { video.playbackRate = Number(pSpeed.value) || 1; });
  const pPip = document.getElementById("pPip");
  if (!document.pictureInPictureEnabled) pPip.hidden = true;
  pPip.onclick = () => { (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(() => {}); };

  /** Quality / Subtitle / Speed: a dimmed panel over the video with option cards, like the app. */
  function pickFrom(sel, title) {
    const box = document.createElement("div");
    box.className = "ppanel";
    const sub = (o) => sel === pQuality ? (/auto/i.test(o.textContent) ? "Best for your internet" : qNum(o.textContent) >= 1080 ? "Full HD" : qNum(o.textContent) >= 720 ? "HD" : "Saves data")
      : sel === pSub ? (o.value === "-1" ? "No subtitles" : "Subtitle") : (o.value === "1" ? "Normal speed" : "Speed");
    box.innerHTML = '<div class="ppanel-in" role="dialog" aria-label="' + esc(title) + '"><b class="ppanel-t">' + esc(title) + '</b><div class="pcards">' +
      [...sel.options].map((o) => '<button class="pcard' + (o.value === sel.value ? " on" : "") + '" data-f data-v="' + esc(o.value) + '">' +
        '<span>' + (o.value === sel.value ? ic("check") : "") + esc(o.textContent) + "</span><small>" + esc(sub(o)) + "</small></button>").join("") +
      '</div><button class="pbtn pclose" data-f aria-label="Close">' + ic("close") + "</button></div>";
    player.appendChild(box);
    const close = () => { box.remove(); poke(); };
    box.querySelector(".pclose").onclick = close;
    box.addEventListener("click", (e) => { if (e.target === box || e.target.classList.contains("ppanel-in")) close(); });
    box.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => { sel.value = b.dataset.v; sel.dispatchEvent(new Event("change")); close(); syncTray(); }));
    (box.querySelector(".pcard.on") || box.querySelector(".pcard")).focus();
    showUi(true);
  }
  const optText = (sel) => (sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "");
  const $ = (id) => document.getElementById(id);
  function syncTray() {
    $("lQuality").textContent = optText(pQuality) || "HD";
    $("lSpeed").textContent = pSpeed.value === "1" ? "" : optText(pSpeed);
    $("bSpeed").classList.toggle("on", pSpeed.value !== "1");
    $("bSub").classList.toggle("on", Number(pSub.value) >= 0);
    $("bQuality").hidden = pQuality.options.length < 2;
    const live = !!(playing && playing.live);
    $("pDl").hidden = live || !playing || !!playing.trailer;
    $("pLive").hidden = !live;
    player.classList.toggle("islive", live);
    $("pNext").hidden = !nextEp();
    $("bAudio").hidden = audioChoices().length < 2;
  }
  $("bQuality").onclick = () => pickFrom(pQuality, "Video quality");
  $("bSub").onclick = () => pickFrom(pSub, "Subtitles");
  $("bSpeed").onclick = () => pickFrom(pSpeed, "Playback speed");

  // ---------- player controls (app style) ----------
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = String(t % 60).padStart(2, "0");
    return h ? h + ":" + String(m).padStart(2, "0") + ":" + x : m + ":" + x;
  };
  let hideT = null;
  function showUi(stay) {
    player.classList.add("ui");
    clearTimeout(hideT);
    if (!stay && !video.paused) hideT = setTimeout(() => { if (!player.querySelector(".ppanel") && !scrub) player.classList.remove("ui"); }, 3200);
  }
  const poke = () => showUi(false);
  function setPlayIcon() {
    $("pPlay").innerHTML = ic(video.paused ? "play" : "pause");
    $("pPlay").setAttribute("aria-label", video.paused ? "Play" : "Pause");
  }
  const togglePlay = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); poke(); };
  const seekBy = (n) => { if (!playing || playing.live || !isFinite(video.duration)) return; video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + n)); poke(); flash(n); };
  function flash(n) {
    const f = document.createElement("div");
    f.className = "pflash " + (n < 0 ? "l" : "r");
    f.innerHTML = skipIc(n < 0 ? "rew10" : "fwd10") + "<small>" + (n < 0 ? "-" : "+") + Math.abs(n) + "s</small>";
    $("pStage").appendChild(f);
    setTimeout(() => f.remove(), 650);
  }
  $("pPlay").onclick = togglePlay;
  const skipSec = () => [5, 10, 30].indexOf(Number(settings().skip)) >= 0 ? Number(settings().skip) : 10;
  const skipIc = (name) => ic(name).replace(">10<", ">" + skipSec() + "<");
  $("pBack10").onclick = () => seekBy(-skipSec());
  $("pFwd10").onclick = () => seekBy(skipSec());
  /** Settings that change how the player looks (subtitle size / background, skip length). */
  function applyPlayerSettings() {
    const st = settings();
    player.classList.remove("cue-S", "cue-M", "cue-L", "cue-XL");
    player.classList.add("cue-" + (["S", "M", "L", "XL"].indexOf(st.subSize) >= 0 ? st.subSize : "M"));
    player.classList.toggle("cue-bg", st.subBg !== false);
    $("pBack10").innerHTML = skipIc("rew10");
    $("pFwd10").innerHTML = skipIc("fwd10");
    $("pBack10").setAttribute("aria-label", "Back " + skipSec() + " seconds");
    $("pFwd10").setAttribute("aria-label", "Forward " + skipSec() + " seconds");
  }
  // Press and hold the picture: 2× speed while held (like the app).
  let holdT = null, held = false;
  $("pOv").addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, .pseek") || !settings().hold2x || !playing || playing.live || video.paused) return;
    holdT = setTimeout(() => { held = true; video.playbackRate = 2; $("p2x").hidden = false; player.classList.remove("ui"); }, 550);
  });
  const endHold = () => {
    clearTimeout(holdT);
    if (!held) return;
    setTimeout(() => { held = false; }, 50);
    video.playbackRate = Number(pSpeed.value) || 1;
    $("p2x").hidden = true;
  };
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => $("pOv").addEventListener(ev, endHold));
  $("pOv").addEventListener("contextmenu", (e) => e.preventDefault());
  // Cast to a TV (Chrome's Remote Playback, where the browser has it).
  if (video.remote && typeof video.remote.prompt === "function" && !/iPhone|iPad/.test(navigator.userAgent)) {
    $("pCast").hidden = false;
    $("pCast").onclick = () => { video.remote.prompt().catch(() => { pMsg.hidden = false; pMsg.style.color = ""; pMsg.textContent = "No TV found nearby. Make sure your TV and phone are on the same Wi-Fi."; setTimeout(() => { pMsg.hidden = true; }, 3500); }); };
  }
  // Audio language: other dubbed versions of the same title.
  function audioChoices() {
    if (!playing || playing.live || playing.trailer || !current) return [];
    const it = current.item;
    if (it.src === "s1") return (current.dubs || []).map((x) => ({ name: x.name, on: x.id === it.id, href: "#/t/s1/" + enc(x.id) + "?p=" + enc(x.path) + "&n=" + enc(it.title) + "&play=1" }));
    const vs = current.versions || [];
    if (!vs.length) return [];
    return [{ name: tagOf(it.title) || "This version", on: true, href: "" }].concat(vs.slice(0, 12).map((v) => ({ name: tagOf(v.title) || cleanName(v.title), on: false, href: "#/t/s2/" + enc(v.path) + "?n=" + enc(v.title) + "&play=1" })));
  }
  $("bAudio").onclick = () => {
    const list = audioChoices();
    if (list.length < 2) return;
    const box = document.createElement("div");
    box.className = "ppanel";
    box.innerHTML = '<div class="ppanel-in" role="dialog" aria-label="Audio language"><b class="ppanel-t">Audio language</b><div class="pcards">' +
      list.map((x, i) => '<button class="pcard' + (x.on ? " on" : "") + '" data-f data-i="' + i + '"><span>' + (x.on ? ic("check") : "") + esc(x.name.slice(0, 28)) + "</span><small>" + (x.on ? "Playing" : "Audio") + "</small></button>").join("") +
      '</div><button class="pbtn pclose" data-f aria-label="Close">' + ic("close") + "</button></div>";
    player.appendChild(box);
    const close = () => { box.remove(); poke(); };
    box.querySelector(".pclose").onclick = close;
    box.addEventListener("click", (e) => { if (e.target === box || e.target.classList.contains("ppanel-in")) close(); });
    box.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const x = list[Number(b.dataset.i)]; close(); if (x.href) location.hash = x.href; }));
    (box.querySelector(".pcard.on") || box.querySelector(".pcard")).focus();
    showUi(true);
  };
  video.addEventListener("play", () => { setPlayIcon(); poke(); });
  video.addEventListener("pause", () => { setPlayIcon(); showUi(true); });
  video.addEventListener("waiting", () => { $("pSpin").hidden = false; });
  ["playing", "canplay", "seeked", "emptied"].forEach((e) => video.addEventListener(e, () => { $("pSpin").hidden = true; }));
  video.addEventListener("loadstart", () => { if (video.getAttribute("src") || hls) $("pSpin").hidden = false; });
  // Tap the picture: show / hide the controls. Double tap on a side: 10 seconds back / forward.
  let lastTap = 0, tapT = null;
  $("pOv").addEventListener("click", (e) => {
    if (e.target.closest("button, .pseek")) return;
    const now = Date.now();
    const r = $("pOv").getBoundingClientRect();
    const side = e.clientX < r.left + r.width * 0.35 ? -skipSec() : e.clientX > r.left + r.width * 0.65 ? skipSec() : 0;
    if (now - lastTap < 300 && side) { clearTimeout(tapT); lastTap = 0; seekBy(side); return; }
    lastTap = now;
    clearTimeout(tapT);
    if (held) return;
    tapT = setTimeout(() => { if (player.classList.contains("ui")) { if (!video.paused) player.classList.remove("ui"); } else poke(); }, side ? 260 : 0);
  });
  player.addEventListener("mousemove", () => { if (matchMedia("(hover: hover)").matches) poke(); });
  // Seek bar
  let scrub = false;
  const frac = (x) => { const r = $("pSeek").getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)); };
  function paintSeek(f) {
    $("pDone").style.width = f * 100 + "%";
    $("pThumb").style.left = f * 100 + "%";
  }
  function scrubTo(x, end) {
    if (!isFinite(video.duration)) return;
    const f = frac(x);
    paintSeek(f);
    const bub = $("pBub");
    bub.hidden = end;
    bub.textContent = fmt(f * video.duration);
    bub.style.left = f * 100 + "%";
    if (end) video.currentTime = f * video.duration;
  }
  $("pSeek").addEventListener("pointerdown", (e) => { if (playing && playing.live) return; scrub = true; player.classList.add("scrub"); $("pSeek").setPointerCapture(e.pointerId); scrubTo(e.clientX, false); showUi(true); });
  $("pSeek").addEventListener("pointermove", (e) => { if (scrub) scrubTo(e.clientX, false); });
  const endScrub = (e) => { if (!scrub) return; scrub = false; player.classList.remove("scrub"); scrubTo(e.clientX, true); poke(); };
  $("pSeek").addEventListener("pointerup", endScrub);
  $("pSeek").addEventListener("pointercancel", endScrub);
  $("pSeek").addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") { seekBy(-10); e.preventDefault(); } if (e.key === "ArrowRight") { seekBy(10); e.preventDefault(); } });
  function tick() {
    const d = video.duration;
    if (!scrub && isFinite(d) && d > 0) {
      paintSeek(video.currentTime / d);
      try { if (video.buffered.length) $("pBuf").style.width = (video.buffered.end(video.buffered.length - 1) / d) * 100 + "%"; } catch (e) { /* ignore */ }
    }
    $("pCur").textContent = fmt(video.currentTime);
    $("pDur").textContent = isFinite(d) && d > 0 ? " / " + fmt(d) : "";
    $("pSeek").setAttribute("aria-valuenow", Math.floor(video.currentTime));
  }
  video.addEventListener("timeupdate", tick);
  video.addEventListener("durationchange", tick);
  video.addEventListener("progress", tick);
  // Full screen (landscape on phones when the browser allows it)
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  $("pFull").onclick = () => {
    if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const go = player.requestFullscreen || player.webkitRequestFullscreen;
    if (go) Promise.resolve(go.call(player)).then(() => { try { screen.orientation.lock("landscape").catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  };
  ["fullscreenchange", "webkitfullscreenchange"].forEach((ev) => document.addEventListener(ev, () => {
    $("pFull").innerHTML = ic(fsEl() ? "fullx" : "full");
    player.classList.toggle("fs", !!fsEl());
  }));
  // Keyboard: space / K play, arrows seek, F full screen, M mute
  document.addEventListener("keydown", (e) => {
    if (player.hidden || player.querySelector(".ppanel") || /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || "")) return;
    const k = e.key;
    if ((k === " " && !(e.target && e.target.closest && e.target.closest("button"))) || k === "k" || k === "MediaPlayPause") { togglePlay(); e.preventDefault(); }
    else if (k === "ArrowLeft" && e.target === document.body) { seekBy(-10); e.preventDefault(); }
    else if (k === "ArrowRight" && e.target === document.body) { seekBy(10); e.preventDefault(); }
    else if (k === "f") $("pFull").click();
    else if (k === "m") { video.muted = !video.muted; }
    else poke();
  });
  function nextEp() {
    if (!playing || playing.live || !current || !current.seasons || !current.seasons.length) return null;
    const s = current.seasons.find((x) => x.se === playing.se);
    const i = s ? s.eps.indexOf(playing.ep) : -1;
    if (s && i >= 0 && i + 1 < s.eps.length) return { se: s.se, ep: s.eps[i + 1] };
    const ns = current.seasons.find((x) => x.se > playing.se);
    return ns ? { se: ns.se, ep: ns.eps[0] } : null;
  }
  // Resize: Fit → Fill → Stretch, like the app's aspect button.
  const FITS = [["contain", "Fit"], ["cover", "Fill"], ["fill", "Stretch"]];
  let fitI = 0;
  $("pFit").onclick = () => {
    fitI = (fitI + 1) % FITS.length;
    video.style.objectFit = FITS[fitI][0];
    pMsg.hidden = false; pMsg.style.color = ""; pMsg.textContent = "Display: " + FITS[fitI][1];
    clearTimeout($("pFit")._t); $("pFit")._t = setTimeout(() => { if (pMsg.textContent.indexOf("Display:") === 0) pMsg.hidden = true; }, 1200);
    poke();
  };
  $("pNext").onclick = () => { const n = nextEp(); if (n) { current.se = n.se; current.ep = n.ep; play(n.se, n.ep); } };

  pQuality.onchange = () => { if (playing) load(playing.options[Number(pQuality.value)], video.currentTime, 0); };
  let lastSave = 0;
  video.addEventListener("timeupdate", () => {
    if (!playing || playing.live || playing.trailer || Date.now() - lastSave < 5000) return;
    lastSave = Date.now();
    const pos = store.get("cd_pos", {});
    pos[playing.key] = video.duration && video.currentTime > video.duration - 60 ? 0 : Math.floor(video.currentTime);
    const keys = Object.keys(pos);
    if (keys.length > 300) delete pos[keys[0]];
    store.set("cd_pos", pos);
  });
  // Next episode when one ends.
  video.addEventListener("ended", () => {
    if (!playing || playing.live || playing.trailer || settings().autoNext === false) return;
    const n = nextEp();
    if (n) { current.se = n.se; current.ep = n.ep; play(n.se, n.ep); }
  });

  // ---------- downloads ----------
  /** Shows the downloadable files (MP4) of this film / episode; each one saves through the relay. */
  async function openDownloads(se, ep) {
    const d = current;
    const name = cleanName(d.item.title) + (d.seasons.length ? " S" + String(se).padStart(2, "0") + "E" + String(ep).padStart(2, "0") : "");
    const box = document.createElement("div");
    box.className = "sheet";
    box.innerHTML = '<div class="sheet-box" role="dialog" aria-label="Download"><div class="sheet-head"><b>Download · ' + esc(name) + '</b>' +
      '<button class="pbtn" data-f aria-label="Close">' + ic("close") + '</button></div><div class="sheet-body"><p class="empty">Finding files…</p></div></div>';
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector(".pbtn").onclick = close;
    box.addEventListener("click", (e) => { if (e.target === box) close(); });
    box.querySelector(".pbtn").focus();
    const labels = new Set();
    const opts = (await streamOptions(d, se, ep)).filter((o) => !o.hls).sort((a, b) => qNum(b.label) - qNum(a.label))
      .filter((o) => !labels.has(o.label) && labels.add(o.label));
    const body = box.querySelector(".sheet-body");
    if (!body) return;
    body.innerHTML = opts.length
      ? '<div class="chips">' + opts.map((o) =>
          '<a class="chip" data-f download="' + esc(name) + '.mp4" href="' + esc(relay(o.url, o.ref) + "&dl=1&name=" + enc(name + " " + o.label)) + '">' + ic("download") + esc(o.label) + "</a>").join("") + "</div>" +
        '<p class="note">The file saves to your Downloads folder.</p>'
      : '<p class="empty">This one can only be streamed right now. The Cinedor app can save it for offline viewing.</p><a class="btn play" href="/app" data-f>' + ic("phone") + 'Get the App</a>';
  }

  function openPlayer(title) {
    pTitle.textContent = title;
    // On a title page the video plays at the top of the page, like the app; elsewhere full screen.
    const frame = document.getElementById("dframe");
    if (frame && !/^LIVE/.test(title)) { frame.appendChild(player); frame.classList.add("playing"); player.classList.add("inline"); }
    else { document.body.insertBefore(player, document.getElementById("mbar")); player.classList.remove("inline"); document.body.style.overflow = "hidden"; }
    player.hidden = false;
    player.querySelectorAll(".ppanel").forEach((x) => x.remove());
    paintSeek(0); $("pBuf").style.width = "0"; $("pCur").textContent = "0:00"; $("pDur").textContent = "";
    setPlayIcon(); applyPlayerSettings(); showUi(true);
    setTimeout(() => video.focus(), 50);
  }
  function closePlayer() {
    if (player.hidden) return false;
    if (hls) { hls.destroy(); hls = null; }
    video.pause(); video.removeAttribute("src"); video.load();
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    player.querySelectorAll(".sheet, .ppanel").forEach((x) => x.remove());
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    $("pSpin").hidden = true;
    player.hidden = true;
    const frame = player.closest(".dframe");
    if (frame) frame.classList.remove("playing");
    player.classList.remove("inline");
    document.body.insertBefore(player, document.getElementById("mbar"));
    document.body.style.overflow = "";
    if (current && document.getElementById("playBtn")) renderDetail();
    return true;
  }
  document.getElementById("pClose").onclick = closePlayer;
  document.getElementById("pDl").onclick = () => { if (playing && !playing.live && current) { video.pause(); openDownloads(playing.se, playing.ep); } };

  // ---------- voice search (where the browser can listen) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const mic = document.getElementById("mic");
    mic.hidden = false;
    mic.onclick = () => {
      const rec = new SR();
      rec.lang = navigator.language && /^bn/.test(navigator.language) ? "bn-BD" : "en-US";
      rec.interimResults = false;
      mic.classList.add("on");
      rec.onresult = (e) => { const t = e.results[0][0].transcript.trim(); if (t) { q.value = t; location.hash = "#/search/" + enc(t); } };
      rec.onend = () => mic.classList.remove("on");
      rec.onerror = () => mic.classList.remove("on");
      try { rec.start(); } catch (e) { mic.classList.remove("on"); }
    };
  }

  // ---------- search box ----------
  const q = document.getElementById("q");
  let typing = null;
  document.getElementById("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (q.value.trim()) location.hash = "#/search/" + enc(q.value.trim());
  });
  q.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => { if (q.value.trim().length >= 2) location.hash = "#/search/" + enc(q.value.trim()); }, 450);
  });

  // ---------- router ----------
  let pageCleanup = null;
  // ---------- top bar (like the app: CINEDOR, refresh, bell, search, then pills) ----------
  const CAT_SUB = { kdrama: ["K-Drama", "Korean dramas"], cdrama: ["C-Drama", "Chinese & Taiwanese dramas"], anime: ["Anime", "Sub & Dub anime"] };
  function setHead(tab) {
    const sub = document.getElementById("subrow");
    const sf = document.getElementById("searchForm");
    const noHead = ["live", "me", "ai", "t", "adult", "feedback"].indexOf(tab) >= 0;
    document.body.classList.toggle("nohead", noHead);
    sf.hidden = tab !== "search";
    sub.hidden = tab === "search";
    if (CAT_SUB[tab]) sub.innerHTML = '<span class="gpill on">' + CAT_SUB[tab][0] + '</span><span class="psub" id="psub">' + CAT_SUB[tab][1] + "</span>";
    else if (["home", "movies", "series"].indexOf(tab) >= 0) sub.innerHTML = [["home", "#/", "For You"], ["movies", "#/movies", "Movies"], ["series", "#/series", "TV Series"], ["anime", "#/anime", "Anime"]]
      .map(([k, h, l]) => '<a class="gpill' + (k === tab ? " on" : "") + '" data-f href="' + h + '">' + l + "</a>").join("");
    else sub.innerHTML = "";
    document.getElementById("fab").hidden = tab === "ai";
  }
  document.getElementById("tSearch").onclick = () => {
    const sf = document.getElementById("searchForm");
    sf.hidden = false; document.getElementById("subrow").hidden = true; q.focus();
  };
  document.getElementById("qClose").onclick = () => {
    if (location.hash.indexOf("#/search") === 0) { location.hash = "#/"; return; }
    document.getElementById("searchForm").hidden = true; document.getElementById("subrow").hidden = false; q.value = "";
  };
  document.getElementById("tRefresh").onclick = () => { cache.clear(); route(); };
  // Bell: the Admin panel's announcements, like the app's inbox.
  async function bellItems() {
    const cfg = await getConfig();
    return [cfg.announcement, cfg.spotlight].filter((n) => n && n.enabled && (n.title || n.message));
  }
  async function updateBell() {
    const items = await bellItems();
    const read = store.get("cd_bell", []);
    const n = items.filter((x) => read.indexOf(String(x.id || x.title)) < 0).length;
    const el = document.getElementById("bellN");
    el.hidden = !n; el.textContent = String(n);
  }
  document.getElementById("tBell").onclick = async () => {
    const items = await bellItems();
    store.set("cd_bell", items.map((x) => String(x.id || x.title)));
    updateBell();
    const box = document.createElement("div");
    box.className = "sheet";
    box.innerHTML = '<div class="sheet-box" role="dialog" aria-label="Notifications"><div class="sheet-head"><b>Notifications</b><button class="pbtn" data-f data-x aria-label="Close">' + ic("close") + "</button></div>" +
      (items.length ? items.map((n) => '<div class="inbox">' + (safeUrl(n.image) ? '<img referrerpolicy="no-referrer" alt="" src="' + esc(safeUrl(n.image)) + '">' : '<span class="mic2">' + ic("bellf") + "</span>") +
        "<div><b>" + esc(n.title || "Cinedor") + "</b>" + (n.message ? "<p>" + esc(n.message) + "</p>" : "") +
        (safeUrl(n.buttonUrl) ? '<a class="chip" target="_blank" rel="noopener noreferrer" data-f href="' + esc(safeUrl(n.buttonUrl)) + '">' + esc(n.buttonText || "Open") + "</a>" : "") + "</div></div>").join("")
        : '<div class="emptybox">' + ic("bellf") + "<b>No notifications</b><small>News from Cinedor shows up here.</small></div>") + "</div>";
    box.querySelector("[data-x]").onclick = () => box.remove();
    box.addEventListener("click", (e) => { if (e.target === box) box.remove(); });
    document.body.appendChild(box);
  };

  function route() {
    closePlayer();
    clearInterval(heroTimer);
    if (pageCleanup) { pageCleanup(); pageCleanup = null; }
    const h = location.hash.replace(/^#/, "") || "/";
    const [path, query] = h.split("?");
    const parts = path.split("/").filter(Boolean);
    const tab = parts[0] || "home";
    setHead(tab);
    document.querySelectorAll("[data-tab]").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab || (a.dataset.tab === "me" && (tab === "adult" || tab === "feedback" || tab === "ai"))));
    window.scrollTo(0, 0);
    if (tab !== "search" && document.activeElement !== q) q.value = "";
    if (!parts.length) homePage();
    else if (["movies", "series", "anime", "kdrama", "cdrama"].indexOf(tab) >= 0) categoryPage(tab);
    else if (tab === "explore") explorePage();
    else if (tab === "shorts") shortsPage();
    else if (tab === "music") musicPage();
    else if (tab === "me") mePage(parts[1]);
    else if (tab === "ai") aiPage();
    else if (tab === "adult") adultPage();
    else if (tab === "feedback") feedbackPage();
    else if (tab === "mylist") myListPage();
    else if (tab === "live") tvPage();
    else if (tab === "search") { const term = decodeURIComponent(parts.slice(1).join("/")); if (q.value !== term) q.value = term; searchPage(term); }
    else if (tab === "t" && parts.length >= 3) detailPage(parts[1], decodeURIComponent(parts.slice(2).join("/")), new URLSearchParams(query || ""));
    else homePage();
  }
  window.addEventListener("hashchange", route);

  // ---------- TV remote / keyboard: arrow keys move between items ----------
  function focusables() {
    const sheet = document.querySelector(".sheet") || player.querySelector(".ppanel");
    const root = sheet || (player.hidden ? document : player);
    return [...root.querySelectorAll("[data-f], .tabs a, .bnav a, .brand, .mebtn, #q, .pbtn, .rbtn, .pplay, .pcard, .pseek")]
      .filter((el) => el.offsetParent !== null || el === video);
  }
  function move(dir) {
    const els = focusables();
    const from = document.activeElement;
    if (!from || from === document.body || els.indexOf(from) < 0) { (els.find((e) => e.matches(".card, .btn")) || els[0]).focus(); return true; }
    const a = from.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    els.forEach((el) => {
      if (el === from) return;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      const ok = dir === "left" ? dx < -4 : dir === "right" ? dx > 4 : dir === "up" ? dy < -4 : dy > 4;
      if (!ok) return;
      const main = dir === "left" || dir === "right" ? Math.abs(dx) : Math.abs(dy);
      const side = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
      const s = main + side * 2.5;
      if (s < bestScore) { bestScore = s; best = el; }
    });
    if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }); return true; }
    return false;
  }
  document.addEventListener("keydown", (e) => {
    const k = e.key;
    const inInput = document.activeElement === q;
    if (k === "Escape" || k === "GoBack" || k === "BrowserBack" || (k === "Backspace" && !inInput)) {
      const sheet = document.querySelector(".sheet");
      if (sheet) { sheet.remove(); e.preventDefault(); return; }
      if (closePlayer()) { e.preventDefault(); return; }
      if (k !== "Escape" && location.hash && location.hash !== "#/") { e.preventDefault(); history.back(); }
      return;
    }
    const dir = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[k];
    if (!dir) return;
    if (inInput && (dir === "left" || dir === "right")) return;
    // In the player the arrows seek / change volume as usual, except up/down to reach the buttons.
    if (document.activeElement === video && (dir === "left" || dir === "right")) return;
    if (move(dir)) e.preventDefault();
  });

  // Broken pictures just disappear (the dark frame stays).
  document.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG") e.target.classList.add("bad"); }, true);

  route();
  updateBell();
})();
