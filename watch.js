/* =====================================================================
   AnimeHub — watch.js v9 (Robust Language Switcher for ALL videos)
   - Single button inside controls: Hindi / Eng / Sub / Default
   - Dropdown menu with all available languages
   - Supports [Hindi Dub], [Eng Dub], (English Sub), - Hindi, Anime suffix,
     Season 03 / (Season 3) / S03 variations, etc.
   - IMA preroll ads play WITH SOUND (muted fallback + tap-for-sound chip)
   ===================================================================== */

const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";

const IMA_AD_TAG_URL = "https://s.magsrv.com/v1/vast.php?idz=6144234&ex-av=name";

const HEADERS = { apikey: API_KEY, Authorization: "Bearer " + API_KEY };
const HOME_PAGE_URL = "index.html";
const EPISODE_CACHE_PREFIX = "ah_eps_";
const EPISODE_CACHE_TTL = 5 * 60 * 1000;
const LAST_POS_KEY = "ah_pos_";

const rawId = new URLSearchParams(location.search).get("id");
let videoId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;

let CURRENT_VIDEO = null;
let EPISODES = [];
let SHOW_EPISODE_NAMES = false;
let LANGUAGE_GROUPS = {};
let CURRENT_LANGUAGE = null;

let activePiPVideo = null;
let pipListenersAttached = false;
let backGuardAttached = false;
let recommendedLoaded = false;

/* ---------- IMA ad state ---------- */
let imaAdDisplayContainer = null;
let imaAdsLoader = null;
let imaAdsManager = null;
let imaOnCompleteCallback = null;
let imaFinished = false;
let imaAdTimeout = null;
const IMA_AD_TIMEOUT_MS = 8000;

/* =====================================================================
   SHARED HELPERS
   ===================================================================== */
function goHome() { location.replace(HOME_PAGE_URL); }

function setupBackToHome() {
  if (backGuardAttached) return;
  backGuardAttached = true;

  const pageBackBtn =
    document.getElementById("backBtn") || document.querySelector("[data-back-home]");
  pageBackBtn?.addEventListener("click", (e) => { e.preventDefault(); goHome(); });

  try {
    history.pushState({ watchHomeGuard: true }, "", location.href);
    window.addEventListener("popstate", goHome, { once: true });
  } catch (_) {}
}

function normalizeMediaUrl(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  if (/^\s*<iframe\b/i.test(s)) {
    return s.includes("allow=")
      ? s
      : s.replace(
          /<iframe\b/i,
          '<iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture"'
        );
  }
  try {
    const url = new URL(s);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.hostname.endsWith("dropbox.com")) {
      url.searchParams.set("raw", "1");
      url.searchParams.delete("dl");
    }
    return url.href;
  } catch (_) {}
  return "";
}

function saveWatchedToLocal(video) {
  if (!video) return;
  try {
    const title = String(video.series_title || video.title || "").trim();
    if (title) {
      const watchedTitles = JSON.parse(localStorage.getItem("animehub_watched") || "[]");
      const list = Array.isArray(watchedTitles) ? watchedTitles : [];
      const updated = [
        title,
        ...list.filter((t) => String(t).trim().toLowerCase() !== title.toLowerCase())
      ];
      localStorage.setItem("animehub_watched", JSON.stringify(updated));
    }
    if (video.id !== undefined && video.id !== null) {
      const watchedIds = JSON.parse(localStorage.getItem("animehub_watched_ids") || "[]");
      const idList = Array.isArray(watchedIds) ? watchedIds : [];
      const idStr = String(video.id);
      const updatedIds = [idStr, ...idList.filter((id) => String(id) !== idStr)];
      localStorage.setItem("animehub_watched_ids", JSON.stringify(updatedIds));
    }
  } catch (_) {}
}

function saveLastPos(id, seconds) {
  try { localStorage.setItem(LAST_POS_KEY + id, String(Math.floor(seconds))); } catch (_) {}
}
function getLastPos(id) {
  try {
    const v = Number(localStorage.getItem(LAST_POS_KEY + id));
    return isFinite(v) && v > 0 ? v : 0;
  } catch (_) { return 0; }
}
function clearLastPos(id) {
  try { localStorage.removeItem(LAST_POS_KEY + id); } catch (_) {}
}

async function supabaseFetch(url, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${url}`, {
    ...options,
    headers: { ...HEADERS, ...(options.headers || {}) }
  });
  if (!response.ok) throw new Error(await response.text());
  return response;
}

/* ---------- episode cache ---------- */
function readEpisodeCache(seriesTitle) {
  if (!seriesTitle) return null;
  try {
    const raw = sessionStorage.getItem(EPISODE_CACHE_PREFIX + seriesTitle);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || (Date.now() - obj.ts) > EPISODE_CACHE_TTL) return null;
    return obj.data;
  } catch (_) { return null; }
}
function writeEpisodeCache(seriesTitle, data) {
  if (!seriesTitle) return;
  try {
    sessionStorage.setItem(
      EPISODE_CACHE_PREFIX + seriesTitle,
      JSON.stringify({ ts: Date.now(), data })
    );
  } catch (_) {}
}

/* =====================================================================
   LANGUAGE DETECTION & CANONICAL TITLE MATCHING
   ===================================================================== */
const LANG_LABELS = {
  hindi: "Hindi Dub",
  english: "English Dub",
  sub: "Subbed",
  default: "Original / Default"
};

const LANG_SHORT = {
  hindi: "Hindi",
  english: "Eng",
  sub: "Sub",
  default: "Default"
};

const _LANG_BRACKET_RE = /[\[\(][^\]\)]*?(?:hindi|english|eng|hin|dub|dubbed|sub|subbed)[^\]\)]*?[\]\)]/gi;
const _LANG_DASH_RE = /(?:^|\s+)[-–—]\s*(?:hindi|english|eng|hin|dub|dubbed|sub|subbed)(?:\s*(?:dub|dubbed|sub|subbed))?\s*$/i;
const _LANG_TRAIL_RE = /(?:^|\s+)(?:hindi|english|eng|hin)(?:\s*(?:dub|dubbed|sub|subbed))?\s*$/i;
const _LANG_DUB_TRAIL_RE = /(?:^|\s+)(?:subbed|sub|dubbed|dub)\s*$/i;

function detectLanguage(video) {
  if (!video) return null;

  const explicit = String(
    video.language || video.lang || video.dub || video.audio || ""
  ).toLowerCase().trim();

  if (explicit) {
    const hasSub = /\b(?:sub|subbed|subtitle|subtitles)\b/.test(explicit);
    const hasDub = /\b(?:dub|dubbed)\b/.test(explicit);
    const hasHindi = /(?:hindi|hin\b|हिंदी)/.test(explicit);
    const hasEng = /(?:english|eng\b)/.test(explicit);

    if (hasSub && !hasDub && !hasHindi) return "sub";
    if (hasHindi) return "hindi";
    if (hasEng) return hasSub && !hasDub ? "sub" : "english";
    if (hasSub) return "sub";
    return explicit.replace(/\s+/g, "_");
  }

  const src = String(video.series_title || video.title || "").toLowerCase();

  // 1) Check bracket/parenthesis tags first
  const bracketMatches = src.match(/[\[\(][^\]\)]*[\]\)]/g) || [];
  for (const bm of bracketMatches) {
    const hasSub = /\b(?:sub|subbed)\b/.test(bm);
    const hasDub = /\b(?:dub|dubbed)\b/.test(bm);
    const hasHindi = /(?:hindi|hin\b|हिंदी)/.test(bm);
    const hasEng = /(?:english|eng\b)/.test(bm);

    if (hasSub && !hasDub && !hasHindi) return "sub";
    if (hasHindi) return "hindi";
    if (hasEng) return (hasSub && !hasDub) ? "sub" : "english";
    if (hasSub) return "sub";
    if (hasDub) return "english";
  }

  // 2) Check trailing / dash tags
  if (/(?:\s+[-–—]\s*|\s+)(?:hindi|hin)(?:\s*(?:dub|dubbed|sub|subbed))?\s*$/i.test(src))
    return "hindi";
  if (/(?:\s+[-–—]\s*|\s+)(?:english|eng)(?:\s*(?:dub|dubbed|sub|subbed))?\s*$/i.test(src))
    return "english";
  if (/(?:\s+[-–—]\s*|\s+)(?:subbed|sub)\s*$/i.test(src)) return "sub";

  return null;
}

function stripLanguageTags(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";

  s = s.replace(_LANG_BRACKET_RE, " ");
  s = s.replace(_LANG_DASH_RE, " ");
  s = s.replace(_LANG_TRAIL_RE, " ");
  s = s.replace(_LANG_DUB_TRAIL_RE, " ");
  s = s.replace(
    /^\s*(?:hindi|english|eng|hin)(?:\s*(?:dub|dubbed|sub|subbed))?\s+/i,
    " "
  );

  return s.replace(/\s+/g, " ").trim();
}

function getBaseTitle(video) {
  return stripLanguageTags(video?.series_title || video?.title || "");
}

/**
 * Canonical key used to match Hindi/Eng/Sub versions of the SAME series/season.
 * Normalizes:
 *  - Language tags
 *  - Trailing/leading "Anime"
 *  - Season 03 / (Season 3) / S03 / S3  -> "season 3"
 *  - Punctuation & extra spaces
 */
function getSeriesKey(video) {
  let s = stripLanguageTags(video?.series_title || video?.title || "");
  if (!s) return "";

  // Remove trailing/leading standalone "Anime" suffix (common in "[Eng Dubbed] Anime")
  s = s.replace(/(?:^|\s)anime\s*$/i, " ").replace(/^\s*anime(?:\s|$)/i, " ");

  // Normalize season notations
  s = s.replace(/\bseason\s*0*(\d+)\b/gi, "season $1");
  s = s.replace(/\bs0*(\d+)\b/gi, "season $1");

  // Lowercase, strip punctuation, remove stray language tokens
  s = s.toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]+/gi, " ")
    .replace(/\b(?:hindi|english|eng|hin|dubbed|dub|subbed|sub)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

function getSearchTerms(video) {
  const clean = stripLanguageTags(video?.series_title || video?.title || "");
  if (!clean) return [];

  const terms = [];
  const pushTerm = (t) => {
    const val = String(t || "")
      .replace(/[,()*%]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (val.length >= 3 && !terms.some((x) => x.toLowerCase() === val.toLowerCase())) {
      terms.push(val);
    }
  };

  // 1. Before Season marker
  const beforeSeason = clean
    .replace(/\s*[-–—]?\s*\(?\s*(?:season|series|s)\s*0*\d+\b.*$/i, "")
    .trim();
  if (beforeSeason && beforeSeason.length >= 3) pushTerm(beforeSeason);

  // 2. Before colon / dash / open bracket
  const beforePunct = clean.split(/\s*[:(\[-–—]\s*/)[0]?.trim();
  if (beforePunct && beforePunct.length >= 3) pushTerm(beforePunct);

  // 3. First 2-3 words
  const words = clean
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words.length >= 2) pushTerm(words.slice(0, Math.min(3, words.length)).join(" "));
  if (words.length >= 1) pushTerm(words[0]);

  // 4. Full clean title
  pushTerm(clean);

  return terms;
}

function getLanguageLabel(lang) {
  if (LANG_LABELS[lang]) return LANG_LABELS[lang];
  return lang ? lang.charAt(0).toUpperCase() + lang.slice(1) : "";
}
function getLanguageShort(lang) {
  if (LANG_SHORT[lang]) return LANG_SHORT[lang];
  return lang ? lang.charAt(0).toUpperCase() + lang.slice(1) : "";
}

/* =====================================================================
   IMA PREROLL ADS  (plays WITH SOUND)
   ===================================================================== */
function getPlayerStageElement(playerEl) {
  return document.getElementById("playerStage") || playerEl?.parentElement || playerEl;
}

function getOrCreateImaContainer(playerEl) {
  let container = document.getElementById("imaAdContainer");
  if (container) return container;
  const stage = getPlayerStageElement(playerEl);
  if (!stage) return null;
  container = document.createElement("div");
  container.id = "imaAdContainer";
  container.className = "hidden absolute inset-0 z-20 w-full h-full bg-black";
  stage.appendChild(container);
  return container;
}

function ensureImaVideo(containerEl) {
  let video = containerEl.querySelector("video");
  if (!video) {
    video = document.createElement("video");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.muted = false;
    video.volume = 1;
    video.controls = false;
    video.style.cssText =
      "width:100%;height:100%;object-fit:contain;background:#000;";
    containerEl.appendChild(video);
  }
  return video;
}

function showAdUnmuteChip(containerEl, adVideo) {
  if (!containerEl || !adVideo) return;
  if (containerEl.querySelector(".ad-unmute-chip")) return;

  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "ad-unmute-chip";
  chip.style.cssText =
    "position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:50;" +
    "padding:6px 12px;border-radius:9999px;background:rgba(0,0,0,0.85);" +
    "color:#fff;font-size:11px;font-weight:600;border:1px solid rgba(255,255,255,0.25);" +
    "display:flex;align-items:center;gap:6px;cursor:pointer;" +
    "box-shadow:0 4px 14px rgba(0,0,0,0.45);-webkit-backdrop-filter:blur(4px);" +
    "backdrop-filter:blur(4px);";
  chip.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M11 5 6 9H2v6h4l5 4z"/>' +
    '<path d="m22 9-6 6M16 9l6 6"/></svg>' +
    "<span>Tap for sound</span>";

  const handler = (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      adVideo.muted = false;
      adVideo.volume = 1;
      const p = adVideo.play();
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
    chip.remove();
  };
  chip.addEventListener("click", handler);
  chip.addEventListener("touchstart", handler, { passive: false });
  containerEl.appendChild(chip);
}

function removeAdUnmuteChip(containerEl) {
  try { containerEl?.querySelector(".ad-unmute-chip")?.remove(); } catch (_) {}
}

function finishImaAd(containerEl) {
  if (imaFinished) return;
  imaFinished = true;
  clearTimeout(imaAdTimeout);
  imaAdTimeout = null;

  removeAdUnmuteChip(containerEl);

  if (containerEl) {
    containerEl.classList.add("hidden");
    const adVideo = containerEl.querySelector("video");
    if (adVideo) {
      try { adVideo.pause(); adVideo.removeAttribute("src"); adVideo.load(); } catch (_) {}
    }
  }
  if (imaAdsManager) {
    try { imaAdsManager.destroy(); } catch (_) {}
    imaAdsManager = null;
  }

  const cb = imaOnCompleteCallback;
  imaOnCompleteCallback = null;
  if (typeof cb === "function") cb();
}

function initImaSdkOnce(containerEl) {
  if (imaAdsLoader || !window.google?.ima) return;

  const videoEl = ensureImaVideo(containerEl);
  imaAdDisplayContainer = new google.ima.AdDisplayContainer(containerEl, videoEl);
  imaAdsLoader = new google.ima.AdsLoader(imaAdDisplayContainer);

  imaAdsLoader.addEventListener(
    google.ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED,
    (event) => {
      if (imaFinished) return;

      const renderingSettings = new google.ima.AdsRenderingSettings();
      renderingSettings.restoreCustomPlaybackStateOnAdBreakComplete = true;

      imaAdsManager = event.getAdsManager(videoEl, renderingSettings);
      const endAd = () => finishImaAd(containerEl);
      const AdError = google.ima.AdErrorEvent.Type;
      const AdEvent = google.ima.AdEvent.Type;

      imaAdsManager.addEventListener(AdError.AD_ERROR, (e) => {
        try {
          const err = e?.getError?.();
          const msg = String(err?.getMessage?.() || err?.message || err || "");
          const adVid = containerEl.querySelector("video");
          if (adVid && !adVid.muted && /notallowed|autoplay|user\s*gesture/i.test(msg)) {
            adVid.muted = true;
            try { imaAdsManager.start(); return; } catch (_) {}
          }
        } catch (_) {}
        endAd();
      });

      imaAdsManager.addEventListener(AdEvent.ALL_ADS_COMPLETED, endAd);
      imaAdsManager.addEventListener(AdEvent.USER_CLOSE, endAd);

      imaAdsManager.addEventListener(AdEvent.STARTED, () => {
        clearTimeout(imaAdTimeout);
        imaAdTimeout = null;

        const adVideo = containerEl.querySelector("video");
        if (!adVideo) return;

        try {
          adVideo.muted = false;
          adVideo.volume = 1;
          const p = adVideo.play();
          if (p && p.catch) p.catch(() => {});
        } catch (_) {}

        setTimeout(() => {
          if (!adVideo.paused && adVideo.muted) {
            showAdUnmuteChip(containerEl, adVideo);
          }
        }, 250);
      });

      try {
        const stage = getPlayerStageElement();
        const width = stage?.clientWidth || containerEl.clientWidth || 640;
        const height = stage?.clientHeight || containerEl.clientHeight || 360;
        imaAdsManager.init(width, height, google.ima.ViewMode.NORMAL);
        imaAdsManager.start();
      } catch (_) { endAd(); }
    },
    false
  );

  imaAdsLoader.addEventListener(
    google.ima.AdErrorEvent.Type.AD_ERROR,
    () => finishImaAd(containerEl),
    false
  );
}

function playImaPreroll(playerEl, onDone, adTagUrl = IMA_AD_TAG_URL) {
  imaFinished = false;
  imaOnCompleteCallback = onDone;

  const containerEl = getOrCreateImaContainer(playerEl);
  if (!window.google?.ima || !adTagUrl || !containerEl) {
    finishImaAd(containerEl);
    return;
  }
  containerEl.classList.remove("hidden");
  initImaSdkOnce(containerEl);

  const videoEl = containerEl.querySelector("video");
  if (videoEl) {
    videoEl.muted = false;
    videoEl.volume = 1;
  }

  clearTimeout(imaAdTimeout);
  imaAdTimeout = setTimeout(() => {
    if (!imaFinished) finishImaAd(containerEl);
  }, IMA_AD_TIMEOUT_MS);

  try { imaAdDisplayContainer.initialize(); } catch (_) {}

  if (imaAdsManager) {
    try { imaAdsManager.destroy(); } catch (_) {}
    imaAdsManager = null;
  }

  const stage = getPlayerStageElement(playerEl);
  const width = stage?.clientWidth || containerEl.clientWidth || 640;
  const height = stage?.clientHeight || containerEl.clientHeight || 360;

  const adsRequest = new google.ima.AdsRequest();
  adsRequest.adTagUrl = adTagUrl;
  adsRequest.linearAdSlotWidth = width;
  adsRequest.linearAdSlotHeight = height;
  adsRequest.nonLinearAdSlotWidth = width;
  adsRequest.nonLinearAdSlotHeight = 150;

  try { imaAdsLoader.requestAds(adsRequest); } catch (_) { finishImaAd(containerEl); }
}

window.addEventListener("resize", () => {
  const stage = getPlayerStageElement();
  if (imaAdsManager && stage) {
    try {
      imaAdsManager.resize(
        stage.clientWidth || 640,
        stage.clientHeight || 360,
        google.ima.ViewMode.NORMAL
      );
    } catch (_) {}
  }
});

/* =====================================================================
   ANIMEPLAYER
   ===================================================================== */
(function () {
"use strict";

const $  = (s) => document.querySelector(s);
const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s));

let player = null;
let hideTimer = null;
const speedList = [1, 1.25, 1.5, 1.75, 2, 0.75];
let speedIdx = 0;
let lastSave = 0;

let currentWire = null;
let isMutedFallback = false;
let unmuteChip = null;

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = (h && m < 10 ? "0" : "") + m;
  const ss = (sec < 10 ? "0" : "") + sec;
  return (h ? h + ":" : "") + mm + ":" + ss;
}
function toast(msg) {
  const t = document.getElementById("toast");
  if (!t) { console.log(msg); return; }
  const m = document.getElementById("toastMsg");
  if (m) m.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("on"), 2200);
}
function setLoad(pct, sub) {
  const bar = $("#loadBar");
  if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
  if (sub) { const s = $("#loadSub"); if (s) s.textContent = sub; }
}
function hideLoader() {
  const l = $("#loader");
  if (!l) return;
  setLoad(100, "Ready");
  setTimeout(() => l.classList.add("out"), 120);
}
function showLoader(sub) {
  const l = $("#loader");
  if (!l) return;
  l.classList.remove("out");
  setLoad(30, sub || "Loading…");
}

function prefetchEpisodeLink(url) {
  if (!url) return;
  if (/^\s*<iframe\b/i.test(url)) return;
  try {
    const u = new URL(url);
    if (u.pathname.toLowerCase().endsWith(".m3u8")) return;
    if (document.head.querySelector(`link[data-ah-prefetch="${url}"]`)) return;
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "video";
    link.href = url;
    link.setAttribute("data-ah-prefetch", url);
    link.setAttribute("crossorigin", "anonymous");
    document.head.appendChild(link);
  } catch (_) {}
}

function showUnmuteChip(onUnmute) {
  if (unmuteChip) return;
  const host = $("#player");
  if (!host) return;

  unmuteChip = document.createElement("button");
  unmuteChip.type = "button";
  unmuteChip.className =
    "absolute left-1/2 -translate-x-1/2 top-3 z-30 px-3 py-1.5 rounded-full " +
    "bg-black/80 backdrop-blur-sm text-white text-[11px] font-semibold border border-white/20 " +
    "flex items-center gap-1.5 shadow-lg";
  unmuteChip.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>' +
    '<span>Tap for sound</span>';

  const handler = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onUnmute();
    hideUnmuteChip();
  };
  unmuteChip.addEventListener("click", handler);
  unmuteChip.addEventListener("touchstart", handler, { passive: false });
  host.appendChild(unmuteChip);
}
function hideUnmuteChip() {
  if (unmuteChip && unmuteChip.parentNode) unmuteChip.parentNode.removeChild(unmuteChip);
  unmuteChip = null;
}

function ensureControls(host) {
  if (host.querySelector(".ctrl")) return;
  const ctrl = document.createElement("div");
  ctrl.className = "ctrl";
  ctrl.innerHTML =
    '<div class="seek" id="seek">' +
      '<div class="track"><div class="buf" id="buf"></div><div class="fill" id="fill"></div></div>' +
      '<div class="knob" id="knob"></div>' +
      '<div class="tip" id="tip">0:00</div>' +
    '</div>' +
    '<div class="row">' +
      '<button class="cbtn play" id="btnPlay" aria-label="Play/Pause">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" id="icoPlay"><path d="M8 5.2v13.6L19 12z"/></svg>' +
      '</button>' +
      '<button class="cbtn" id="btnNext" aria-label="Next episode">' +
        '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 5.2v13.6L15 12z"/><rect x="16" y="5" width="2.6" height="14" rx="1.3"/></svg>' +
      '</button>' +
      '<button class="cbtn" id="btnMute" aria-label="Mute">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" id="icoVol"><path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 8.4a5 5 0 0 1 0 7.2l-1.3-1.3a3.2 3.2 0 0 0 0-4.6z"/></svg>' +
      '</button>' +
      '<span class="time"><span id="tCur">0:00</span><span class="sep">/</span><span id="tDur">0:00</span></span>' +
      '<div style="flex:1"></div>' +
      '<div class="lang-wrap" id="langWrap">' +
        '<button class="lang-btn" id="btnLang" type="button" aria-label="Language">' +
          '<span id="btnLangLabel">Eng</span>' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>' +
        '</button>' +
        '<div class="lang-menu" id="langMenu"></div>' +
      '</div>' +
      '<button class="spd" id="btnSpeed" aria-label="Playback speed">1x</button>' +
      '<button class="cbtn" id="btnPip" aria-label="Picture in picture">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><rect x="12" y="12" width="7" height="6" rx="1.2" fill="currentColor" stroke="none"/></svg>' +
      '</button>' +
      '<button class="cbtn" id="btnFs" aria-label="Fullscreen">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" id="icoFs"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/></svg>' +
      '</button>' +
    '</div>';
  host.appendChild(ctrl);
}

function buildPlayer(v, options) {
  const link = normalizeMediaUrl(v.video_link);
  const host = $("#player");
  if (!host) { console.error("AnimePlayer: #player container missing"); return; }

  if (currentWire) { try { currentWire(); } catch (_) {} currentWire = null; }
  hideUnmuteChip();
  isMutedFallback = false;

  $$("#player iframe, #player .perr").forEach((n) => n.remove());
  host.style.removeProperty("--ar");
  host.style.removeProperty("--maxh");

  if (!link) { showError("Invalid video link", "This episode has no playable source."); return; }

  if (/^\s*<iframe\b/i.test(link)) {
    if (player) { try { player.pause(); player.removeAttribute("src"); player.load(); } catch (_) {} }
    hideLoader();
    const tmp = document.createElement("div");
    tmp.innerHTML = link;
    const f = tmp.querySelector("iframe");
    if (f) {
      f.setAttribute("allowfullscreen", "");
      f.setAttribute("loading", "eager");
      host.appendChild(f);
    }
    $("#bigPlay")?.classList.add("off");
    return;
  }

  if (!player || !player.isConnected || player.tagName !== "VIDEO") {
    player = document.createElement("video");
    player.id = "ahVideo";
    player.setAttribute("playsinline", "");
    player.setAttribute("webkit-playsinline", "");
    player.setAttribute("preload", "auto");
    player.setAttribute("x5-playsinline", "");
    player.controls = false;
    player.autoplay = true;
    host.insertBefore(player, host.firstChild);
  }

  ensureControls(host);

  const vid = player;
  vid.muted = false;
  vid.volume = 1;
  vid.autoplay = true;

  try {
    if (vid.getAttribute("src") !== link) {
      vid.setAttribute("src", link);
      vid.load();
    }
  } catch (_) {}

  currentWire = wireVideo(vid, link, v, options || {});
}

function wireVideo(vid, link, meta, options) {
  const host = $("#player");
  const seek = $("#seek"), fill = $("#fill"), buf = $("#buf"), knob = $("#knob"), tip = $("#tip");
  const tCur = $("#tCur"), tDur = $("#tDur");
  const loaderEl = $("#loader");
  const bigPlay = $("#bigPlay");

  let dragging = false;
  let hasPlayedOnce = false;

  const onNext = options.onNext || (() => toast("No next episode"));
  const onEnded = options.onEnded || null;
  const onProgress = options.onProgress || null;
  const nextLink = options.nextLink || null;

  const listeners = [];
  const add = (el, ev, fn, opt) => {
    if (!el) return;
    el.addEventListener(ev, fn, opt);
    listeners.push([el, ev, fn, opt]);
  };

  function fitFrame() {
    const w = vid.videoWidth, h = vid.videoHeight;
    if (!w || !h) return;
    const ar = w / h;
    if (!isFinite(ar) || ar < 0.4 || ar > 3.2) return;
    host.style.setProperty("--ar", ar.toFixed(4));
    host.style.setProperty("--maxh", ar < 1.45 ? "70vh" : "74vh");
  }

  function paint() {
    const d = vid.duration;
    if (!isFinite(d) || d <= 0) return;
    const p = (vid.currentTime / d) * 100;
    if (fill) fill.style.width = p + "%";
    if (knob) knob.style.left = p + "%";
    if (tCur) tCur.textContent = fmtTime(vid.currentTime);
    if (tDur) tDur.textContent = fmtTime(d);
    try {
      if (vid.buffered.length && buf) {
        buf.style.width =
          (vid.buffered.end(vid.buffered.length - 1) / d * 100) + "%";
      }
    } catch (_) {}
  }

  function pctFromEvent(e) {
    const r = seek.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    return Math.max(0, Math.min(1, x / r.width));
  }
  function startDrag(e) {
    dragging = true; seek.classList.add("drag");
    const p = pctFromEvent(e);
    if (isFinite(vid.duration)) vid.currentTime = p * vid.duration;
    paint();
  }
  function moveDrag(e) {
    const p = pctFromEvent(e);
    if (tip) {
      tip.style.left = (p * 100) + "%";
      if (isFinite(vid.duration)) tip.textContent = fmtTime(p * vid.duration);
    }
    if (dragging && isFinite(vid.duration)) {
      vid.currentTime = p * vid.duration;
      paint();
    }
  }
  function endDrag() { dragging = false; seek?.classList.remove("drag"); }

  if (seek) {
    add(seek, "touchstart", startDrag, { passive: true });
    add(seek, "touchmove", (e) => { moveDrag(e); e.preventDefault(); }, { passive: false });
    add(seek, "touchend", endDrag);
    add(seek, "touchcancel", endDrag);
  }

  let lastTapTs = 0, lastTapRegion = -1;
  add(host, "pointerdown", (e) => {
    if (e.target.closest(".ctrl, .bigplay, .lang-menu, .lang-btn")) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const now = Date.now();
    const region = relX < 0.4 ? 0 : (relX > 0.6 ? 1 : -1);

    if (now - lastTapTs < 350 && region === lastTapRegion && region !== -1) {
      if (region === 0) vid.currentTime = Math.max(0, vid.currentTime - 10);
      else vid.currentTime = Math.min(vid.duration || 0, vid.currentTime + 5);
      hideLoader();
      lastTapTs = 0;
      lastTapRegion = -1;
    } else {
      lastTapTs = now;
      lastTapRegion = region;
    }
  });

  add(vid, "loadedmetadata", () => {
    fitFrame();
    setLoad(72, "Buffering…");
    paint();

    const saved = getLastPos(meta.id);
    if (saved > 5 && isFinite(vid.duration) && saved < vid.duration - 10) {
      try { vid.currentTime = saved; } catch (_) {}
    }

    if (vid.videoWidth === 0) {
      setTimeout(() => {
        if (vid.videoWidth === 0 && !vid.error) {
          showError(
            "Format not supported",
            "This file is likely HEVC / MKV, which browsers cannot decode. Pick another episode.",
            vid.currentSrc || link
          );
        }
      }, 2200);
    }
  });
  add(vid, "resize", fitFrame);

  add(vid, "progress", () => { setLoad(82, "Buffering…"); paint(); });
  add(vid, "canplay",  () => setLoad(94, "Starting…"));
  add(vid, "durationchange", paint);

  add(vid, "timeupdate", () => {
    paint();

    if (!hasPlayedOnce && vid.currentTime > 0.2 && vid.readyState >= 3) {
      if (loaderEl && !loaderEl.classList.contains("out")) hideLoader();
    }

    const now = Date.now();
    if (now - lastSave >= 5000) {
      lastSave = now;
      if (isFinite(vid.duration) && vid.duration > 0) {
        saveLastPos(meta.id, vid.currentTime);
        if (onProgress) onProgress((vid.currentTime / vid.duration) * 100, meta);
      }
    }
  });

  add(vid, "play", () => {
    const ico = $("#icoPlay");
    if (ico) ico.innerHTML = '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/>';
    bigPlay?.classList.add("off");
    host.classList.add("show");
    scheduleHide();
  });

  add(vid, "pause", () => {
    const ico = $("#icoPlay");
    if (ico) ico.innerHTML = '<path d="M8 5.2v13.6L19 12z"/>';
    host.classList.add("show");
    clearTimeout(hideTimer);
    if (!vid.ended && vid.readyState > 2) bigPlay?.classList.remove("off");
  });

  add(vid, "waiting", () => {
    if (!hasPlayedOnce && vid.currentTime > 0 && !vid.paused) {
      setLoad(60, "Buffering…");
      loaderEl?.classList.remove("out");
    }
  });

  add(vid, "playing", () => {
    hasPlayedOnce = true;
    hideLoader();
  });

  add(vid, "ended", () => {
    bigPlay?.classList.remove("off");
    clearLastPos(meta.id);
    if (typeof onEnded === "function") onEnded();
    else onNext();
  });

  add(vid, "error", () => {
    const code = vid.error && vid.error.code;
    const map = {
      1: ["Playback cancelled", "Tap play to try again."],
      2: ["Network error", "The video could not be downloaded. Check your connection."],
      3: ["Decode error", "This video uses a codec your browser cannot play."],
      4: ["Source not supported", "This link is not a playable video file, or format is unsupported."]
    };
    const m = map[code] || ["Playback failed", "Something went wrong while loading this video."];
    showError(m[0], m[1], vid.currentSrc || link);
  });

  const btnPlay = $("#btnPlay");
  if (btnPlay) {
    const fn = () => {
      if (vid.paused) vid.play().catch(showTapToPlay);
      else vid.pause();
    };
    add(btnPlay, "click", fn);
  }

  const btnBig = $("#bigPlayBtn");
  if (btnBig) {
    const fn = () => {
      bigPlay?.classList.add("off");
      if (isMutedFallback) {
        vid.muted = false;
        vid.volume = 1;
        isMutedFallback = false;
        hideUnmuteChip();
      }
      vid.play().catch(showTapToPlay);
    };
    add(btnBig, "click", fn);
  }

  const btnNext = $("#btnNext");
  if (btnNext) add(btnNext, "click", () => onNext());

  const btnMute = $("#btnMute");
  function paintVol() {
    const ico = $("#icoVol");
    if (!ico) return;
    const v = vid.muted ? 0 : vid.volume;
    if (v === 0) {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="m16 9.5 4 5M20 9.5l-4 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>';
    } else if (v < 0.5) {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 10.6a2.4 2.4 0 0 1 0 2.8l-1.2-1.2a1 1 0 0 0 0-.4z"/>';
    } else {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 8.4a5 5 0 0 1 0 7.2l-1.3-1.3a3.2 3.2 0 0 0 0-4.6z"/>';
    }
  }
  if (btnMute) {
    add(btnMute, "click", () => {
      vid.muted = !vid.muted;
      if (!vid.muted) { isMutedFallback = false; hideUnmuteChip(); }
      paintVol();
    });
  }
  paintVol();

  const btnSpeed = $("#btnSpeed");
  if (btnSpeed) {
    add(btnSpeed, "click", () => {
      speedIdx = (speedIdx + 1) % speedList.length;
      const s = speedList[speedIdx];
      vid.playbackRate = s;
      btnSpeed.textContent = s + "x";
      btnSpeed.classList.toggle("alt", s !== 1);
      toast("Speed " + s + "x");
    });
  }

  const btnPip = $("#btnPip");
  if (btnPip) {
    add(btnPip, "click", () => {
      if (!document.pictureInPictureEnabled || !vid.requestPictureInPicture)
        return toast("PiP not supported");
      if (document.pictureInPictureElement) document.exitPictureInPicture();
      else vid.requestPictureInPicture().catch(() => toast("PiP unavailable"));
    });
  }

  const btnFs = $("#btnFs");
  if (btnFs) {
    add(btnFs, "click", () => {
      if (document.fullscreenElement) { document.exitFullscreen(); return; }
      if (vid.webkitEnterFullscreen) { try { vid.webkitEnterFullscreen(); return; } catch (_) {} }
      if (host.requestFullscreen) { host.requestFullscreen().catch(() => {}); return; }
    });
  }

  function onFsChange() {
    const on = !!document.fullscreenElement;
    const ico = $("#icoFs");
    if (!ico) return;
    ico.innerHTML = on
      ? '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>'
      : '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>';
  }
  add(document, "fullscreenchange", onFsChange);

  function attemptAutoplay() {
    vid.muted = false;
    vid.volume = 1;
    const p = vid.play();
    if (p && p.catch) {
      p.catch((err) => {
        const blocked =
          err && (err.name === "NotAllowedError" || err.name === "SecurityError");
        if (!blocked) { showTapToPlay(); return; }

        vid.muted = true;
        isMutedFallback = true;
        const p2 = vid.play();
        if (p2 && p2.catch) p2.catch(() => showTapToPlay());

        const unmute = () => {
          vid.muted = false;
          vid.volume = 1;
          isMutedFallback = false;
          hideUnmuteChip();
          const again = vid.play();
          if (again && again.catch) again.catch(() => {});
        };
        showUnmuteChip(unmute);

        const once = () => {
          if (isMutedFallback) unmute();
          window.removeEventListener("pointerdown", once, true);
          window.removeEventListener("touchstart", once, true);
        };
        window.addEventListener("pointerdown", once, true);
        window.addEventListener("touchstart", once, true);
      });
    }
  }

  setLoad(30, "Starting playback…");
  attemptAutoplay();

  if (nextLink) {
    setTimeout(() => prefetchEpisodeLink(nextLink), 1500);
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    if (vid.paused) return;
    hideTimer = setTimeout(() => {
      host.classList.remove("show");
      host.classList.add("nocursor");
    }, 2800);
  }
  const onTouch = () => {
    host.classList.add("show");
    host.classList.remove("nocursor");
    scheduleHide();
  };
  add(host, "touchstart", onTouch, { passive: true });

  return function teardown() {
    clearTimeout(hideTimer);
    for (const [el, ev, fn, opt] of listeners) {
      try { el.removeEventListener(ev, fn, opt); } catch (_) {}
    }
    listeners.length = 0;
    try { vid.pause(); } catch (_) {}
  };
}

function showTapToPlay() {
  hideLoader();
  const hint = $("#bigPlayHint");
  if (hint) hint.textContent = "Tap to play";
  $("#bigPlay")?.classList.remove("off");
}

function showError(title, msg, link) {
  hideLoader();
  const host = $("#player");
  if (!host) return;
  host.querySelector(".perr")?.remove();

  const d = document.createElement("div");
  d.className = "perr";
  d.innerHTML =
    '<div class="box">' +
      '<div class="ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg></div>' +
      '<h4>' + esc(title) + '</h4>' +
      '<p>' + esc(msg) + '</p>' +
      (link
        ? '<a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open video in new tab' +
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8"/></svg></a>'
        : '') +
    '</div>';
  host.appendChild(d);
  $("#bigPlay")?.classList.add("off");
}

window.AnimePlayer = {
  mount: (videoData, options) => buildPlayer(videoData, options || {}),
  toast,
  fmtTime,
  esc,
  showError,
  prefetchEpisodeLink,
  getPlayer: () => player
};

})();

/* =====================================================================
   PAGE LOGIC
   ===================================================================== */
async function enterPiPIfPlaying(videoEl) {
  if (!videoEl) return;
  if (!("pictureInPictureEnabled" in document)) return;
  if (typeof videoEl.requestPictureInPicture !== "function") return;
  if (videoEl.paused || videoEl.readyState === 0) return;
  if (document.pictureInPictureElement === videoEl) return;
  try { await videoEl.requestPictureInPicture(); } catch (_) {}
}

function setupAutoPiP(playerEl) {
  const videoEl = playerEl?.querySelector("video");
  activePiPVideo = videoEl || null;
  if (!activePiPVideo) return;

  if ("mediaSession" in navigator && CURRENT_VIDEO) {
    const epNum = CURRENT_VIDEO.episode_number || 1;
    const seriesName = CURRENT_VIDEO.series_title || CURRENT_VIDEO.title || "AnimeHub";
    const thumb = normalizeMediaUrl(CURRENT_VIDEO.thumbnail);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${seriesName} — Ep ${epNum}`,
        artist: "AnimeHub",
        artwork: thumb ? [{ src: thumb, sizes: "512x512", type: "image/jpeg" }] : []
      });
    } catch (_) {}
  }

  if (!pipListenersAttached) {
    pipListenersAttached = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && activePiPVideo) enterPiPIfPlaying(activePiPVideo);
    });
    window.addEventListener("pagehide", () => {
      if (activePiPVideo) enterPiPIfPlaying(activePiPVideo);
    });
  }
}

function getCurrentIndex() {
  return EPISODES.findIndex((e) => e.id == videoId);
}
function getNextEpisode() {
  const i = getCurrentIndex();
  return i !== -1 && i < EPISODES.length - 1 ? EPISODES[i + 1] : null;
}

function startMainPlayer(playerEl, videoData) {
  if (!playerEl || !videoData) return;
  const next = getNextEpisode();
  const nextLink = next ? normalizeMediaUrl(next.video_link) : null;

  AnimePlayer.mount(videoData, {
    nextLink,
    onNext: () => {
      if (next) switchToEpisode(next.id, { autoPlay: true });
      else AnimePlayer.toast("No next episode");
    },
    onEnded: () => {
      if (next) switchToEpisode(next.id, { autoPlay: true });
      else AnimePlayer.toast("Series complete");
    }
  });
  setupAutoPiP(playerEl);
  renderLanguageSelector();
}

let switching = false;
async function switchToEpisode(newId, { autoPlay = true } = {}) {
  if (switching) return;
  if (!newId || newId == videoId) return;

  switching = true;
  const playerEl = document.getElementById("player");

  const curVid = playerEl?.querySelector("video");
  if (curVid && CURRENT_VIDEO && isFinite(curVid.currentTime) && curVid.currentTime > 5) {
    saveLastPos(CURRENT_VIDEO.id, curVid.currentTime);
  }

  const prevKey = getSeriesKey(CURRENT_VIDEO);
  let ep = EPISODES.find((e) => e.id == newId);

  try {
    showLoader("Loading episode…");

    if (!ep || !ep.video_link) {
      const res = await supabaseFetch(`videos?id=eq.${newId}&select=*`);
      const data = await res.json();
      if (!data.length) throw new Error("Episode not found");
      ep = data[0];
      const idx = EPISODES.findIndex((e) => e.id == newId);
      if (idx !== -1) EPISODES[idx] = { ...EPISODES[idx], ...ep };
    }

    CURRENT_VIDEO = ep;
    videoId = Number(ep.id);
    saveWatchedToLocal(ep);

    try {
      const url = new URL(location.href);
      url.searchParams.set("id", String(ep.id));
      history.replaceState(null, "", url.toString());
    } catch (_) {}

    const epNum = ep.episode_number || 1;
    const seriesName = ep.series_title || ep.title || "AnimeHub";
    document.title = `${seriesName} — Episode ${epNum} | AnimeHub`;

    const seriesHeadingEl = document.getElementById("seriesHeading");
    if (seriesHeadingEl) seriesHeadingEl.innerText = seriesName;

    const badge = document.getElementById("vbadge");
    if (badge) { badge.textContent = `EP${epNum}`; badge.classList.remove("hidden"); }

    const commentHeader = document.getElementById("commentHeaderLabel");
    if (commentHeader) commentHeader.innerText = `Episode ${epNum} Comments`;

    incrementViews().catch(() => {});
    const viewsEl = document.getElementById("vmeta");
    if (viewsEl) {
      const currentViews = Number(CURRENT_VIDEO.views || 0) + 1;
      viewsEl.innerHTML = `
        <svg class="w-3.5 h-3.5 text-accent shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"></path>
          <circle cx="12" cy="12" r="3"></circle>
        </svg>
        <span>${currentViews.toLocaleString()}</span>
      `;
    }

    const newKey = getSeriesKey(ep);
    const seriesChanged =
      prevKey && newKey && prevKey.toLowerCase() !== newKey.toLowerCase();

    if (seriesChanged) {
      await loadEpisodes();
    } else {
      updateActiveEpisodeButton(Number(ep.id));
      updateEpisodeSelect(Number(ep.id));
      updatePrevNextButtons();
      renderLanguageSelector();
    }

    startMainPlayer(playerEl, CURRENT_VIDEO);

    loadComments().catch((e) => console.error("comments:", e));
    loadRecommended().catch((e) => console.error("recommended:", e));

    try { playerEl?.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
  } catch (err) {
    console.error("switchToEpisode failed:", err);
    location.replace(`Watch.html?id=${encodeURIComponent(newId)}`);
  } finally {
    switching = false;
  }
}

function updateActiveEpisodeButton(newId) {
  const grid = document.getElementById("episodeGrid");
  if (!grid) return;
  const buttons = grid.querySelectorAll("button");
  const activeClass = SHOW_EPISODE_NAMES
    ? "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-accent text-black font-bold text-xs text-left shadow-[0_0_15px_rgba(245,176,65,0.35)] transition cursor-pointer"
    : "h-11 rounded-xl bg-accent text-black font-extrabold text-sm flex items-center justify-center shadow-[0_0_16px_rgba(245,176,65,0.4)] transition cursor-pointer";
  const inactiveClass = SHOW_EPISODE_NAMES
    ? "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-medium text-xs text-left transition cursor-pointer"
    : "h-11 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-semibold text-sm flex items-center justify-center transition cursor-pointer";

  EPISODES.forEach((ep, index) => {
    const btn = buttons[index];
    if (!btn) return;
    btn.className = ep.id == newId ? activeClass : inactiveClass;
  });
}
function updateEpisodeSelect(newId) {
  const select = document.getElementById("episodeSelect");
  if (select) select.value = String(newId);
}
function updatePrevNextButtons() {
  const currentIndex = getCurrentIndex();
  const previousButton = document.getElementById("prevEpisode");
  const nextButton = document.getElementById("nextEpisode");

  if (previousButton) {
    previousButton.disabled = currentIndex <= 0;
    previousButton.onclick = () => {
      if (currentIndex > 0) switchToEpisode(EPISODES[currentIndex - 1].id, { autoPlay: true });
    };
  }
  if (nextButton) {
    nextButton.disabled = currentIndex === -1 || currentIndex >= EPISODES.length - 1;
    nextButton.onclick = () => {
      if (currentIndex < EPISODES.length - 1)
        switchToEpisode(EPISODES[currentIndex + 1].id, { autoPlay: true });
    };
  }
}

/* ---------- language UI (player control bar single button + menu) ---------- */
function renderLanguageSelector() {
  const wrap = document.getElementById("langWrap");
  const btnLabel = document.getElementById("btnLangLabel");
  const menu = document.getElementById("langMenu");
  if (!wrap || !menu) return;

  // Include ALL languages including "default" (Original / Default)
  const langs = Object.keys(LANGUAGE_GROUPS).filter(
    (k) => Array.isArray(LANGUAGE_GROUPS[k]) && LANGUAGE_GROUPS[k].length > 0
  );

  if (langs.length < 2) {
    wrap.classList.remove("on");
    menu.classList.remove("open");
    menu.innerHTML = "";
    return;
  }

  wrap.classList.add("on");
  if (btnLabel) btnLabel.textContent = getLanguageShort(CURRENT_LANGUAGE);

  const frag = document.createDocumentFragment();
  langs.forEach((lang) => {
    const opt = document.createElement("button");
    opt.type = "button";
    const isActive = lang === CURRENT_LANGUAGE;
    opt.className = "lang-opt" + (isActive ? " active" : "");
    opt.innerHTML =
      "<span>" + getLanguageLabel(lang) + "</span>" +
      '<span class="dot"></span>';
    opt.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      menu.classList.remove("open");
      switchLanguage(lang);
    });
    frag.appendChild(opt);
  });
  menu.replaceChildren(frag);
}

function setupLanguageMenuEvents() {
  if (setupLanguageMenuEvents._done) return;
  setupLanguageMenuEvents._done = true;

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#btnLang");
    const menu = document.getElementById("langMenu");
    const wrap = document.getElementById("langWrap");
    if (!menu || !wrap) return;

    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      menu.classList.toggle("open");
      return;
    }
    if (!wrap.contains(e.target)) {
      menu.classList.remove("open");
    }
  });
}

function applyLanguageView(lang) {
  CURRENT_LANGUAGE = lang;
  const eps = (LANGUAGE_GROUPS[lang] || []).map((e) => ({ ...e }));
  eps.sort((a, b) => {
    const na = Number(a.episode_number) || 999999;
    const nb = Number(b.episode_number) || 999999;
    if (na !== nb) return na - nb;
    return new Date(a.created_at || 0) - new Date(b.created_at || 0);
  });

  EPISODES = eps.length ? eps : [CURRENT_VIDEO];

  const curEp = EPISODES.find((e) => e.id == videoId);
  if (curEp && !curEp.video_link && CURRENT_VIDEO.video_link) {
    curEp.video_link = CURRENT_VIDEO.video_link;
  }

  const select = document.getElementById("episodeSelect");
  if (select) {
    const frag = document.createDocumentFragment();
    EPISODES.forEach((episode, idx) => {
      const option = document.createElement("option");
      const epNum = episode.episode_number || idx + 1;
      option.value = episode.id;
      option.textContent = `Episode ${epNum}`;
      if (episode.id == videoId) option.selected = true;
      frag.appendChild(option);
    });
    select.replaceChildren(frag);
    select.onchange = () => switchToEpisode(Number(select.value), { autoPlay: true });
  }

  renderEpisodeGrid();
  updatePrevNextButtons();

  const countEl = document.getElementById("episodeCount");
  if (countEl) countEl.innerText = `${EPISODES.length} aired`;

  renderLanguageSelector();
}

function switchLanguage(newLang) {
  if (!newLang || newLang === CURRENT_LANGUAGE) return;
  const group = LANGUAGE_GROUPS[newLang];
  if (!Array.isArray(group) || !group.length) {
    AnimePlayer.toast("Not available in this language");
    return;
  }

  const currentList = LANGUAGE_GROUPS[CURRENT_LANGUAGE] || [];
  const curIdx = currentList.findIndex((e) => e.id == videoId);
  const curEpNum = Number(CURRENT_VIDEO?.episode_number || 0) || (curIdx >= 0 ? curIdx + 1 : 1);

  let targetEp = group.find((e) => Number(e.episode_number) === curEpNum);
  if (!targetEp && curIdx >= 0 && group[curIdx]) targetEp = group[curIdx];
  if (!targetEp) {
    targetEp = group[0];
    AnimePlayer.toast(`Ep ${curEpNum} not in ${getLanguageLabel(newLang)}, starting Ep 1`);
  }
  if (!targetEp) return;

  applyLanguageView(newLang);

  if (targetEp.id != videoId) {
    switchToEpisode(targetEp.id, { autoPlay: true });
  } else {
    updateActiveEpisodeButton(videoId);
    updateEpisodeSelect(videoId);
    updatePrevNextButtons();
  }
}

async function loadVideo() {
  const playerEl = document.getElementById("player");
  const seriesHeadingEl = document.getElementById("seriesHeading");

  if (!videoId) {
    seriesHeadingEl.innerText = "No Video Selected";
    AnimePlayer.showError("No video selected", "Choose a series or episode from the home page.");
    return;
  }

  try {
    const res = await supabaseFetch(`videos?id=eq.${videoId}&select=*`);
    const data = await res.json();

    if (!data.length) {
      seriesHeadingEl.innerText = "Video Not Found";
      AnimePlayer.showError(
        "Video not found",
        "This episode may have been removed or the link is broken."
      );
      return;
    }

    CURRENT_VIDEO = data[0];
    saveWatchedToLocal(CURRENT_VIDEO);

    const epNum = CURRENT_VIDEO.episode_number || 1;
    const seriesName = CURRENT_VIDEO.series_title || CURRENT_VIDEO.title || "AnimeHub";
    document.title = `${seriesName} — Episode ${epNum} | AnimeHub`;

    seriesHeadingEl.innerText = seriesName;

    const badge = document.getElementById("vbadge");
    if (badge) { badge.textContent = `EP${epNum}`; badge.classList.remove("hidden"); }

    const commentHeader = document.getElementById("commentHeaderLabel");
    if (commentHeader) commentHeader.innerText = `Episode ${epNum} Comments`;

    incrementViews().catch(() => {});

    const currentViews = Number(CURRENT_VIDEO.views || 0) + 1;
    const vmeta = document.getElementById("vmeta");
    if (vmeta) {
      vmeta.innerHTML = `
        <svg class="w-3.5 h-3.5 text-accent shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"></path>
          <circle cx="12" cy="12" r="3"></circle>
        </svg>
        <span>${currentViews.toLocaleString()}</span>
      `;
    }

    await loadEpisodes();

    playImaPreroll(playerEl, () => {
      startMainPlayer(playerEl, CURRENT_VIDEO);
    });
  } catch (error) {
    console.error(error);
    seriesHeadingEl.innerText = "Unable to load video";
    AnimePlayer.showError("Failed to load", "Could not load the video stream. Please try again.");
  }
}

async function incrementViews() {
  const response = await supabaseFetch("rpc/increment_video_views", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ video_id: videoId })
  });
  const updatedViews = await response.json();
  if (CURRENT_VIDEO) CURRENT_VIDEO.views = Number(updatedViews);
}

function renderEpisodeGrid() {
  const grid = document.getElementById("episodeGrid");
  if (!grid) return;

  grid.className = SHOW_EPISODE_NAMES
    ? "p-4 grid grid-cols-1 sm:grid-cols-2 gap-2"
    : "p-4 grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 gap-2.5";

  const frag = document.createDocumentFragment();

  EPISODES.forEach((episode, index) => {
    const isActive = episode.id == videoId;
    const epNumber = episode.episode_number || index + 1;

    const btn = document.createElement("button");
    btn.type = "button";

    if (SHOW_EPISODE_NAMES) {
      btn.className = isActive
        ? "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-accent text-black font-bold text-xs text-left shadow-[0_0_15px_rgba(245,176,65,0.35)] transition cursor-pointer"
        : "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-medium text-xs text-left transition cursor-pointer";
      const numSpan = document.createElement("span");
      numSpan.className = "shrink-0 font-extrabold";
      numSpan.textContent = epNumber + ".";
      const titleSpan = document.createElement("span");
      titleSpan.className = "truncate";
      titleSpan.textContent = episode.title || "Episode " + epNumber;
      btn.append(numSpan, titleSpan);
    } else {
      btn.className = isActive
        ? "h-11 rounded-xl bg-accent text-black font-extrabold text-sm flex items-center justify-center shadow-[0_0_16px_rgba(245,176,65,0.4)] transition cursor-pointer"
        : "h-11 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-semibold text-sm flex items-center justify-center transition cursor-pointer";
      btn.textContent = epNumber;
    }

    btn.addEventListener("click", () => {
      if (!isActive) switchToEpisode(episode.id, { autoPlay: true });
    });
    frag.appendChild(btn);
  });

  grid.replaceChildren(frag);
}

/* ---------- Fetch helper for language/group search ---------- */
async function fetchVideosByTerm(term) {
  const safeTerm = String(term || "")
    .replace(/[,()*%]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!safeTerm) return [];

  const selectVariants = [
    "id,title,series_title,episode_number,views,thumbnail,created_at,language",
    "id,title,series_title,episode_number,views,thumbnail,created_at"
  ];

  for (const selectCols of selectVariants) {
    // 1) Try OR on series_title + title
    try {
      const params = new URLSearchParams();
      params.set("select", selectCols);
      params.set("or", `(series_title.ilike.*${safeTerm}*,title.ilike.*${safeTerm}*)`);
      params.set("order", "episode_number.asc.nullslast,created_at.asc");
      params.set("limit", "500");
      const res = await supabaseFetch("videos?" + params.toString());
      const data = await res.json();
      if (Array.isArray(data) && data.length) return data;
    } catch (_) {}

    // 2) Try series_title only
    try {
      const params = new URLSearchParams();
      params.set("select", selectCols);
      params.set("series_title", `ilike.*${safeTerm}*`);
      params.set("order", "episode_number.asc.nullslast,created_at.asc");
      params.set("limit", "500");
      const res = await supabaseFetch("videos?" + params.toString());
      const data = await res.json();
      if (Array.isArray(data) && data.length) return data;
    } catch (_) {}

    // 3) Try title only
    try {
      const params = new URLSearchParams();
      params.set("select", selectCols);
      params.set("title", `ilike.*${safeTerm}*`);
      params.set("order", "episode_number.asc.nullslast,created_at.asc");
      params.set("limit", "500");
      const res = await supabaseFetch("videos?" + params.toString());
      const data = await res.json();
      if (Array.isArray(data) && data.length) return data;
    } catch (_) {}
  }

  return [];
}

async function loadEpisodes() {
  try {
    const currentKey = getSeriesKey(CURRENT_VIDEO);
    const candidateMap = new Map();

    if (CURRENT_VIDEO?.id != null) {
      candidateMap.set(String(CURRENT_VIDEO.id), CURRENT_VIDEO);
    }

    const terms = getSearchTerms(CURRENT_VIDEO);

    // Query with prioritized terms until we find >= 2 language groups
    for (const term of terms) {
      const rows = await fetchVideosByTerm(term);
      for (const r of rows) {
        if (r && r.id != null) candidateMap.set(String(r.id), r);
      }

      const nowCandidates = [...candidateMap.values()];
      const nowMatched = currentKey
        ? nowCandidates.filter((v) => getSeriesKey(v) === currentKey)
        : nowCandidates;
      const nowLangs = new Set(nowMatched.map((v) => detectLanguage(v) || "default"));
      if (nowLangs.size >= 2) break;
    }

    let candidates = [...candidateMap.values()];
    let matched = currentKey
      ? candidates.filter((v) => getSeriesKey(v) === currentKey)
      : candidates;

    // Fallback: exact series_title match if still only 1 language
    if (
      new Set(matched.map((v) => detectLanguage(v) || "default")).size < 2 &&
      CURRENT_VIDEO.series_title
    ) {
      for (const selectCols of [
        "id,title,series_title,episode_number,views,thumbnail,created_at,language",
        "id,title,series_title,episode_number,views,thumbnail,created_at"
      ]) {
        try {
          const params = new URLSearchParams();
          params.set("select", selectCols);
          params.set("series_title", `eq.${CURRENT_VIDEO.series_title}`);
          params.set("order", "episode_number.asc.nullslast,created_at.asc");
          const res = await supabaseFetch("videos?" + params.toString());
          const data = await res.json();
          if (Array.isArray(data) && data.length) {
            for (const r of data) {
              if (r?.id != null) candidateMap.set(String(r.id), r);
            }
            break;
          }
        } catch (_) {}
      }
      candidates = [...candidateMap.values()];
      matched = currentKey
        ? candidates.filter((v) => getSeriesKey(v) === currentKey)
        : candidates;
    }

    if (!matched.length) matched = [CURRENT_VIDEO];

    // Group by language
    const groups = {};
    for (const v of matched) {
      const lang = detectLanguage(v) || "default";
      if (!groups[lang]) groups[lang] = [];
      groups[lang].push(v);
    }

    LANGUAGE_GROUPS = groups;

    const currentLang = detectLanguage(CURRENT_VIDEO);
    let currentGroupKey;

    if (currentLang && groups[currentLang]) currentGroupKey = currentLang;
    else if (groups["default"]) currentGroupKey = "default";
    else currentGroupKey = Object.keys(groups)[0] || "default";

    CURRENT_LANGUAGE = currentGroupKey;
    applyLanguageView(currentGroupKey);
  } catch (error) {
    console.error("Episode loading error:", error);
    LANGUAGE_GROUPS = { default: [CURRENT_VIDEO] };
    applyLanguageView("default");
  }
}

function openEpisode(id) {
  if (!id) return;
  switchToEpisode(Number(id), { autoPlay: true });
}

/* =====================================================================
   "MORE LIKE THIS" / RECOMMENDED
   ===================================================================== */
function getRecommendedBox() {
  return (
    document.getElementById("recommended") ||
    document.getElementById("moreLikeThis") ||
    document.getElementById("recommendedList") ||
    document.querySelector("[data-recommended]") ||
    document.querySelector(".recommended, .more-like-this")
  );
}

function ensureRecommendedSection() {
  let box = getRecommendedBox();
  if (box) {
    let node = box;
    while (node && node !== document.body) {
      node.classList?.remove("hidden");
      node = node.parentElement;
    }
    return box;
  }

  const anchor =
    document.getElementById("episodeGrid") ||
    document.getElementById("commentsContainer") ||
    document.getElementById("player");
  if (!anchor || !anchor.parentNode) return null;

  const section = document.createElement("section");
  section.id = "recommendedSection";
  section.className = "mt-6";
  section.innerHTML =
    '<div class="flex items-center justify-between px-4 mb-3">' +
      '<h2 class="text-sm font-extrabold text-white tracking-wide">More Like This</h2>' +
    '</div>' +
    '<div id="recommended" class="flex gap-3 overflow-x-auto snap-x snap-mandatory px-4 pb-2" ' +
      'style="-webkit-overflow-scrolling:touch;scrollbar-width:none"></div>' +
    '<style>#recommended::-webkit-scrollbar{display:none}</style>';

  anchor.parentNode.insertBefore(section, anchor.nextSibling);
  return document.getElementById("recommended");
}

function renderRecommendedEmpty(box, msg) {
  if (!box) return;
  box.innerHTML =
    '<p class="text-xs text-gray-400 py-6 px-2">' + (msg || "Nothing here yet.") + "</p>";
}

async function loadRecommended() {
  const box = ensureRecommendedSection();
  if (!box) {
    console.warn("loadRecommended: no container found and could not create one");
    return;
  }

  if (!recommendedLoaded) {
    box.innerHTML = "";
    for (let i = 0; i < 4; i++) {
      const sk = document.createElement("div");
      sk.className =
        "w-[155px] sm:w-[180px] shrink-0 rounded-xl bg-surface border border-white/10 aspect-[2/3] animate-pulse";
      box.appendChild(sk);
    }
  }

  try {
    const params = new URLSearchParams();
    params.set("select", "id,title,series_title,episode_number,thumbnail,views,created_at");
    params.set("order", "views.desc");
    params.set("limit", "500");

    const res = await supabaseFetch("videos?" + params.toString());
    const data = await res.json();

    if (!Array.isArray(data) || !data.length) {
      renderRecommendedEmpty(box, "No recommendations yet.");
      return;
    }

    const currentSeriesKey = CURRENT_VIDEO
      ? getSeriesKey(CURRENT_VIDEO).toLowerCase()
      : "";

    const groups = new Map();
    for (const video of data) {
      const key = getSeriesKey(video);
      if (!key) continue;
      if (currentSeriesKey && key === currentSeriesKey) continue;

      let g = groups.get(key);
      if (!g) {
        g = { name: getBaseTitle(video) || key, key, episodes: [], totalViews: 0 };
        groups.set(key, g);
      }
      g.episodes.push(video);
      g.totalViews += Number(video.views || 0);
    }

    const topSeries = [...groups.values()]
      .filter((g) => g.episodes.length > 0)
      .sort((a, b) => b.totalViews - a.totalViews)
      .slice(0, 10);

    if (!topSeries.length) {
      renderRecommendedEmpty(box, "No other series found.");
      return;
    }

    const frag = document.createDocumentFragment();
    topSeries.forEach((series, idx) => {
      series.episodes.sort(
        (a, b) => Number(a.episode_number || 999999) - Number(b.episode_number || 999999)
      );

      const firstEpisode =
        series.episodes.find((ep) => Number(ep.episode_number) === 1) || series.episodes[0];
      if (!firstEpisode) return;

      const secondEpisode =
        series.episodes.find((ep) => Number(ep.episode_number) === 2) ||
        series.episodes[1] ||
        firstEpisode;

      const thumb = normalizeMediaUrl(
        secondEpisode.thumbnail || firstEpisode.thumbnail
      );
      const rank = idx + 1;

      const card = document.createElement("div");
      card.className =
        "w-[155px] sm:w-[180px] shrink-0 snap-start cursor-pointer group";

      const img = document.createElement("img");
      img.src = thumb || "default.jpg";
      img.alt = series.name;
      img.loading = "lazy";
      img.decoding = "async";
      img.className =
        "w-full h-full object-cover group-hover:scale-105 transition duration-300";
      img.onerror = () => { img.onerror = null; img.src = "default.jpg"; };

      const wrap = document.createElement("div");
      wrap.className =
        "relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-surface border border-white/10";
      wrap.appendChild(img);

      const badgeRank = document.createElement("span");
      badgeRank.className =
        "absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-sm border border-accent/40 text-accent text-[11px] font-bold z-10";
      badgeRank.textContent = `#${rank}`;

      const badgeTv = document.createElement("span");
      badgeTv.className =
        "absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-sm text-white text-[10px] font-bold uppercase z-10";
      badgeTv.textContent = "TV";

      const badgeEp = document.createElement("span");
      badgeEp.className =
        "absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold z-10";
      badgeEp.textContent = `EP ${series.episodes.length}`;

      wrap.append(badgeRank, badgeTv, badgeEp);
      card.appendChild(wrap);

      const title = document.createElement("h3");
      title.className =
        "mt-2 text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-accent transition";
      title.textContent = series.name;
      card.appendChild(title);

      const meta = document.createElement("p");
      meta.className = "mt-1 text-[11px] text-gray-400";
      meta.textContent = `${series.episodes.length} ep · ${series.totalViews.toLocaleString()} views`;
      card.appendChild(meta);

      const tags = document.createElement("div");
      tags.className = "mt-1.5 flex items-center gap-1.5";
      const tagA = document.createElement("span");
      tagA.className =
        "px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400";
      tagA.textContent = "Popular";
      const tagB = document.createElement("span");
      tagB.className =
        "px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400";
      tagB.textContent = "Series";
      tags.append(tagA, tagB);
      card.appendChild(tags);

      card.addEventListener("click", () => openEpisode(firstEpisode.id));
      frag.appendChild(card);
    });

    box.replaceChildren(frag);
    recommendedLoaded = true;
  } catch (error) {
    console.error("Recommendation error:", error);
    renderRecommendedEmpty(box, "Could not load recommendations.");
  }
}

/* =====================================================================
   UI BINDINGS
   ===================================================================== */
document.getElementById("menuBtn")?.addEventListener("click", () => {
  document.getElementById("mobileMenu")?.classList.toggle("hidden");
});

document.getElementById("shareBtn")?.addEventListener("click", async () => {
  const url = window.location.href;
  const title = CURRENT_VIDEO?.title || "Watch on AnimeHub";
  try {
    if (navigator.share) {
      await navigator.share({ title, text: `${title}\n${url}`, url });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      alert("Link copied to clipboard!");
    } else {
      prompt("Copy Link:", url);
    }
  } catch (_) {}
});

document.getElementById("toggleNamesBtn")?.addEventListener("click", () => {
  SHOW_EPISODE_NAMES = !SHOW_EPISODE_NAMES;
  const label = document.getElementById("toggleNamesLabel");
  if (label) label.textContent = SHOW_EPISODE_NAMES ? "Numbers" : "Names";
  renderEpisodeGrid();
});

const toggleCommentsBtn = document.getElementById("toggleCommentsBtn");
const commentsContainer = document.getElementById("commentsContainer");
const commentChevron = document.getElementById("commentChevron");

toggleCommentsBtn?.addEventListener("click", () => {
  if (!commentsContainer) return;
  const isHidden = commentsContainer.classList.toggle("hidden");
  toggleCommentsBtn.setAttribute("aria-expanded", String(!isHidden));
  commentChevron?.classList.toggle("rotate-180", !isHidden);
  if (!isHidden) document.getElementById("commentText")?.focus();
});

if (!localStorage.getItem("userName")) {
  localStorage.setItem("userName", "User" + Math.floor(Math.random() * 9999));
}

const editNameBtn = document.getElementById("editNameBtn");
if (editNameBtn) {
  editNameBtn.textContent = localStorage.getItem("userName");
  editNameBtn.addEventListener("click", () => {
    const current = localStorage.getItem("userName") || "";
    const updated = prompt("Enter your display name:", current);
    if (updated && updated.trim()) {
      const clean = updated.trim().slice(0, 24);
      localStorage.setItem("userName", clean);
      editNameBtn.textContent = clean;
    }
  });
}

const commentInput = document.getElementById("commentText");
const charCountEl = document.getElementById("charCount");

commentInput?.addEventListener("input", () => {
  if (charCountEl) charCountEl.textContent = `${commentInput.value.length}/500`;
});

async function sendComment() {
  const text = commentInput?.value.trim();
  if (!text || !videoId) return;
  const username = localStorage.getItem("userName") || "Guest";

  try {
    await supabaseFetch("comments", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ video_id: videoId, user_name: username, content: text })
    });
    commentInput.value = "";
    if (charCountEl) charCountEl.textContent = "0/500";
    await loadComments();
  } catch (error) {
    console.error(error);
    alert("Error posting comment!");
  }
}

document.getElementById("postCommentBtn")?.addEventListener("click", sendComment);
commentInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendComment(); }
});

async function loadComments() {
  if (!videoId) return;
  try {
    const params = new URLSearchParams();
    params.set("video_id", `eq.${videoId}`);
    params.set("select", "*");
    params.set("order", "created_at.desc");
    params.set("limit", "200");

    const res = await supabaseFetch("comments?" + params.toString());
    const data = await res.json();

    const list = document.getElementById("commentsList");
    if (!list) return;

    const countEl = document.getElementById("commentCount");
    if (countEl) countEl.innerText = data.length;

    if (!data.length) {
      list.innerHTML = `<p class="text-xs text-gray-500 text-center py-4">No comments yet. Be the first to comment!</p>`;
      list.scrollTop = 0;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const comment of data) {
      const item = document.createElement("div");
      item.className =
        "bg-card/90 border border-white/[0.08] rounded-xl p-3.5 shadow-sm";

      const user = document.createElement("div");
      user.className = "text-xs font-bold text-accent mb-1";
      user.textContent = comment.user_name || "Guest";

      const content = document.createElement("div");
      content.className = "text-xs sm:text-sm text-gray-200 break-words leading-relaxed";
      content.textContent = comment.content;

      item.append(user, content);
      frag.appendChild(item);
    }
    list.replaceChildren(frag);
    list.scrollTop = 0;
  } catch (error) {
    console.error("Comments loading error:", error);
  }
}

/* =====================================================================
   INIT
   ===================================================================== */
async function initPage() {
  setupBackToHome();
  setupLanguageMenuEvents();

  try {
    await loadVideo();
  } catch (e) {
    console.error("loadVideo failed:", e);
  }

  loadComments().catch((e) => console.error("comments:", e));
  loadRecommended().catch((e) => console.error("recommended:", e));
}

initPage();
