// Supabase & UI Logic
const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";
const FALLBACK_THUMB = "https://via.placeholder.com/600x400/141923/f4b41a?text=Anime+Hub";
const PAGE_SIZE = 6;

const WATCHLIST_KEY = "animehub_mylist";
const WATCHED_KEY = "animehub_watched";
const WATCHED_IDS_KEY = "animehub_watched_ids";

let VIDEOS = [];
let SERIES = [];
let ORDERED_SERIES = [];
let HERO_LIST = [];
let heroIndex = 0;
let heroTimer = null;
let currentPage = 1;
let myList = loadMyList();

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
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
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
  const lowerSet = new Set(allNames.map(t => t.toLowerCase()));
  return SERIES.filter(s => lowerSet.has(s.series_title.toLowerCase()));
}

function updateWatchlistCountUI() {
  const el = document.getElementById("drawerListCount");
  if (!el) return;
  const count = SERIES.length ? getWatchlistSeries().length : getAllWatchlistSeriesNames().length;
  el.textContent = String(count);
}

function groupSeries() {
  const groups = {};

  for (const video of VIDEOS) {
    const seriesName = (video.series_title || video.title || "Untitled").trim();

    if (!groups[seriesName]) {
      groups[seriesName] = {
        series_title: seriesName,
        episodes: [],
        total_views: 0,
        latest_date: 0,
        oldest_date: Infinity
      };
    }

    const group = groups[seriesName];
    group.episodes.push(video);
    group.total_views += Number(video.views || 0);

    const ts = new Date(video.created_at).getTime() || 0;
    group.latest_date = Math.max(group.latest_date, ts);
    group.oldest_date = Math.min(group.oldest_date, ts);
  }

  SERIES = Object.values(groups).map(group => {
    group.episodes.sort((a, b) => Number(a.episode_number || 999999) - Number(b.episode_number || 999999));
    const firstEpisode = group.episodes.find(ep => Number(ep.episode_number) === 1) || group.episodes[0];
    const latestEpisode = group.episodes[group.episodes.length - 1];
    const safeOldest = Number.isFinite(group.oldest_date) ? group.oldest_date : 0;

    return {
      ...group,
      oldest_date: safeOldest,
      firstEpisode,
      latestEpisode,
      rating: formatRating(group.total_views),
      year: group.latest_date ? new Date(group.latest_date).getFullYear() : "2026"
    };
  });
}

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
    const track = document.getElementById("heroTrack");
    if (track) {
      track.style.width = "100%";
      track.innerHTML = `
        <div class="relative w-full h-full flex-none flex items-center px-5 bg-surface">
          <h1 class="font-black uppercase text-xl text-white">Unable to load</h1>
        </div>
      `;
    }
  }
}

function renderHeroSlides() {
  const track = document.getElementById("heroTrack");
  if (!track || !HERO_LIST.length) return;

  track.style.width = `${HERO_LIST.length * 100}%`;
  const slideWidthPercent = (100 / HERO_LIST.length).toFixed(4);

  track.innerHTML = HERO_LIST.map(item => {
    const ep = item.firstEpisode || item.latestEpisode;
    const watchUrl = `Watch.html?id=${encodeURIComponent(ep.id)}`;
    const thumbUrl = safeImage(ep.thumbnail);

    return `
      <div style="width:${slideWidthPercent}%" class="relative h-full flex-none overflow-hidden bg-surface">
        <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.series_title)}" class="absolute inset-0 w-full h-full object-cover object-center block" />
        <div class="absolute inset-0 bg-gradient-to-r from-bg/95 via-bg/55 to-transparent z-[1]"></div>
        <div class="absolute inset-0 bg-gradient-to-t from-bg/65 via-transparent to-black/20 z-[1]"></div>

        <div class="absolute inset-y-0 left-0 z-[2] flex flex-col justify-center px-5 max-w-[74%]">
          <h1 class="font-black uppercase text-[clamp(21px,5.4vw,30px)] leading-[1.06] tracking-tight text-white mb-2.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] line-clamp-3">
            ${escapeHtml(item.series_title)}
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
  if (!HERO_LIST.length) return;
  heroIndex = (index + HERO_LIST.length) % HERO_LIST.length;
  const track = document.getElementById("heroTrack");
  if (track) {
    const offset = (heroIndex * (100 / HERO_LIST.length)).toFixed(4);
    track.style.transform = `translate3d(-${offset}%, 0, 0)`;
  }
}

function startHeroAutoSlide() {
  clearInterval(heroTimer);
  if (HERO_LIST.length > 1) {
    heroTimer = setInterval(() => updateHero(heroIndex + 1), 4500);
  }
}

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
  }
});

function createTop10SeriesCard(series, rank) {
  const coverEp = series.firstEpisode || series.latestEpisode;
  const url = `Watch.html?id=${encodeURIComponent(coverEp.id)}`;
  const title = series.series_title;
  const totalViews = Number(series.total_views || 0);
  const epCount = series.episodes.length;
  const rankSizeClass = rank >= 10 ? "text-[48px] -left-2.5" : "text-[58px] -left-1.5";

  return `
    <a href="${url}" title="${escapeHtml(title)} (${totalViews.toLocaleString()} total views · ${epCount} Eps)" class="relative flex-none w-[132px] snap-start no-underline text-inherit group pl-3 flex flex-col">
      <div class="relative w-full aspect-[2/3] rounded-xl overflow-hidden bg-surface border border-white/10 shadow-lg group-hover:border-gold/50 transition duration-300">
        <img src="${escapeHtml(safeImage(coverEp.thumbnail))}" loading="lazy" alt="${escapeHtml(title)}" class="w-full h-full object-cover block group-hover:scale-105 transition duration-300" />
        <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-black/30"></div>

        <div class="absolute top-1.5 left-1.5 bg-bg/85 backdrop-blur-xs px-1.5 py-0.5 rounded-full text-[10px] font-extrabold text-white border border-white/15">
          ★ ${series.rating}
        </div>

        <div class="absolute top-1.5 right-1.5 bg-bg/85 backdrop-blur-xs px-1.5 py-0.5 rounded-full text-[10px] font-bold text-gold border border-white/15">
          👁 ${formatViews(totalViews)}
        </div>

        <div class="absolute bottom-1.5 right-1.5 bg-gold/95 text-gray-950 px-1.5 py-0.5 rounded text-[9.5px] font-black tracking-wide shadow">
          ${epCount} ${epCount === 1 ? "EP" : "EPS"}
        </div>
      </div>

      <div class="mt-2 pl-5 pr-0.5">
        <div class="text-xs font-bold text-gray-100 group-hover:text-gold truncate transition">
          ${escapeHtml(title)}
        </div>
      </div>

      <span class="rank-num absolute bottom-1.5 ${rankSizeClass} z-10">${rank}</span>
    </a>
  `;
}

function createCatalogCard(series) {
  const targetEp = series.firstEpisode || series.latestEpisode;
  const displayEp = series.latestEpisode || series.firstEpisode;
  const url = `Watch.html?id=${encodeURIComponent(targetEp.id)}`;
  const epNum = displayEp.episode_number
    ? String(displayEp.episode_number).padStart(2, "0")
    : String(series.episodes.length).padStart(2, "0");
  const subtitle = `${series.series_title} (Season 1) [Ep${epNum} Added]`;

  return `
    <a href="${url}" class="no-underline text-inherit flex flex-col group">
      <div class="relative w-full aspect-[2/3] rounded-lg overflow-hidden bg-surface mb-2 border border-white/10">
        <img src="${escapeHtml(safeImage(displayEp.thumbnail))}" loading="lazy" alt="${escapeHtml(series.series_title)}" class="w-full h-full object-cover block group-hover:scale-105 transition duration-300" />
      </div>
      <div class="text-xs font-semibold text-gray-100 leading-[1.35] line-clamp-3">
        ${escapeHtml(subtitle)}
      </div>
    </a>
  `;
}


function renderCatalogPage(page = 1) {
  const totalPages = Math.max(1, Math.ceil(ORDERED_SERIES.length / PAGE_SIZE));
  currentPage = Math.min(Math.max(1, page), totalPages);

  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = ORDERED_SERIES.slice(start, start + PAGE_SIZE);

  document.getElementById("latestPopularGrid").innerHTML = slice.length
    ? slice.map(createCatalogCard).join("")
    : `<p class="text-gray-400 col-span-2 text-sm">No anime found.</p>`;

  renderPagination(totalPages);
}

function renderPagination(totalPages) {
  const bar = document.getElementById("paginationBar");
  if (totalPages <= 1) {
    bar.innerHTML = "";
    return;
  }

  const pages = totalPages <= 5
    ? Array.from({ length: totalPages }, (_, i) => i + 1)
    : [1, 2, 3, "...", totalPages];

  const btnBase = "min-w-[36px] h-9 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center border cursor-pointer transition";
  let html = pages.map(p => {
    if (p === "...") {
      return `<span class="px-1.5 text-gray-400 text-xs font-bold">...</span>`;
    }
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
  bar.querySelectorAll("button[data-page]").forEach(btn => {
    btn.onclick = () => {
      renderCatalogPage(Number(btn.dataset.page));
      document.getElementById("latestPopularHeading").scrollIntoView({ behavior: "smooth", block: "start" });
    };
  });
}

function initUI() {
  updateWatchlistCountUI();
  if (!VIDEOS.length) return;

  const byRecent = [...SERIES].sort((a, b) => b.latest_date - a.latest_date);
  const byTrendingSeries = [...SERIES].sort((a, b) => b.total_views - a.total_views);
  const top10SeriesByViews = byTrendingSeries.slice(0, 10);

  document.getElementById("top10Carousel").innerHTML = top10SeriesByViews
    .map((series, idx) => createTop10SeriesCard(series, idx + 1))
    .join("");

  HERO_LIST = byTrendingSeries.slice(0, 6);
  renderHeroSlides();
  startHeroAutoSlide();

  const latestSeries = byRecent[0];
  if (latestSeries) {
    const epNum = latestSeries.latestEpisode.episode_number || latestSeries.episodes.length;
    document.getElementById("nextUpText").textContent =
      `${latestSeries.series_title} · Ep ${epNum} (${timeAgo(latestSeries.latest_date)})`;
  }

  ORDERED_SERIES = byRecent;
  renderCatalogPage(1);
}

function toggleMyList(title) {
  const exists = myList.some(t => t.toLowerCase() === title.toLowerCase());
  myList = exists
    ? myList.filter(t => t.toLowerCase() !== title.toLowerCase())
    : [...myList, title];
  saveMyList();
  updateWatchlistCountUI();
}

function openDetailsModal(series) {
  const ep = series.firstEpisode;
  document.getElementById("modalTitle").textContent = series.series_title;
  document.getElementById("modalMeta").textContent = `★ ${series.rating} • ${series.year} • ${series.episodes.length} Episodes • ${series.total_views.toLocaleString()} Views`;
  document.getElementById("modalDesc").textContent = ep.description || "Click Watch Now to start streaming episodes from this series.";
  document.getElementById("modalWatchLink").href = `Watch.html?id=${encodeURIComponent(ep.id)}`;

  const listBtn = document.getElementById("modalListBtn");
  const refreshListBtn = () => {
    const saved = myList.some(t => t.toLowerCase() === series.series_title.toLowerCase());
    listBtn.textContent = saved ? "✓ Saved" : "+ List";
  };
  refreshListBtn();
  listBtn.onclick = () => {
    toggleMyList(series.series_title);
    refreshListBtn();
  };

  document.getElementById("modalShareBtn").onclick = () => shareSeries(series);

  const modal = document.getElementById("detailsModal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

document.getElementById("closeModalBtn").onclick = () => {
  const modal = document.getElementById("detailsModal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

async function shareSeries(series) {
  const url = `${window.location.origin}/Watch.html?id=${encodeURIComponent(series.firstEpisode.id)}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: series.series_title, text: `${series.series_title}\n${url}` });
    } else {
      prompt("Copy Link:", url);
    }
  } catch {}
}

function showGrid(title, items) {
  document.getElementById("homeView").classList.add("hidden");
  const gridView = document.getElementById("gridView");
  gridView.classList.remove("hidden");
  document.getElementById("gridViewTitle").textContent = title;
  document.getElementById("gridContainer").innerHTML = items.length
    ? items.map(createCatalogCard).join("")
    : `<p class="text-gray-400 col-span-2 text-sm">No anime found.</p>`;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showHome() {
  document.getElementById("gridView").classList.add("hidden");
  document.getElementById("homeView").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Drawer Controls
const drawer = document.getElementById("sideDrawer");
const backdrop = document.getElementById("drawerBackdrop");

function openDrawer() {
  backdrop.classList.remove("hidden");
  drawer.classList.remove("translate-x-full");
}

function closeDrawer() {
  drawer.classList.add("translate-x-full");
  backdrop.classList.add("hidden");
}

document.getElementById("openMenuBtn").onclick = openDrawer;
document.getElementById("closeMenuBtn").onclick = closeDrawer;
backdrop.onclick = closeDrawer;

function navigateSection(tab) {
  closeDrawer();
  const routes = {
    home: () => showHome(),
    anime: () => showGrid("All Anime", [...SERIES].sort((a, b) => a.series_title.localeCompare(b.series_title))),
    recent: () => showGrid("Recently Added", [...SERIES].sort((a, b) => b.latest_date - a.latest_date)),
    classic: () => showGrid("Popular & Classic", [...SERIES].sort((a, b) => a.oldest_date - b.oldest_date)),
    mylist: () => showGrid("My Watchlist", getWatchlistSeries()),
    trending: () => showGrid("Trending & Top 10", [...SERIES].sort((a, b) => b.total_views - a.total_views))
  };
  routes[tab]?.();
}

document.querySelectorAll(".drawer-nav").forEach(el => {
  el.onclick = () => {
    const tab = el.dataset.nav;
    if (!tab) return;
    navigateSection(tab);
  };
});

function applyCatalogSort(sorter, headingHtml) {
  ORDERED_SERIES = [...SERIES].sort(sorter);
  document.getElementById("latestPopularHeading").innerHTML = headingHtml;
  renderCatalogPage(1);
}

document.querySelectorAll(".chip-btn").forEach(btn => {
  btn.onclick = () => {
    const chip = btn.dataset.chip;
    if (chip === "all") {
      applyCatalogSort(
        (a, b) => a.series_title.localeCompare(b.series_title),
        `ALL <span class="text-gray-400 font-bold">/</span> ANIME`
      );
    } else if (chip === "trending") {
      applyCatalogSort(
        (a, b) => b.total_views - a.total_views,
        `TRENDING <span class="text-gray-400 font-bold">/</span> POPULAR`
      );
    } else if (chip === "recent") {
      applyCatalogSort(
        (a, b) => b.latest_date - a.latest_date,
        `LATEST <span class="text-gray-400 font-bold">/</span> POPULAR`
      );
    } else if (chip === "mylist") {
      navigateSection("mylist");
    }
  };
});

document.getElementById("heroPrev").onclick = () => { updateHero(heroIndex - 1); startHeroAutoSlide(); };
document.getElementById("heroNext").onclick = () => { updateHero(heroIndex + 1); startHeroAutoSlide(); };
document.getElementById("homeLogoBtn").onclick = e => { e.preventDefault(); showHome(); };
document.getElementById("backToHomeBtn").onclick = showHome;

const top10Carousel = document.getElementById("top10Carousel");
document.getElementById("top10Prev").onclick = () => top10Carousel.scrollBy({ left: -280, behavior: "smooth" });
document.getElementById("top10Next").onclick = () => top10Carousel.scrollBy({ left: 280, behavior: "smooth" });

document.querySelectorAll(".view-all").forEach(btn => {
  btn.onclick = () => navigateSection("recent");
});

const searchWrap = document.getElementById("searchBarWrap");
const searchInput = document.getElementById("searchInput");

function openSearch() {
  searchWrap.classList.remove("hidden");
  searchInput.focus();
}

document.getElementById("toggleSearchBtn").onclick = () => {
  searchWrap.classList.toggle("hidden");
  if (!searchWrap.classList.contains("hidden")) searchInput.focus();
};

document.getElementById("closeSearchBtn").onclick = () => {
  searchWrap.classList.add("hidden");
  searchInput.value = "";
  showHome();
};

searchInput.addEventListener("input", () => {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) {
    showHome();
    return;
  }
  const filtered = SERIES.filter(s => s.series_title.toLowerCase().includes(q));
  showGrid(`Search: "${searchInput.value}"`, filtered);
});

// Subtle Snow Particles
const canvas = document.getElementById("snowCanvas");
const ctx = canvas.getContext("2d");

function resizeSnow() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener("resize", resizeSnow);
resizeSnow();

const flakes = Array.from({ length: 24 }, () => ({
  x: Math.random() * canvas.width,
  y: Math.random() * canvas.height,
  r: Math.random() * 2 + 1,
  d: Math.random() * 0.5 + 0.2
}));

function drawSnow() {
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
  requestAnimationFrame(drawSnow);
}
drawSnow();

fetchVideos();
