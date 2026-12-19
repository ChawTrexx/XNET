// Supabase & UI Logic
// - Multi-Audio / Multi-Language Merge (Hindi Dub + Eng Dub = 1 Series)
// - 10 videos per page pagination
// - Auto-detect: Eng Dub, Hindi Dub, Multi Audio, Drama, K-Drama, C-Drama
(() => {
  "use strict";

  const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
  const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";
  const FALLBACK_THUMB = "https://via.placeholder.com/600x400/141923/f4b41a?text=Anime+Hub";
  const PAGE_SIZE = 10; // ✅ 10 videos per page

  const WATCHLIST_KEY = "animehub_mylist";
  const WATCHED_KEY = "animehub_watched";
  const WATCHED_IDS_KEY = "animehub_watched_ids";

  // ---- State ----
  let VIDEOS = [];
  let SERIES = [];
  let ORDERED_SERIES = [];
  let HERO_LIST = [];
  let heroIndex = 0;
  let heroTimer = null;
  let currentPage = 1;
  let currentChip = "all";
  let myList = loadMyList();
  let searchDebounce = null;

  // ---- DOM Cache ----
  const $ = (id) => document.getElementById(id);
  const dom = {
    heroTrack: $("heroTrack"),
    top10Carousel: $("top10Carousel"),
    latestPopularGrid: $("latestPopularGrid"),
    paginationBar: $("paginationBar"),
    latestPopularHeading: $("latestPopularHeading"),
    nextUpText: $("nextUpText"),
    homeView: $("homeView"),
    gridView: $("gridView"),
    gridViewTitle: $("gridViewTitle"),
    gridContainer: $("gridContainer"),
    drawerListCount: $("drawerListCount"),
    sideDrawer: $("sideDrawer"),
    drawerBackdrop: $("drawerBackdrop"),
    searchBarWrap: $("searchBarWrap"),
    searchInput: $("searchInput"),
    detailsModal: $("detailsModal"),
    modalTitle: $("modalTitle"),
    modalMeta: $("modalMeta"),
    modalDesc: $("modalDesc"),
    modalWatchLink: $("modalWatchLink"),
    modalListBtn: $("modalListBtn"),
    modalShareBtn: $("modalShareBtn"),
    snowCanvas: $("snowCanvas")
  };

  // ---- Storage Helpers ----
  function readStorageArray(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw
        .map(item => {
          if (typeof item === "string" || typeof item === "number") return String(item).trim();
          if (item && typeof item === "object") {
            return String(item.series_title || item.title || item.name || item.id || "").trim();
          }
          return "";
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  function loadMyList() {
    const manualList = readStorageArray(WATCHLIST_KEY);
    const watchedList = readStorageArray(WATCHED_KEY);
    return [...new Set([...manualList, ...watchedList])];
  }

  function saveMyList() {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify([...new Set(myList)]));
    } catch {}
  }

  // ---- Utils ----
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function safeImage(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
    } catch {}
    return FALLBACK_THUMB;
  }

  function formatRating(views) {
    const v = Number(views || 0);
    if (v <= 0) return "8.5";
    const score = Math.min(9.7, 6.5 + Math.log10(v + 1) * 0.65);
    return score.toFixed(1);
  }

  function formatViews(views) {
    const v = Number(views || 0);
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
    return String(v);
  }

  function timeAgo(timestamp) {
    if (!timestamp) return "New";
    const diff = Math.floor((Date.now() - timestamp) / 1000);
    if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  // ---- Non-Hero Static GIF Freeze (Safety fallback) ----
  const staticGifCache = new Map();

  function isGifUrl(url) {
    if (!url) return false;
    try {
      const u = new URL(url, window.location.origin);
      return /\.gif$/i.test(u.pathname);
    } catch {
      return /\.gif(\?|#|$)/i.test(String(url));
    }
  }

  function loadImageElement(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Image load failed"));
      img.src = url;
    });
  }

  function createStaticGifPlaceholder(url, alt, className) {
    const safeUrl = safeImage(url);

    if (!isGifUrl(safeUrl)) {
      return `<img src="${escapeHtml(safeUrl)}" loading="lazy" alt="${escapeHtml(alt)}" class="${className}" />`;
    }

    const blank =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

    return `<img src="${blank}" data-static-gif="${escapeHtml(safeUrl)}" loading="lazy" alt="${escapeHtml(alt)}" class="${className} static-gif-pending" />`;
  }

  async function freezeSingleGif(imgEl) {
    const srcUrl = imgEl.dataset.staticGif;
    if (!srcUrl || !imgEl.isConnected) return;

    try {
      let staticDataUrl = staticGifCache.get(srcUrl);

      if (!staticDataUrl) {
        try {
          const res = await fetch(srcUrl, { mode: "cors" });
          if (!res.ok) throw new Error("Fetch failed");

          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);

          try {
            const tempImg = await loadImageElement(blobUrl);
            const canvas = document.createElement("canvas");
            canvas.width = tempImg.naturalWidth || 600;
            canvas.height = tempImg.naturalHeight || 900;

            const ctx = canvas.getContext("2d");
            ctx.drawImage(tempImg, 0, 0, canvas.width, canvas.height);

            const webp = canvas.toDataURL("image/webp", 0.88);
            staticDataUrl = webp.startsWith("data:image/webp")
              ? webp
              : canvas.toDataURL("image/png");
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
        } catch {
          staticDataUrl = null;
        }

        if (staticDataUrl) {
          staticGifCache.set(srcUrl, staticDataUrl);
        }
      }

      if (staticDataUrl) {
        imgEl.src = staticDataUrl;
        imgEl.classList.remove("static-gif-pending");
        delete imgEl.dataset.staticGif;
        return;
      }

      const tempImg = await loadImageElement(srcUrl);
      const canvas = document.createElement("canvas");
      const DPR = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(360 * DPR);
      canvas.height = Math.round(540 * DPR);

      const ctx = canvas.getContext("2d");
      const sw = tempImg.naturalWidth || 1;
      const sh = tempImg.naturalHeight || 1;
      const srcRatio = sw / sh;
      const dstRatio = 2 / 3;

      let sx = 0, sy = 0, cw = sw, ch = sh;
      if (srcRatio > dstRatio) {
        cw = sh * dstRatio;
        sx = (sw - cw) / 2;
      } else {
        ch = sw / dstRatio;
        sy = (sh - ch) / 2;
      }

      ctx.drawImage(tempImg, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);

      canvas.className = imgEl.className
        .replace("static-gif-pending", "")
        .replace("object-cover", "")
        .trim();

      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", imgEl.alt || "");

      imgEl.replaceWith(canvas);
    } catch (err) {
      console.error("Static GIF freeze failed:", err);
      imgEl.src = FALLBACK_THUMB;
      imgEl.classList.remove("static-gif-pending");
      delete imgEl.dataset.staticGif;
    }
  }

  function hydrateStaticGifs(container) {
    if (!container) return;
    container.querySelectorAll("img[data-static-gif]").forEach(imgEl => {
      freezeSingleGif(imgEl);
    });
  }

  // ---- Auto-Detection Patterns ----
  const ENG_PATTERNS = [
    /\beng(lish)?\s*dub(bed)?\b/i,
    /\beng\.?\s*dub\b/i,
    /\bdual\s*audio\b/i,
    /\bmulti\s*audio\b/i,
    /\[eng\s*dub\]/i,
    /\[english\s*dub\]/i,
    /\[eng\s*dubbed\]/i
  ];

  const HINDI_PATTERNS = [
    /\bhindi\s*dub(bed)?\b/i,
    /\bhindi\s*audio\b/i,
    /\bmulti\s*audio\b/i,
    /\[hindi\s*dub\]/i,
    /\[hindi\s*dubbed\]/i
  ];

  const DRAMA_PATTERNS = [
    /\bdrama\b/i,
    /\bromance\b/i,
    /\bromantic\b/i,
    /\bslice\s*of\s*life\b/i,
    /\bemotional\b/i,
    /\btragedy\b/i,
    /\bheartbreak\b/i,
    /\blove\s*story\b/i,
    /\bshoujo\b/i,
    /\bteen\s*drama\b/i,
    /\bsad\s*story\b/i
  ];

  function detectDramaOrigin(haystack) {
    let korean = 0;
    let chinese = 0;

    if (/\bkdrama\b|\bk[\s-]?drama\b/i.test(haystack)) korean += 3;
    if (/\bcdrama\b|\bc[\s-]?drama\b/i.test(haystack)) chinese += 3;

    if (/\bkorean\b/i.test(haystack) && /\bdrama\b/i.test(haystack)) korean += 2;
    if (/\bchinese\b/i.test(haystack) && /\bdrama\b/i.test(haystack)) chinese += 2;

    if (/\b(kbs|sbs|mbc|tvn|jtbc|ocn|ena|mbn|chosun)\b/i.test(haystack)) korean += 2;
    if (/\b(cctv|iqiyi|youku|tencent|wetv|mango\s*tv|bilibili|hunan\s*tv|zhejiang\s*tv)\b/i.test(haystack)) chinese += 2;
    if (/\b(wuxia|xianxia|xuanhuan|cultivation|hanfu|daoism)\b/i.test(haystack)) chinese += 2;

    if (korean === 0 && chinese === 0) return null;
    if (korean > chinese) return "korean";
    if (chinese > korean) return "chinese";
    return null;
  }

  function detectCategories(series) {
    // Combine raw titles (all language uploads) + episodes so both Hindi & Eng are detected
    const rawTitlesHay = (series.rawTitles || [series.series_title || ""]).join(" ");
    const episodesHay = (series.episodes || [])
      .map(ep => [ep.title || "", ep.description || "", ep.series_title || "", ep.language || ""].join(" "))
      .join(" ");

    const haystack = `${rawTitlesHay} ${episodesHay}`.toLowerCase();

    const isEng = ENG_PATTERNS.some(re => re.test(haystack));
    const isHindi = HINDI_PATTERNS.some(re => re.test(haystack));

    let dub_lang = null;
    if (isEng && isHindi) dub_lang = "both";
    else if (isEng) dub_lang = "eng";
    else if (isHindi) dub_lang = "hindi";

    const drama_origin = detectDramaOrigin(haystack);

    const genres = [];
    if (DRAMA_PATTERNS.some(re => re.test(haystack)) || drama_origin) {
      genres.push("drama");
    }

    return { dub_lang, genres, drama_origin };
  }

  function dubLabelText(lang) {
    if (lang === "both") return "[Multi Audio]";
    if (lang === "eng") return "[Eng Dub]";
    if (lang === "hindi") return "[Hindi Dub]";
    return "";
  }

  function dramaLabelText(origin) {
    if (origin === "korean") return "[K-Drama]";
    if (origin === "chinese") return "[C-Drama]";
    return "";
  }

  function buildTitlePrefix(series) {
    const parts = [];
    if (series.dub_label) parts.push(series.dub_label);
    if (series.drama_label) parts.push(series.drama_label);
    return parts.join(" ");
  }

  // Strip language/dub tags & season zero-padding for grouping key
  function stripLanguageTags(raw) {
    return String(raw || "")
      .replace(
        /[\[\(]\s*(?:hindi|english|eng|hin|japanese|jpn|sub|subbed|dub|dubbed|dual\s*audio|multi\s*audio)(?:\s*(?:dub|dubbed|sub|subbed|audio))?\s*[\]\)]/gi,
        " "
      )
      .replace(
        /\s*[-–—]\s*(?:hindi|english|eng|dual\s*audio|multi\s*audio)(?:\s*(?:dub|dubbed|sub|subbed|audio))?\s*$/gi,
        " "
      )
      .replace(
        /\s+(?:hindi|english|eng|dual\s*audio|multi\s*audio)(?:\s*(?:dub|dubbed|sub|subbed|audio))?\s*$/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
  }

  function makeGroupKey(raw) {
    const base = stripLanguageTags(raw);
    return (base || String(raw || ""))
      .toLowerCase()
      .replace(/\bseason\s*0+(\d+)\b/g, "season $1")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // ✅ Clean display title: 1 prefix only, no duplicate labels
  function buildDisplayTitle(series) {
    const prefix = buildTitlePrefix(series);
    let base = String(series.base_title || series.series_title || "").trim();

    if (prefix) {
      base = base
        .replace(
          /\[(eng(lish)?\s*dub(bed)?|hindi\s*dub(bed)?|k[\s-]?drama|c[\s-]?drama|multi\s*audio|dual\s*audio)\]/gi,
          ""
        )
        .replace(/\s+/g, " ")
        .trim();
    }

    if (!base) base = series.series_title || "";
    return prefix ? `${prefix} ${base}` : base;
  }

  function buildBadgesHtml(series) {
    const badges = [];

    if (series.dub_lang === "both") {
      badges.push('<span class="dub-badge eng">Eng Dub</span>');
      badges.push('<span class="dub-badge hindi">Hindi Dub</span>');
    } else if (series.dub_lang === "eng") {
      badges.push('<span class="dub-badge eng">Eng Dub</span>');
    } else if (series.dub_lang === "hindi") {
      badges.push('<span class="dub-badge hindi">Hindi Dub</span>');
    }

    if (series.drama_origin === "korean") badges.push('<span class="dub-badge kdrama">K-Drama</span>');
    else if (series.drama_origin === "chinese") badges.push('<span class="dub-badge cdrama">C-Drama</span>');

    if (!badges.length) return "";
    return `<div class="badge-stack">${badges.join("")}</div>`;
  }

  // ---- Watchlist ----
  function getAllWatchlistSeriesNames() {
    const titles = loadMyList();
    const watchedIds = new Set(readStorageArray(WATCHED_IDS_KEY));

    if (watchedIds.size && VIDEOS.length) {
      for (const vid of VIDEOS) {
        if (watchedIds.has(String(vid.id))) {
          const sName = String(vid.series_title || vid.title || "").trim();
          if (sName) titles.push(sName);
        }
      }
    }
    return [...new Set(titles)];
  }

  function getWatchlistSeries() {
    const allNames = getAllWatchlistSeriesNames();
    const keySet = new Set(
      allNames.map(t => makeGroupKey(t) || t.toLowerCase())
    );

    return SERIES.filter(s => {
      const key = makeGroupKey(s.base_title || s.series_title);
      const rawLower = String(s.series_title || "").toLowerCase();
      if (keySet.has(key) || keySet.has(rawLower)) return true;
      return (s.rawTitles || []).some(rt => keySet.has(makeGroupKey(rt) || rt.toLowerCase()));
    });
  }

  function updateWatchlistCountUI() {
    if (!dom.drawerListCount) return;
    const count = SERIES.length ? getWatchlistSeries().length : getAllWatchlistSeriesNames().length;
    dom.drawerListCount.textContent = String(count);
  }

  // ---- Data Grouping (Multi-Audio Merge) ----
  function groupSeries() {
    const groups = Object.create(null);

    for (const video of VIDEOS) {
      const rawSeriesName = String(video.series_title || video.title || "Untitled").trim();
      const key = makeGroupKey(rawSeriesName) || rawSeriesName.toLowerCase();

      if (!groups[key]) {
        groups[key] = {
          groupKey: key,
          series_title: stripLanguageTags(rawSeriesName) || rawSeriesName,
          base_title: stripLanguageTags(rawSeriesName) || rawSeriesName,
          rawTitles: new Set(),
          episodes: [],
          total_views: 0,
          latest_date: 0,
          oldest_date: Infinity
        };
      }

      const group = groups[key];
      group.rawTitles.add(rawSeriesName);
      group.episodes.push(video);
      group.total_views += Number(video.views || 0);

      const ts = new Date(video.created_at).getTime() || 0;
      if (ts > group.latest_date) group.latest_date = ts;
      if (ts < group.oldest_date) group.oldest_date = ts;
    }

    SERIES = Object.values(groups).map(group => {
      group.episodes.sort((a, b) => {
        const epDiff = Number(a.episode_number || 999999) - Number(b.episode_number || 999999);
        if (epDiff !== 0) return epDiff;
        return (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0);
      });

      // Unique episodes map by episode_number (so 12 Hindi + 12 Eng = 12 EPs, not 24)
      const uniqueByEp = new Map();
      for (const ep of group.episodes) {
        const num = Number(ep.episode_number || 0);
        if (!uniqueByEp.has(num)) uniqueByEp.set(num, []);
        uniqueByEp.get(num).push(ep);
      }

      const uniqueEpNumbers = [...uniqueByEp.keys()].sort((a, b) => a - b);
      const epCount = uniqueEpNumbers.length || group.episodes.length;

      const firstEpList = uniqueByEp.get(1) || uniqueByEp.get(uniqueEpNumbers[0]) || group.episodes;
      const secondEpList =
        uniqueByEp.get(2) || uniqueByEp.get(uniqueEpNumbers[1]) || firstEpList;

      const firstEpisode = firstEpList[0] || group.episodes[0];
      const secondEpisode = secondEpList[0] || firstEpisode;

      const latestEpList =
        uniqueByEp.get(uniqueEpNumbers[uniqueEpNumbers.length - 1]) || group.episodes;
      const latestEpisode = latestEpList[0] || group.episodes[group.episodes.length - 1];

      const safeOldest = Number.isFinite(group.oldest_date) ? group.oldest_date : 0;

      const built = {
        ...group,
        rawTitles: [...group.rawTitles],
        oldest_date: safeOldest,
        firstEpisode,
        secondEpisode,
        latestEpisode,
        epCount,
        rating: formatRating(group.total_views),
        year: group.latest_date ? new Date(group.latest_date).getFullYear() : "2026"
      };

      const cats = detectCategories(built);
      built.dub_lang = cats.dub_lang;
      built.dub_label = dubLabelText(cats.dub_lang);
      built.genres = cats.genres;
      built.drama_origin = cats.drama_origin;
      built.drama_label = dramaLabelText(cats.drama_origin);
      return built;
    });
  }

  // ---- Fetch ----
  async function fetchVideos() {
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/videos?select=*&order=created_at.desc&limit=1000`,
        {
          headers: {
            apikey: API_KEY,
            Authorization: `Bearer ${API_KEY}`
          }
        }
      );

      if (!res.ok) throw new Error(await res.text());
      VIDEOS = await res.json();
      groupSeries();
      initUI();
    } catch (err) {
      console.error("Supabase Error:", err);
      if (dom.heroTrack) {
        dom.heroTrack.style.width = "100%";
        dom.heroTrack.innerHTML = `
          <div class="relative w-full h-full flex-none flex items-center px-5 bg-surface">
            <h1 class="font-black uppercase text-xl text-white">Unable to load</h1>
          </div>
        `;
      }
    }
  }

  // ---- Hero (Banner: Episode 1 / GIF plays here) ----
  function renderHeroSlides() {
    if (!dom.heroTrack || !HERO_LIST.length) return;

    const len = HERO_LIST.length;
    dom.heroTrack.style.width = `${len * 100}%`;
    const slideWidthPercent = (100 / len).toFixed(4);

    dom.heroTrack.innerHTML = HERO_LIST.map(item => {
      const ep = item.firstEpisode || item.latestEpisode;
      const watchUrl = `Watch.html?id=${encodeURIComponent(ep.id)}`;
      const thumbUrl = safeImage(ep.thumbnail);
      const displayTitle = buildDisplayTitle(item);

      return `
        <div style="width:${slideWidthPercent}%" class="relative h-full flex-none overflow-hidden bg-surface">
          <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.series_title)}" class="absolute inset-0 w-full h-full object-cover object-center block" />
          <div class="absolute inset-0 bg-gradient-to-r from-bg/95 via-bg/55 to-transparent z-[1]"></div>
          <div class="absolute inset-0 bg-gradient-to-t from-bg/65 via-transparent to-black/20 z-[1]"></div>

          <div class="absolute inset-y-0 left-0 z-[2] flex flex-col justify-center px-5 max-w-[74%]">
            <h1 class="font-black uppercase text-[clamp(21px,5.4vw,30px)] leading-[1.06] tracking-tight text-white mb-2.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] line-clamp-3">
              ${escapeHtml(displayTitle)}
            </h1>

            <div class="flex items-center gap-3.5 mb-4 text-sm font-extrabold drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
              <span class="text-gold inline-flex items-center gap-1">★ ${escapeHtml(item.rating)}</span>
              <span class="text-white/95">${escapeHtml(item.year)}</span>
            </div>

            <div>
              <a href="${escapeHtml(watchUrl)}" class="inline-flex items-center gap-2.5 bg-gold hover:bg-goldDark text-gray-950 font-extrabold text-sm px-5 py-2.5 rounded-lg shadow-lg active:scale-[0.98] transition">
                <span class="text-xs">▶</span>
                <span>Watch Now</span>
              </a>
            </div>
          </div>
        </div>
      `;
    }).join("");

    updateHero(0);
  }

  function updateHero(index) {
    if (!HERO_LIST.length || !dom.heroTrack) return;
    heroIndex = (index + HERO_LIST.length) % HERO_LIST.length;
    const offset = (heroIndex * (100 / HERO_LIST.length)).toFixed(4);
    dom.heroTrack.style.transform = `translate3d(-${offset}%, 0, 0)`;
  }

  function startHeroAutoSlide() {
    clearInterval(heroTimer);
    if (HERO_LIST.length > 1) {
      heroTimer = setInterval(() => updateHero(heroIndex + 1), 10000);
    }
  }

  // ---- Cards (Baki sab me Episode 2 ka thumbnail) ----
  function createTop10SeriesCard(series, rank) {
    const linkEp = series.firstEpisode || series.latestEpisode;
    const coverEp = series.secondEpisode || series.firstEpisode || series.latestEpisode;
    const url = `Watch.html?id=${encodeURIComponent(linkEp.id)}`;
    const title = series.series_title;
    const totalViews = Number(series.total_views || 0);
    const epCount = series.epCount || series.episodes.length;
    const rankSizeClass = rank >= 10 ? "text-[48px] -left-2.5" : "text-[58px] -left-1.5";

    return `
      <a href="${url}" title="${escapeHtml(title)} (${totalViews.toLocaleString()} total views · ${epCount} Eps)" class="relative flex-none w-[132px] snap-start no-underline text-inherit group pl-3 flex flex-col">
        <div class="relative w-full aspect-[2/3] rounded-xl overflow-hidden bg-surface border border-white/10 shadow-lg group-hover:border-gold/50 transition duration-300">
          ${createStaticGifPlaceholder(
            coverEp.thumbnail,
            title,
            "w-full h-full object-cover block group-hover:scale-105 transition duration-300"
          )}
          <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-black/30"></div>

          ${buildBadgesHtml(series)}

          <div class="absolute top-1.5 right-1.5 bg-bg/85 backdrop-blur-xs px-1.5 py-0.5 rounded-full text-[10px] font-extrabold text-white border border-white/15">
            ★ ${series.rating}
          </div>

          <div class="absolute bottom-1.5 right-1.5 bg-gold/95 text-gray-950 px-1.5 py-0.5 rounded text-[9.5px] font-black tracking-wide shadow">
            ${epCount} ${epCount === 1 ? "EP" : "EPS"}
          </div>
        </div>

        <div class="mt-2 pl-5 pr-0.5">
          <div class="text-xs font-bold text-gray-100 group-hover:text-gold truncate transition">
            ${escapeHtml(title)}
          </div>
          <div class="text-[10px] text-gray-400 truncate">
            👁 ${formatViews(totalViews)}
          </div>
        </div>

        <span class="rank-num absolute bottom-1.5 ${rankSizeClass} z-10">${rank}</span>
      </a>
    `;
  }

  function createCatalogCard(series) {
    const targetEp = series.firstEpisode || series.latestEpisode;
    const thumbEp = series.secondEpisode || series.firstEpisode || series.latestEpisode;
    const displayEp = series.latestEpisode || series.firstEpisode;
    const url = `Watch.html?id=${encodeURIComponent(targetEp.id)}`;
    const epNum = displayEp.episode_number
      ? String(displayEp.episode_number).padStart(2, "0")
      : String(series.epCount || series.episodes.length).padStart(2, "0");

    const subtitle = `${buildDisplayTitle(series)} (Season 1) [Ep${epNum} Added]`;

    return `
      <a href="${url}" class="no-underline text-inherit flex flex-col group">
        <div class="relative w-full aspect-[2/3] rounded-lg overflow-hidden bg-surface mb-2 border border-white/10">
          ${createStaticGifPlaceholder(
            thumbEp.thumbnail,
            series.series_title,
            "w-full h-full object-cover block group-hover:scale-105 transition duration-300"
          )}
          ${buildBadgesHtml(series)}
        </div>
        <div class="text-xs font-semibold text-gray-100 leading-[1.35] line-clamp-3">
          ${escapeHtml(subtitle)}
        </div>
      </a>
    `;
  }

  // ---- Chips ----
  const CHIPS = {
    all: {
      label: "All Anime",
      heading: 'ALL <span class="text-gray-400 font-bold">/</span> ANIME',
      source: () => SERIES,
      sort: (a, b) => a.series_title.localeCompare(b.series_title)
    },
    engdub: {
      label: "Eng Dub",
      heading: 'ENG DUB <span class="text-gray-400 font-bold">/</span> TRENDING',
      source: () => SERIES.filter(s => s.dub_lang === "eng" || s.dub_lang === "both"),
      sort: (a, b) => b.total_views - a.total_views
    },
    hindidub: {
      label: "Hindi Dub",
      heading: 'HINDI DUB <span class="text-gray-400 font-bold">/</span> LATEST',
      source: () => SERIES.filter(s => s.dub_lang === "hindi" || s.dub_lang === "both"),
      sort: (a, b) => b.latest_date - a.latest_date
    },
    drama: {
      label: "Drama",
      heading: 'DRAMA <span class="text-gray-400 font-bold">/</span> ALL',
      source: () => SERIES.filter(s => s.genres && s.genres.includes("drama")),
      sort: (a, b) => b.total_views - a.total_views
    },
    mylist: {
      label: "My List",
      heading: 'MY <span class="text-gray-400 font-bold">/</span> WATCHLIST',
      source: () => getWatchlistSeries(),
      sort: (a, b) => b.latest_date - a.latest_date
    }
  };

  function highlightChip(key) {
    document.querySelectorAll(".chip-btn").forEach(btn => {
      btn.classList.toggle("chip-active", btn.dataset.chip === key);
    });
  }

  function applyChip(chipKey) {
    const chip = CHIPS[chipKey];
    if (!chip) return;
    currentChip = chipKey;
    highlightChip(chipKey);
    ORDERED_SERIES = [...chip.source()].sort(chip.sort);
    dom.latestPopularHeading.innerHTML = chip.heading;
    renderCatalogPage(1);
  }

  // ---- Catalog ----
  function renderCatalogPage(page = 1) {
    const totalPages = Math.max(1, Math.ceil(ORDERED_SERIES.length / PAGE_SIZE));
    currentPage = Math.min(Math.max(1, page), totalPages);

    const start = (currentPage - 1) * PAGE_SIZE;
    const slice = ORDERED_SERIES.slice(start, start + PAGE_SIZE);

    dom.latestPopularGrid.innerHTML = slice.length
      ? slice.map(createCatalogCard).join("")
      : `<p class="text-gray-400 col-span-2 text-sm">No anime found in this category.</p>`;

    hydrateStaticGifs(dom.latestPopularGrid);
    renderPagination(totalPages);
  }

  function renderPagination(totalPages) {
    const bar = dom.paginationBar;
    if (totalPages <= 1) {
      bar.innerHTML = "";
      return;
    }

    const pages = totalPages <= 5
      ? Array.from({ length: totalPages }, (_, i) => i + 1)
      : [1, 2, 3, "...", totalPages];

    const btnBase =
      "min-w-[36px] h-9 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center border cursor-pointer transition";

    let html = pages.map(p => {
      if (p === "...") return `<span class="px-1.5 text-gray-400 text-xs font-bold">...</span>`;
      const active = p === currentPage;
      return `
        <button type="button" data-page="${p}" class="${btnBase} ${active
          ? "bg-gold text-gray-950 border-gold"
          : "bg-surface text-gray-200 border-white/10 hover:border-white/25"}">
          ${p}
        </button>
      `;
    }).join("");

    if (currentPage < totalPages) {
      html += `
        <button type="button" data-page="${currentPage + 1}" class="${btnBase} bg-surface text-gray-200 border-white/10 hover:border-white/25 gap-1">
          <span>Next</span>
          <span>»</span>
        </button>
      `;
    }

    bar.innerHTML = html;
    bar.onclick = (e) => {
      const btn = e.target.closest("button[data-page]");
      if (!btn) return;
      renderCatalogPage(Number(btn.dataset.page));
      dom.latestPopularHeading.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }

  // ---- Init ----
  function initUI() {
    updateWatchlistCountUI();
    if (!VIDEOS.length) return;

    const byRecent = [...SERIES].sort((a, b) => b.latest_date - a.latest_date);
    const byTrendingSeries = [...SERIES].sort((a, b) => b.total_views - a.total_views);
    const top10SeriesByViews = byTrendingSeries.slice(0, 10);

    dom.top10Carousel.innerHTML = top10SeriesByViews
      .map((series, idx) => createTop10SeriesCard(series, idx + 1))
      .join("");

    hydrateStaticGifs(dom.top10Carousel);

    HERO_LIST = byTrendingSeries.slice(0, 6);
    renderHeroSlides();
    startHeroAutoSlide();

    const latestSeries = byRecent[0];
    if (latestSeries && dom.nextUpText) {
      const epNum = latestSeries.latestEpisode.episode_number || latestSeries.epCount || latestSeries.episodes.length;
      dom.nextUpText.textContent =
        `${latestSeries.series_title} · Ep ${epNum} (${timeAgo(latestSeries.latest_date)})`;
    }

    applyChip("all");
  }

  // ---- Watchlist Toggle ----
  function toggleMyList(title) {
    const targetKey = makeGroupKey(title) || title.toLowerCase();
    const exists = myList.some(t => (makeGroupKey(t) || t.toLowerCase()) === targetKey);
    myList = exists
      ? myList.filter(t => (makeGroupKey(t) || t.toLowerCase()) !== targetKey)
      : [...myList, title];
    saveMyList();
    updateWatchlistCountUI();
  }

  // ---- Details Modal ----
  function openDetailsModal(series) {
    const ep = series.firstEpisode;
    const cleanTitle = series.base_title || series.series_title;

    dom.modalTitle.textContent = buildDisplayTitle(series);

    dom.modalMeta.textContent = `★ ${series.rating} • ${series.year} • ${series.epCount || series.episodes.length} Episodes • ${series.total_views.toLocaleString()} Views`;
    dom.modalDesc.textContent =
      ep.description || "Click Watch Now to start streaming episodes from this series.";
    dom.modalWatchLink.href = `Watch.html?id=${encodeURIComponent(ep.id)}`;

    const refreshListBtn = () => {
      const targetKey = makeGroupKey(cleanTitle);
      const saved = myList.some(t => (makeGroupKey(t) || t.toLowerCase()) === targetKey);
      dom.modalListBtn.textContent = saved ? "✓ Saved" : "+ List";
    };
    refreshListBtn();
    dom.modalListBtn.onclick = () => {
      toggleMyList(cleanTitle);
      refreshListBtn();
    };

    dom.modalShareBtn.onclick = () => shareSeries(series);

    dom.detailsModal.classList.remove("hidden");
    dom.detailsModal.classList.add("flex");
  }

  function closeDetailsModal() {
    dom.detailsModal.classList.add("hidden");
    dom.detailsModal.classList.remove("flex");
  }

  async function shareSeries(series) {
    const url = `${window.location.origin}/Watch.html?id=${encodeURIComponent(series.firstEpisode.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: series.base_title || series.series_title, text: `${series.base_title || series.series_title}\n${url}` });
      } else {
        prompt("Copy Link:", url);
      }
    } catch {}
  }

  // ---- Views ----
  function showGrid(title, items) {
    dom.homeView.classList.add("hidden");
    dom.gridView.classList.remove("hidden");
    dom.gridViewTitle.textContent = title;
    dom.gridContainer.innerHTML = items.length
      ? items.map(createCatalogCard).join("")
      : `<p class="text-gray-400 col-span-2 text-sm">No anime found in this category.</p>`;

    hydrateStaticGifs(dom.gridContainer);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showHome() {
    dom.gridView.classList.add("hidden");
    dom.homeView.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---- Drawer ----
  function openDrawer() {
    dom.drawerBackdrop.classList.remove("hidden");
    dom.sideDrawer.classList.remove("translate-x-full");
  }

  function closeDrawer() {
    dom.sideDrawer.classList.add("translate-x-full");
    dom.drawerBackdrop.classList.add("hidden");
  }

  // ---- Category helpers ----
  function getEngDubSeries() {
    return SERIES.filter(s => s.dub_lang === "eng" || s.dub_lang === "both");
  }
  function getHindiDubSeries() {
    return SERIES.filter(s => s.dub_lang === "hindi" || s.dub_lang === "both");
  }
  function getDramaSeries() {
    return SERIES.filter(s => s.genres && s.genres.includes("drama"));
  }
  function getKoreanDramaSeries() {
    return SERIES.filter(s => s.drama_origin === "korean");
  }
  function getChineseDramaSeries() {
    return SERIES.filter(s => s.drama_origin === "chinese");
  }

  function navigateSection(tab) {
    closeDrawer();
    const routes = {
      home: () => showHome(),
      anime: () =>
        showGrid("All Anime", [...SERIES].sort((a, b) => a.series_title.localeCompare(b.series_title))),
      recent: () => showGrid("Recently Added", [...SERIES].sort((a, b) => b.latest_date - a.latest_date)),
      classic: () => showGrid("Popular & Classic", [...SERIES].sort((a, b) => a.oldest_date - b.oldest_date)),
      mylist: () => showGrid("My Watchlist", getWatchlistSeries()),
      trending: () => showGrid("Trending & Top 10", [...SERIES].sort((a, b) => b.total_views - a.total_views)),
      engdub: () =>
        showGrid("[Eng Dub] Anime", getEngDubSeries().sort((a, b) => b.total_views - a.total_views)),
      hindidub: () =>
        showGrid("[Hindi Dub] Anime", getHindiDubSeries().sort((a, b) => b.latest_date - a.latest_date)),
      drama: () => showGrid("All Drama", getDramaSeries().sort((a, b) => b.total_views - a.total_views)),
      kdrama: () =>
        showGrid("K-Drama (Korean)", getKoreanDramaSeries().sort((a, b) => b.total_views - a.total_views)),
      cdrama: () =>
        showGrid("C-Drama (Chinese)", getChineseDramaSeries().sort((a, b) => b.total_views - a.total_views))
    };
    routes[tab]?.();
  }

  // ---- Events ----
  function bindEvents() {
    $("closeModalBtn").onclick = closeDetailsModal;

    $("openMenuBtn").onclick = openDrawer;
    $("closeMenuBtn").onclick = closeDrawer;
    dom.drawerBackdrop.onclick = closeDrawer;

    document.querySelectorAll(".drawer-nav").forEach(el => {
      el.onclick = () => {
        const tab = el.dataset.nav;
        if (tab) navigateSection(tab);
      };
    });

    document.querySelectorAll(".chip-btn").forEach(btn => {
      btn.onclick = () => {
        const chip = btn.dataset.chip;
        if (chip && CHIPS[chip]) applyChip(chip);
      };
    });

    $("heroPrev").onclick = () => {
      updateHero(heroIndex - 1);
      startHeroAutoSlide();
    };
    $("heroNext").onclick = () => {
      updateHero(heroIndex + 1);
      startHeroAutoSlide();
    };
    $("homeLogoBtn").onclick = e => {
      e.preventDefault();
      showHome();
    };
    $("backToHomeBtn").onclick = showHome;

    $("top10Prev").onclick = () => dom.top10Carousel.scrollBy({ left: -280, behavior: "smooth" });
    $("top10Next").onclick = () => dom.top10Carousel.scrollBy({ left: 280, behavior: "smooth" });

    document.querySelectorAll(".view-all").forEach(btn => {
      btn.onclick = () => {
        const map = {
          all: "anime",
          engdub: "engdub",
          hindidub: "hindidub",
          drama: "drama",
          mylist: "mylist"
        };
        navigateSection(map[currentChip] || "recent");
      };
    });

    $("toggleSearchBtn").onclick = () => {
      dom.searchBarWrap.classList.toggle("hidden");
      if (!dom.searchBarWrap.classList.contains("hidden")) dom.searchInput.focus();
    };

    $("closeSearchBtn").onclick = () => {
      dom.searchBarWrap.classList.add("hidden");
      dom.searchInput.value = "";
      showHome();
    };

    dom.searchInput.addEventListener("input", () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        const q = dom.searchInput.value.trim().toLowerCase();
        if (!q) {
          showHome();
          return;
        }
        const filtered = SERIES.filter(s => {
          let hay = [
            s.series_title || "",
            s.base_title || "",
            ...(s.rawTitles || []),
            s.dub_label || "",
            s.drama_label || "",
            (s.genres || []).join(" ")
          ].join(" ").toLowerCase();

          if (s.drama_origin === "korean") hay += " kdrama k-drama korean";
          if (s.drama_origin === "chinese") hay += " cdrama c-drama chinese";

          return hay.includes(q);
        });
        showGrid(`Search: "${dom.searchInput.value}"`, filtered);
      }, 200);
    });
  }

  // ---- Visibility & Storage ----
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInterval(heroTimer);
    } else if (HERO_LIST.length) {
      startHeroAutoSlide();
    }
  });

  window.addEventListener("storage", e => {
    if (e.key === WATCHLIST_KEY || e.key === WATCHED_KEY || e.key === WATCHED_IDS_KEY) {
      myList = loadMyList();
      updateWatchlistCountUI();
      if (currentChip === "mylist") applyChip("mylist");
    }
  });

  // ---- Snow Particles ----
  function initSnow() {
    const canvas = dom.snowCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let flakes = [];
    let running = true;
    let rafId = null;

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    function createFlakes() {
      flakes = Array.from({ length: 24 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: Math.random() * 2 + 1,
        d: Math.random() * 0.5 + 0.2
      }));
    }

    function draw() {
      if (!running) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
      ctx.beginPath();
      for (const f of flakes) {
        ctx.moveTo(f.x, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        f.y += f.d;
        if (f.y > canvas.height) {
          f.y = -5;
          f.x = Math.random() * canvas.width;
        }
      }
      ctx.fill();
      rafId = requestAnimationFrame(draw);
    }

    resize();
    createFlakes();
    draw();

    window.addEventListener("resize", resize, { passive: true });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(rafId);
      } else if (!running) {
        running = true;
        draw();
      }
    });
  }

  // ---- Boot ----
  bindEvents();
  initSnow();
  fetchVideos();
})();
