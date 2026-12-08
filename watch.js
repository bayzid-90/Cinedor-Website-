/* Cinedor web: watch movies, series and anime from Cinedor's own servers.
 * Server 1 (catalog + streams) and Server 2 (catalog, streams and the video relay that adds the
 * headers the video hosts need). Works with touch, mouse, keyboard and TV remotes. */
(function () {
  "use strict";

  const S1 = "https://serverofficial.cinedor.workers.dev/api/v1";
  const S2 = "https://cinedor-server2.khanbhai19u.workers.dev";
  const S1_REFERER = "https://movie-box.co/";
  const view = document.getElementById("view");

  // ---------- small helpers ----------
  const enc = encodeURIComponent;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (t) => String(t || "").toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/[^a-z0-9ঀ-৿]+/g, " ").trim();
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  const cache = new Map();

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
  function uniq(items) {
    const seen = new Set();
    return items.filter((it) => {
      const k = it.src + ":" + norm(it.title);
      if (!it.title || seen.has(k)) return false;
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
    if (Date.now() > s1DownUntil) {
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
    else if (route === "filter") v = await mb("/subject/filter", { body: { channelId: { tv: 2, anime: 6 }[p.cat] || 1, page: Number(p.page) || 1, perPage: 24, sort: "ForYou" } });
    else if (route === "details") v = await mb("/detail", { query: { detailPath: p.detailPath, subjectId: p.subjectId } });
    else if (route === "stream") {
      await mbToken0();
      const q = { subjectId: p.subjectId, se: p.se || 0, ep: p.ep || 0, detailPath: p.detailPath, streamSignType: 1 };
      const [a, b] = await Promise.all([mb("/subject/play", { query: q }), mb("/subject/download", { query: q })]);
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
      rating: s.imdbRatingValue || "",
      kind: t === 2 ? "series" : t === 6 || /anime/i.test(s.genre || "") ? "anime" : "movie",
      genre: s.genre || "",
    };
  }
  /** Every title found anywhere in a Server 1 answer. */
  function s1Items(json) {
    const out = [];
    (function walk(n, depth) {
      if (!n || depth > 6) return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
      if (typeof n !== "object") return;
      const it = (n.subjectId || (n.subject && n.subject.subjectId)) ? s1Item(n) : null;
      if (it) { out.push(it); return; }
      Object.keys(n).forEach((k) => walk(n[k], depth + 1));
    })(json && json.data ? json.data : json, 0);
    return uniq(out);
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
  const s2Items = (json) => uniq(((json && json.items) || []).map(s2Item).filter(Boolean));

  /** "Panchayat (2026) S05 [Ep 01-08]" → "Panchayat S05" and "Ep 01-08". */
  const cleanName = (t) => String(t || "").replace(/\[[^\]]*\]/g, "").replace(/\(\d{4}\)/g, "").replace(/\s+/g, " ").trim() || t;
  const tagOf = (t) => (String(t || "").match(/\[([^\]]+)\]/) || [])[1] || "";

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
      (it.rating ? '<span class="badge">★ ' + esc(it.rating) + "</span>" : "") +
      (it.poster ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") +
      "</div>" +
      '<div class="t">' + esc(it.title) + "</div></a>"
    );
  }
  function rowHtml(title, items, ranked) {
    if (!items || !items.length) return "";
    return (
      '<section class="row' + (ranked ? " rank" : "") + '"><h3>' + esc(title) + '</h3><div class="rail">' +
      items.map((it, i) => cardHtml(it, i, ranked)).join("") + "</div></section>"
    );
  }
  const skeletonRows = () =>
    '<div class="hero skel"></div>' +
    [0, 1].map(() => '<section class="row"><h3>&nbsp;</h3><div class="rail">' +
      Array.from({ length: 8 }, () => '<div class="card"><div class="pic skel"></div></div>').join("") + "</div></section>").join("");

  // ---------- pages ----------
  async function homePage() {
    view.innerHTML = skeletonRows();
    const [h1, tr, rk, h2, l2] = await Promise.all([
      safe(s1("home")),
      safe(s1("trending")),
      safe(s1("ranking")),
      safe(getJson(S2 + "/home")),
      safe(getJson(S2 + "/list?page=2")),
    ]);
    const { shelves, banners } = s1Shelves(h1);
    const trending = s1Items(tr);
    const latest = s2Items(h2);
    const more2 = s2Items(l2);
    const s2all = uniq(latest.concat(more2));
    const heroItems = uniq(interleave(banners.concat(trending), latest)).filter((x) => x.poster || x.backdrop).slice(0, 15);
    const top10 = (s1Items(rk).length ? s1Items(rk) : trending.length ? trending : s2all).slice(0, 10);
    const cont = store.get("cd_continue", []).slice(0, 20);

    let html = heroHtml(heroItems);
    html += rowHtml("Continue watching", cont);
    html += rowHtml("🏆 Top 10 Today", top10, true);
    html += rowHtml("🔥 Trending now", trending.slice(10));
    html += rowHtml("New uploads", latest);
    html += rowHtml("Movies", s2all.filter((x) => x.kind === "movie"));
    html += rowHtml("Web Series", s2all.filter((x) => x.kind === "series"));
    shelves.forEach((s) => { html += rowHtml(s.title, s.items); });
    if (!heroItems.length && !shelves.length && !latest.length) html += '<p class="empty">Couldn’t reach the servers. Please try again in a moment.</p>';
    view.innerHTML = html;
    startHero();
  }

  function heroHtml(items) {
    if (!items.length) return "";
    return (
      '<section class="hero" id="hero">' +
      items.map((it, i) =>
        '<div class="slide' + (i === 0 ? " on" : "") + '">' +
        '<img class="bgimg" referrerpolicy="no-referrer" alt="" ' + (i < 2 ? "" : 'loading="lazy" ') + 'src="' + esc(it.backdrop || it.poster) + '">' +
        '<div class="info"><h2>' + esc(cleanName(it.title)) + "</h2>" +
        '<div class="meta">' + [tagOf(it.title), it.year, it.kind === "series" ? "Series" : it.kind === "anime" ? "Anime" : "Movie", it.rating && "★ " + it.rating]
          .filter(Boolean).map((m) => "<span>" + esc(m) + "</span>").join("") + "</div>" +
        '<a class="btn play" href="' + linkOf(it) + '" data-f>▶ Watch now</a></div></div>'
      ).join("") +
      '<div class="dots">' + items.map((_, i) => '<button aria-label="Slide ' + (i + 1) + '"' + (i === 0 ? ' class="on"' : "") + "></button>").join("") + "</div></section>"
    );
  }
  let heroTimer = null;
  function startHero() {
    clearInterval(heroTimer);
    const hero = document.getElementById("hero");
    if (!hero) return;
    const slides = hero.querySelectorAll(".slide");
    const dots = hero.querySelectorAll(".dots button");
    let cur = 0;
    const show = (n) => {
      slides[cur].classList.remove("on"); dots[cur].classList.remove("on");
      cur = (n + slides.length) % slides.length;
      slides[cur].classList.add("on"); dots[cur].classList.add("on");
    };
    dots.forEach((d, i) => d.addEventListener("click", () => { show(i); restart(); }));
    const restart = () => { clearInterval(heroTimer); heroTimer = setInterval(() => show(cur + 1), 6000); };
    restart();
  }

  /** Movies / Series / Anime: both servers, endless. */
  async function categoryPage(kind) {
    const label = { movies: "Movies", series: "Series", anime: "Anime" }[kind];
    const cat = { movies: "movies", series: "tv", anime: "anime" }[kind];
    const want = { movies: "movie", series: "series", anime: "anime" }[kind];
    view.innerHTML = '<div class="page"><h1>' + label + '</h1><div class="grid" id="grid"></div><div class="more" id="more"></div></div>';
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
      const [a, b] = await Promise.all([
        safe(s1("filter", { cat, page })),
        safe(getJson(S2 + "/list?page=" + page)),
      ]);
      const s1 = s1Items(a).filter((x) => kind === "anime" || x.kind === want || (kind === "series" && x.kind === "series"));
      const s2 = s2Items(b).filter((x) => x.kind === want);
      const fresh = interleave(s1, s2).filter((x) => { const k = x.src + norm(x.title); if (seen.has(k)) return false; seen.add(k); return true; });
      grid.insertAdjacentHTML("beforeend", fresh.map((it) => cardHtml(it)).join(""));
      if (!s1Items(a).length && !s2Items(b).length) done = true;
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

  // ---------- Live TV ----------
  const CONFIG = "https://firestore.googleapis.com/v1/projects/cinedor-60aac/databases/(default)/documents/config/app?key=AIzaSyCddEpMsakf5vHeLlHuJLMPUCC50uTYOpY";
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
    let cfg = {};
    try {
      const doc = await (await fetch(CONFIG)).json();
      cfg = JSON.parse((doc.fields && doc.fields.json && doc.fields.json.stringValue) || "{}");
    } catch (e) { /* no admin config */ }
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
    view.innerHTML = '<div class="page"><h1>Live TV</h1><div class="chips" id="tvGroups"></div><div class="tvgrid" id="tvGrid">' +
      Array.from({ length: 18 }, () => '<div class="tv skel"></div>').join("") + "</div></div>";
    const all = await loadChannels();
    const groups = ["All"].concat(["Bangla", "News", "Sports", "Entertainment", "Movies", "Music", "Kids", "Documentary", "Devotional"].filter((g) => all.some((c) => c.kind === g)));
    let pick = "All";
    const draw = () => {
      const list = all.filter((c) => pick === "All" || c.kind === pick);
      const grid = document.getElementById("tvGrid");
      if (!grid) return;
      grid.innerHTML = list.length ? list.map((c) =>
        '<button class="tv" data-f data-ch="' + esc(c.key) + '">' +
        '<span class="logo">' + (c.logo ? '<img loading="lazy" referrerpolicy="no-referrer" alt="" src="' + esc(c.logo) + '">' : "") + "<i>" + esc(c.name.slice(0, 2).toUpperCase()) + "</i></span>" +
        '<span class="n">' + esc(c.name) + "</span></button>").join("") : '<p class="empty">No channels right now.</p>';
      grid.querySelectorAll("[data-ch]").forEach((b) => (b.onclick = () => playLive(all.find((c) => c.key === b.dataset.ch))));
      document.getElementById("tvGroups").innerHTML = groups.map((g) => '<button class="chip' + (g === pick ? " on" : "") + '" data-f data-g="' + g + '">' + g + "</button>").join("");
      document.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => { pick = b.dataset.g; draw(); }));
    };
    draw();
  }

  function playLive(ch) {
    if (!ch) return;
    openPlayer("🔴 " + ch.name);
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
    return { item, synopsis: s.description || "", genre: s.genre || "", seasons, se: seasons.length ? seasons[0].se : 0, ep: seasons.length ? seasons[0].eps[0] : 0 };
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
    if (current !== d || !vs.length) return;
    const el = document.getElementById("versions");
    if (el) el.innerHTML = '<h4>Other versions</h4><div class="chips">' +
      vs.slice(0, 12).map((v) => '<a class="chip" data-f href="' + linkOf(v) + '">' + esc([cleanName(v.title), tagOf(v.title)].filter(Boolean).join(" · ").slice(0, 48)) + "</a>").join("") + "</div>";
  }

  function renderDetail() {
    const d = current;
    const it = d.item;
    const inList = store.get("cd_list", []).some((x) => x.src === it.src && x.id === it.id);
    const cur = d.seasons.find((s) => s.se === d.se);
    view.innerHTML =
      '<div class="detail">' +
      (it.poster ? '<div class="backdrop"><img referrerpolicy="no-referrer" alt="" src="' + esc(it.backdrop || it.poster) + '"></div>' : "") +
      '<div class="dwrap">' +
      '<div class="dposter">' + (it.poster ? '<img referrerpolicy="no-referrer" alt="" src="' + esc(it.poster) + '">' : "") + "</div>" +
      '<div class="dinfo"><h1>' + esc(it.title) + "</h1>" +
      '<div class="meta">' + [it.year, it.kind === "series" ? "Series" : it.kind === "anime" ? "Anime" : "Movie", it.rating && "★ " + it.rating, d.genre]
        .filter(Boolean).map((m) => "<span>" + esc(m) + "</span>").join("") + "</div>" +
      (d.synopsis ? '<p class="syn">' + esc(d.synopsis) + "</p>" : "") +
      '<button class="btn play" id="playBtn" data-f>▶ ' + (d.seasons.length ? "Play S" + d.se + " E" + d.ep : "Play") + "</button>" +
      '<button class="btn" id="dlBtn" data-f>⬇ Download</button>' +
      '<button class="btn" id="listBtn" data-f>' + (inList ? "✓ In My List" : "+ My List") + "</button>" +
      '<a class="btn" href="/app" data-f>📲 Get the App</a>' +
      "</div></div>" +
      (d.seasons.length > 1 ? '<div class="sec"><h4>Season</h4><div class="chips">' +
        d.seasons.map((s) => '<button class="chip' + (s.se === d.se ? " on" : "") + '" data-se="' + s.se + '" data-f>Season ' + s.se + "</button>").join("") + "</div></div>" : "") +
      (cur ? '<div class="sec"><h4>Episodes · ' + cur.eps.length + '</h4><div class="chips">' +
        cur.eps.map((e) => '<button class="chip ep' + (e === d.ep ? " on" : "") + '" data-ep="' + e + '" data-f>' + String(e).padStart(2, "0") + "</button>").join("") + "</div></div>" : "") +
      '<div class="sec" id="versions"></div>' +
      "</div>";
    document.getElementById("playBtn").onclick = () => play(d.se, d.ep);
    document.getElementById("dlBtn").onclick = () => openDownloads(d.se, d.ep);
    document.getElementById("listBtn").onclick = () => {
      const list = store.get("cd_list", []).filter((x) => !(x.src === it.src && x.id === it.id));
      if (!inList) list.unshift(it);
      store.set("cd_list", list.slice(0, 200));
      renderDetail();
    };
    view.querySelectorAll("[data-se]").forEach((b) => (b.onclick = () => {
      const s = d.seasons.find((x) => x.se === Number(b.dataset.se));
      d.se = s.se; d.ep = s.eps[0]; renderDetail();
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
      return (data.streams || []).filter((s) => s && s.url).map((s) => ({
        url: s.url, ref,
        label: (s.resolutions ? s.resolutions + "p" : s.quality || "HD"),
        hls: /m3u8/i.test(s.url) || /hls/i.test(s.format || ""),
      }));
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
    openPlayer(it.title + (d.seasons.length ? " · S" + se + " E" + ep : ""));
    pMsg.hidden = false; pMsg.textContent = "Loading…"; pMsg.style.color = "";
    const labels = new Set();
    const options = (await streamOptions(d, se, ep)).sort((a, b) => qNum(b.label) - qNum(a.label))
      .filter((o) => !labels.has(o.label) && labels.add(o.label));
    if (!options.length) { pMsg.style.color = "#fecaca"; pMsg.textContent = "No video found for this one right now. Try another version or come back later."; return; }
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

  function load(opt, at, tries, direct) {
    pMsg.hidden = true;
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute("src");
    const fail = () => {
      // HLS through the relay failed: try the host directly once.
      if (opt.hls && !direct && !opt.mustRelay && window.Hls && Hls.isSupported()) { load(opt, at, tries, true); return; }
      if (opt.hls && direct === true && playing && playing.live && !opt.triedRelay) { opt.triedRelay = true; load(opt, at, tries, false); return; }
      // Try the next quality when one doesn't play.
      const i = Number(pQuality.value);
      if (playing && i + 1 < playing.options.length && tries < 4) {
        pQuality.value = String(i + 1);
        load(playing.options[i + 1], video.currentTime || at, tries + 1);
      } else {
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
      video.src = relay(opt.url, opt.ref);
      video.onerror = fail;
      video.onloadedmetadata = () => { if (at > 5) video.currentTime = at; video.play().catch(() => {}); };
    }
  }

  pQuality.onchange = () => { if (playing) load(playing.options[Number(pQuality.value)], video.currentTime, 0); };
  let lastSave = 0;
  video.addEventListener("timeupdate", () => {
    if (!playing || playing.live || Date.now() - lastSave < 5000) return;
    lastSave = Date.now();
    const pos = store.get("cd_pos", {});
    pos[playing.key] = video.duration && video.currentTime > video.duration - 60 ? 0 : Math.floor(video.currentTime);
    const keys = Object.keys(pos);
    if (keys.length > 300) delete pos[keys[0]];
    store.set("cd_pos", pos);
  });
  // Next episode when one ends.
  video.addEventListener("ended", () => {
    if (!playing || playing.live || !current || !current.seasons.length) return;
    const s = current.seasons.find((x) => x.se === playing.se);
    const i = s ? s.eps.indexOf(playing.ep) : -1;
    if (s && i >= 0 && i + 1 < s.eps.length) { current.ep = s.eps[i + 1]; play(s.se, current.ep); }
    else {
      const ns = current.seasons.find((x) => x.se > playing.se);
      if (ns) { current.se = ns.se; current.ep = ns.eps[0]; play(ns.se, ns.eps[0]); }
    }
  });

  // ---------- downloads ----------
  /** Shows the downloadable files (MP4) of this film / episode; each one saves through the relay. */
  async function openDownloads(se, ep) {
    const d = current;
    const name = cleanName(d.item.title) + (d.seasons.length ? " S" + String(se).padStart(2, "0") + "E" + String(ep).padStart(2, "0") : "");
    const box = document.createElement("div");
    box.className = "sheet";
    box.innerHTML = '<div class="sheet-box" role="dialog" aria-label="Download"><div class="sheet-head"><b>Download · ' + esc(name) + '</b>' +
      '<button class="pbtn" data-f aria-label="Close">✕</button></div><div class="sheet-body"><p class="empty">Finding files…</p></div></div>';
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
          '<a class="chip" data-f download="' + esc(name) + '.mp4" href="' + esc(relay(o.url, o.ref) + "&dl=1&name=" + enc(name + " " + o.label)) + '">⬇ ' + esc(o.label) + "</a>").join("") + "</div>" +
        '<p class="note">The file saves to your Downloads folder.</p>'
      : '<p class="empty">This one can only be streamed right now. The Cinedor app can save it for offline viewing.</p><a class="btn play" href="/app" data-f>📲 Get the App</a>';
  }

  function openPlayer(title) {
    pTitle.textContent = title;
    player.hidden = false;
    document.body.style.overflow = "hidden";
    setTimeout(() => video.focus(), 50);
  }
  function closePlayer() {
    if (player.hidden) return false;
    if (hls) { hls.destroy(); hls = null; }
    video.pause(); video.removeAttribute("src"); video.load();
    player.hidden = true;
    document.body.style.overflow = "";
    if (current && document.getElementById("playBtn")) renderDetail();
    return true;
  }
  document.getElementById("pClose").onclick = closePlayer;
  document.getElementById("pDl").onclick = () => { if (playing && !playing.live && current) { video.pause(); openDownloads(playing.se, playing.ep); } };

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
  function route() {
    closePlayer();
    clearInterval(heroTimer);
    if (pageCleanup) { pageCleanup(); pageCleanup = null; }
    const h = location.hash.replace(/^#/, "") || "/";
    const [path, query] = h.split("?");
    const parts = path.split("/").filter(Boolean);
    const tab = parts[0] || "home";
    document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
    window.scrollTo(0, 0);
    if (tab !== "search" && document.activeElement !== q) q.value = "";
    if (!parts.length) homePage();
    else if (tab === "movies" || tab === "series" || tab === "anime") categoryPage(tab);
    else if (tab === "mylist") myListPage();
    else if (tab === "live") tvPage();
    else if (tab === "search") { const term = decodeURIComponent(parts.slice(1).join("/")); if (q.value !== term) q.value = term; searchPage(term); }
    else if (tab === "t" && parts.length >= 3) detailPage(parts[1], decodeURIComponent(parts.slice(2).join("/")), new URLSearchParams(query || ""));
    else homePage();
  }
  window.addEventListener("hashchange", route);

  // ---------- TV remote / keyboard: arrow keys move between items ----------
  function focusables() {
    const sheet = document.querySelector(".sheet");
    const root = sheet || (player.hidden ? document : player);
    return [...root.querySelectorAll("[data-f], .tabs a, .brand, .getapp, #q, .pbtn, .psel, video")]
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
})();
