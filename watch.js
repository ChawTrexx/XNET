/* =====================================================================
   AnimeHub — watch.js (Mobile-only, optimized v2)
   - Supabase data
   - IMA preroll ads (autoplay-safe, timeout fallback)
   - AnimePlayer: inline, silent double-tap skip, touch-first
   - Loader stays until real playback starts
   ===================================================================== */

const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";

const IMA_AD_TAG_URL = "https://smooth-survey.com/dxm_FJzMd.G/NTvNZrGmUI/tenm/9Tu/Z/UqlPk/PoTKcx3UMrj_cx0bNWTYMGt/NLzbcjyrNBzRQF1/NYySZHs/aSWI1opHdaDP0Vxl";

const HEADERS = { apikey: API_KEY, Authorization: "Bearer " + API_KEY };
const HOME_PAGE_URL = "index.html";

const rawId = new URLSearchParams(location.search).get("id");
const videoId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;

let CURRENT_VIDEO = null;
let EPISODES = [];
let SHOW_EPISODE_NAMES = false;

let activePiPVideo = null;
let pipListenersAttached = false;
let backGuardAttached = false;

/* ---------- IMA ad state ---------- */
let imaAdDisplayContainer = null;
let imaAdsLoader = null;
let imaAdsManager = null;
let imaOnCompleteCallback = null;
let imaFinished = false;
let imaAdTimeout = null;
const IMA_AD_TIMEOUT_MS = 8000;

/* ---------- shared helpers ---------- */
function goHome() { location.replace(HOME_PAGE_URL); }

function setupBackToHome() {
  if (backGuardAttached) return;
  backGuardAttached = true;

  const pageBackBtn = document.getElementById("backBtn") || document.querySelector("[data-back-home]");
  pageBackBtn?.addEventListener("click", (e) => { e.preventDefault(); goHome(); });

  try {
    history.pushState({ watchHomeGuard: true }, "", location.href);
    window.addEventListener("popstate", goHome, { once: true });
  } catch (_) {}
}

/** Single URL normalizer used by both player + media URLs. */
function normalizeMediaUrl(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  // Pass iframe HTML through untouched for the player
  if (/^\s*<iframe\b/i.test(s)) {
    return s.includes("allow=")
      ? s
      : s.replace(/<iframe\b/i, '<iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture"');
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
      const updated = [title, ...list.filter((t) => String(t).trim().toLowerCase() !== title.toLowerCase())];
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

async function supabaseFetch(url, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${url}`, {
    ...options,
    headers: { ...HEADERS, ...(options.headers || {}) }
  });
  if (!response.ok) throw new Error(await response.text());
  return response;
}

/* =====================================================================
   IMA PREROLL ADS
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
    video.muted = true;
    video.controls = false;
    video.style.cssText = "width:100%;height:100%;object-fit:contain;background:#000;";
    containerEl.appendChild(video);
  }
  return video;
}

function finishImaAd(containerEl) {
  if (imaFinished) return;
  imaFinished = true;
  clearTimeout(imaAdTimeout);
  imaAdTimeout = null;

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

      imaAdsManager.addEventListener(AdError.AD_ERROR, endAd);
      imaAdsManager.addEventListener(AdEvent.ALL_ADS_COMPLETED, endAd);
      imaAdsManager.addEventListener(AdEvent.USER_CLOSE, endAd);
      imaAdsManager.addEventListener(AdEvent.STARTED, () => {
        clearTimeout(imaAdTimeout);
        imaAdTimeout = null;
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
  imaAdsLoader.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, () => finishImaAd(containerEl), false);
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
      imaAdsManager.resize(stage.clientWidth || 640, stage.clientHeight || 360, google.ima.ViewMode.NORMAL);
    } catch (_) {}
  }
});

/* =====================================================================
   ANIMEPLAYER (mobile-first, optimized)
   ===================================================================== */
(function () {
"use strict";

const $  = (s) => document.querySelector(s);
const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s));

const FALLBACK = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">' +
  '<rect width="300" height="450" fill="#171a23"/>' +
  '<circle cx="150" cy="205" r="34" fill="none" stroke="#f5b301" stroke-width="2.5" opacity=".55"/>' +
  '<path d="M142 190l24 15-24 15z" fill="#f5b301" opacity=".8"/></svg>'
);

let player = null;
let hideTimer = null;
const speedList = [1, 1.25, 1.5, 1.75, 2, 0.75];
let speedIdx = 0;
let lastSave = 0;
let opts = {};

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

function mimeFor(url) {
  let p = "";
  try { p = new URL(url).pathname.toLowerCase(); } catch (_) {}
  if (p.endsWith(".m3u8")) return "application/x-mpegURL";
  if (p.endsWith(".mpd"))  return "application/dash+xml";
  if (p.endsWith(".webm")) return "video/webm";
  if (/\.(ogv|ogg)$/.test(p)) return "video/ogg";
  return "video/mp4";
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
  setTimeout(() => l.classList.add("out"), 180);
}

function buildPlayer(v, options) {
  opts = options || {};
  const link = normalizeMediaUrl(v.video_link);
  const host = $("#player");
  if (!host) { console.error("AnimePlayer: #player container missing"); return; }

  $$("#player video, #player iframe, #player .perr, #player .ctrl").forEach((n) => n.remove());
  player = null;
  host.style.removeProperty("--ar");
  host.style.removeProperty("--maxh");

  if (!link) { showError("Invalid video link", "This episode has no playable source."); return; }

  // Iframe embed
  if (/^\s*<iframe\b/i.test(link)) {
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

  const vid = document.createElement("video");
  vid.id = "ahVideo";
  vid.setAttribute("playsinline", "");
  vid.setAttribute("webkit-playsinline", "");
  vid.setAttribute("preload", "auto");
  vid.controls = false;
  vid.volume = 1;
  vid.muted = false;
  vid.autoplay = true;

  // NOTE: poster deliberately NOT set (no placeholder image).

  const src = document.createElement("source");
  src.src = link;
  src.type = mimeFor(link);
  vid.appendChild(src);
  host.insertBefore(vid, host.firstChild);
  player = vid;

  buildControls(host);
  wireVideo(vid, link, v, opts);
  try { vid.load(); } catch (_) {}
}

function buildControls(host) {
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

function wireVideo(vid, link, meta, options) {
  const host = $("#player");
  const seek = $("#seek"), fill = $("#fill"), buf = $("#buf"), knob = $("#knob"), tip = $("#tip");
  const tCur = $("#tCur"), tDur = $("#tDur");
  const loaderEl = $("#loader");

  let dragging = false;
  let hasPlayedOnce = false;

  const onNext = options.onNext || (() => toast("No next episode"));
  const onEnded = options.onEnded || null;
  const onProgress = options.onProgress || null;

  /* ---------- video frame fit ---------- */
  function fitFrame() {
    const w = vid.videoWidth, h = vid.videoHeight;
    if (!w || !h) return;
    const ar = w / h;
    if (!isFinite(ar) || ar < 0.4 || ar > 3.2) return;
    host.style.setProperty("--ar", ar.toFixed(4));
    host.style.setProperty("--maxh", ar < 1.45 ? "70vh" : "74vh");
  }

  /* ---------- unified metadata handler ---------- */
  vid.addEventListener("loadedmetadata", () => {
    fitFrame();
    setLoad(72, "Buffering…");
    paint();
    // HEVC / MKV detection
    if (vid.videoWidth === 0) {
      setTimeout(() => {
        if (vid.videoWidth === 0 && !vid.error) {
          showError("Format not supported",
            "This file is likely HEVC / MKV, which browsers cannot decode. Pick another episode.",
            vid.currentSrc || link);
        }
      }, 2200);
    }
  });

  vid.addEventListener("resize", fitFrame);

  /* ---------- silent double-tap skip ---------- */
  let lastTapTs = 0, lastTapRegion = -1;
  host.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ctrl, .bigplay")) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const now = Date.now();
    const region = relX < 0.4 ? 0 : (relX > 0.6 ? 1 : -1);

    if (now - lastTapTs < 350 && region === lastTapRegion && region !== -1) {
      if (region === 0) vid.currentTime = Math.max(0, vid.currentTime - 10);
      else vid.currentTime = Math.min(vid.duration || 0, vid.currentTime + 10);
      hideLoader();
      lastTapTs = 0;
      lastTapRegion = -1;
    } else {
      lastTapTs = now;
      lastTapRegion = region;
    }
  });

  /* ---------- seek ---------- */
  function pctFromEvent(e) {
    const r = seek.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    return Math.max(0, Math.min(1, x / r.width));
  }

  function paint() {
    const d = vid.duration;
    if (!isFinite(d) || d <= 0) return;
    const p = (vid.currentTime / d) * 100;
    fill.style.width = p + "%";
    knob.style.left = p + "%";
    if (tCur) tCur.textContent = fmtTime(vid.currentTime);
    if (tDur) tDur.textContent = fmtTime(d);
    try {
      if (vid.buffered.length) {
        buf.style.width = (vid.buffered.end(vid.buffered.length - 1) / d * 100) + "%";
      }
    } catch (_) {}
  }

  function startDrag(e) {
    dragging = true;
    seek.classList.add("drag");
    const p = pctFromEvent(e);
    if (isFinite(vid.duration)) vid.currentTime = p * vid.duration;
    paint();
  }

  function moveDrag(e) {
    const p = pctFromEvent(e);
    tip.style.left = (p * 100) + "%";
    if (isFinite(vid.duration)) {
      tip.textContent = fmtTime(p * vid.duration);
      if (dragging) { vid.currentTime = p * vid.duration; paint(); }
    }
  }

  function endDrag() {
    dragging = false;
    seek.classList.remove("drag");
  }

  seek.addEventListener("touchstart", startDrag, { passive: true });
  seek.addEventListener("touchmove", (e) => { moveDrag(e); e.preventDefault(); }, { passive: false });
  seek.addEventListener("touchend", endDrag);
  seek.addEventListener("touchcancel", endDrag);

  /* ---------- media events (deduped) ---------- */
  vid.addEventListener("progress", () => { setLoad(82, "Buffering…"); paint(); });
  vid.addEventListener("canplay",  () => setLoad(94, "Starting…"));
  vid.addEventListener("durationchange", paint);

  // Single timeupdate handler: paint + loader check + throttled progress save
  vid.addEventListener("timeupdate", () => {
    paint();

    if (!hasPlayedOnce && vid.currentTime > 0.2 && vid.readyState >= 3) {
      if (loaderEl && !loaderEl.classList.contains("out")) hideLoader();
    }

    const now = Date.now();
    if (now - lastSave >= 5000) {
      lastSave = now;
      const d = vid.duration;
      if (isFinite(d) && d > 0 && onProgress) {
        onProgress((vid.currentTime / d) * 100, meta);
      }
    }
  });

  vid.addEventListener("play", () => {
    const ico = $("#icoPlay");
    if (ico) ico.innerHTML = '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/>';
    $("#bigPlay")?.classList.add("off");
    host.classList.add("show");
    scheduleHide();
  });

  vid.addEventListener("pause", () => {
    const ico = $("#icoPlay");
    if (ico) ico.innerHTML = '<path d="M8 5.2v13.6L19 12z"/>';
    host.classList.add("show");
    clearTimeout(hideTimer);
    if (!vid.ended && vid.readyState > 2) $("#bigPlay")?.classList.remove("off");
  });

  vid.addEventListener("waiting", () => {
    if (!hasPlayedOnce && vid.currentTime > 0 && !vid.paused) {
      setLoad(60, "Buffering…");
      loaderEl?.classList.remove("out");
    }
  });

  vid.addEventListener("playing", () => {
    hasPlayedOnce = true;
    hideLoader();
  });

  vid.addEventListener("ended", () => {
    $("#bigPlay")?.classList.remove("off");
    if (typeof onEnded === "function") onEnded();
  });

  vid.addEventListener("error", () => {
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

  /* ---------- buttons ---------- */
  $("#btnPlay")?.addEventListener("click", () => {
    if (vid.paused) vid.play().catch(showTapToPlay);
    else vid.pause();
  });

  $("#bigPlayBtn")?.addEventListener("click", () => {
    $("#bigPlay")?.classList.add("off");
    vid.play().catch(showTapToPlay);
  });

  $("#btnNext")?.addEventListener("click", onNext);

  $("#btnMute")?.addEventListener("click", () => { vid.muted = !vid.muted; paintVol(); });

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
  paintVol();

  $("#btnSpeed")?.addEventListener("click", () => {
    speedIdx = (speedIdx + 1) % speedList.length;
    const s = speedList[speedIdx];
    vid.playbackRate = s;
    const b = $("#btnSpeed");
    if (b) {
      b.textContent = s + "x";
      b.classList.toggle("alt", s !== 1);
    }
    toast("Speed " + s + "x");
  });

  $("#btnPip")?.addEventListener("click", () => {
    if (!document.pictureInPictureEnabled || !vid.requestPictureInPicture) return toast("PiP not supported");
    if (document.pictureInPictureElement) document.exitPictureInPicture();
    else vid.requestPictureInPicture().catch(() => toast("PiP unavailable"));
  });

  $("#btnFs")?.addEventListener("click", () => {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (vid.webkitEnterFullscreen) { try { vid.webkitEnterFullscreen(); return; } catch (_) {} }
    if (host.requestFullscreen) { host.requestFullscreen().catch(() => {}); return; }
  });

  document.addEventListener("fullscreenchange", () => {
    const on = !!document.fullscreenElement;
    const ico = $("#icoFs");
    if (!ico) return;
    ico.innerHTML = on
      ? '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>'
      : '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>';
  });

  /* ---------- autoplay ---------- */
  function attempt() {
    vid.muted = false;
    vid.volume = 1;
    const p = vid.play();
    if (p && p.catch) {
      p.catch((err) => {
        if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
          showTapToPlay();
        }
      });
    }
  }
  setLoad(30, "Starting playback…");
  attempt();

  /* ---------- controls show/hide ---------- */
  function scheduleHide() {
    clearTimeout(hideTimer);
    if (vid.paused) return;
    hideTimer = setTimeout(() => {
      host.classList.remove("show");
      host.classList.add("nocursor");
    }, 2800);
  }

  host.addEventListener("touchstart", () => {
    host.classList.add("show");
    host.classList.remove("nocursor");
    scheduleHide();
  }, { passive: true });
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
      (link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open video in new tab' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8"/></svg></a>' : '') +
    '</div>';
  host.appendChild(d);
  $("#bigPlay")?.classList.add("off");
}

window.AnimePlayer = {
  mount: (videoData, options) => { opts = options || {}; buildPlayer(videoData, opts); },
  toast,
  fmtTime,
  esc,
  showError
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

function startMainPlayer(playerEl, videoData) {
  if (!playerEl || !videoData) return;
  const currentIdx = EPISODES.findIndex((e) => e.id == videoId);
  const hasNext = currentIdx !== -1 && currentIdx < EPISODES.length - 1;

  AnimePlayer.mount(videoData, {
    onNext: () => {
      if (hasNext) openEpisode(EPISODES[currentIdx + 1].id);
      else AnimePlayer.toast("No next episode");
    },
    onEnded: () => {
      if (hasNext) openEpisode(EPISODES[currentIdx + 1].id);
    }
  });
  setupAutoPiP(playerEl);
}

async function loadVideo() {
  const playerEl = document.getElementById("player");
  const seriesHeadingEl = document.getElementById("seriesHeading");
  const episodeSubheadingEl = document.getElementById("episodeSubheading");

  if (!videoId) {
    seriesHeadingEl.innerText = "No Video Selected";
    episodeSubheadingEl.innerText = "Choose a series or episode from the home page.";
    episodeSubheadingEl.classList.remove("hidden");
    AnimePlayer.showError("No video selected", "Choose a series or episode from the home page.");
    return;
  }

  try {
    const res = await supabaseFetch(`videos?id=eq.${videoId}&select=*`);
    const data = await res.json();

    if (!data.length) {
      seriesHeadingEl.innerText = "Video Not Found";
      episodeSubheadingEl.innerText = "This episode may have been removed.";
      episodeSubheadingEl.classList.remove("hidden");
      AnimePlayer.showError("Video not found", "This episode may have been removed or the link is broken.");
      return;
    }

    CURRENT_VIDEO = data[0];
    saveWatchedToLocal(CURRENT_VIDEO);

    const epNum = CURRENT_VIDEO.episode_number || 1;
    const seriesName = CURRENT_VIDEO.series_title || CURRENT_VIDEO.title || "AnimeHub";
    const epTitle = CURRENT_VIDEO.title || `Episode ${epNum}`;

    document.title = `${seriesName} — Episode ${epNum} | AnimeHub`;

    seriesHeadingEl.innerText = seriesName;
    episodeSubheadingEl.innerText = `Episode ${epNum}: ${epTitle}`;
    episodeSubheadingEl.classList.remove("hidden");

    const badge = document.getElementById("vbadge");
    if (badge) { badge.textContent = `EP${epNum}`; badge.classList.remove("hidden"); }

    const commentHeader = document.getElementById("commentHeaderLabel");
    if (commentHeader) commentHeader.innerText = `Episode ${epNum} Comments`;

    // Views increment must not block playback
    await incrementViews().catch(() => {});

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
  CURRENT_VIDEO.views = Number(updatedViews);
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

    btn.addEventListener("click", () => { if (!isActive) openEpisode(episode.id); });
    frag.appendChild(btn);
  });

  grid.replaceChildren(frag);
}

async function loadEpisodes() {
  const select = document.getElementById("episodeSelect");
  const previousButton = document.getElementById("prevEpisode");
  const nextButton = document.getElementById("nextEpisode");

  try {
    let query;
    if (CURRENT_VIDEO.series_title) {
      const params = new URLSearchParams();
      params.set("select", "id,title,episode_number,views,thumbnail,created_at");
      params.set("series_title", `eq.${CURRENT_VIDEO.series_title}`);
      params.set("order", "episode_number.asc.nullslast,created_at.asc");
      query = "videos?" + params.toString();
    } else {
      query = `videos?id=eq.${videoId}&select=id,title,episode_number,views,thumbnail,created_at`;
    }

    const res = await supabaseFetch(query);
    EPISODES = await res.json();
    if (!EPISODES.length) EPISODES = [CURRENT_VIDEO];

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
      select.onchange = () => openEpisode(select.value);
    }

    renderEpisodeGrid();

    const currentIndex = EPISODES.findIndex((ep) => ep.id == videoId);
    const countEl = document.getElementById("episodeCount");
    if (countEl) countEl.innerText = `${EPISODES.length} aired`;

    if (previousButton) {
      previousButton.disabled = currentIndex <= 0;
      previousButton.onclick = () => { if (currentIndex > 0) openEpisode(EPISODES[currentIndex - 1].id); };
    }
    if (nextButton) {
      nextButton.disabled = currentIndex === -1 || currentIndex >= EPISODES.length - 1;
      nextButton.onclick = () => { if (currentIndex < EPISODES.length - 1) openEpisode(EPISODES[currentIndex + 1].id); };
    }
  } catch (error) {
    console.error("Episode loading error:", error);
  }
}

function openEpisode(id) {
  if (!id) return;
  location.replace(`Watch.html?id=${encodeURIComponent(id)}`);
}

async function loadRecommended() {
  const box = document.getElementById("recommended");
  if (!box) return;

  try {
    const params = new URLSearchParams();
    params.set("select", "id,title,series_title,episode_number,thumbnail,views,created_at");
    params.set("order", "views.desc");
    params.set("limit", "500");

    const res = await supabaseFetch("videos?" + params.toString());
    const data = await res.json();

    const currentSeriesKey = CURRENT_VIDEO
      ? (CURRENT_VIDEO.series_title || CURRENT_VIDEO.title || "").trim().toLowerCase()
      : "";

    // Group by series in one pass
    const groups = new Map();
    for (const video of data) {
      const name = (video.series_title || video.title || "Untitled").trim();
      if (currentSeriesKey && name.toLowerCase() === currentSeriesKey) continue;
      let g = groups.get(name);
      if (!g) { g = { name, episodes: [], totalViews: 0 }; groups.set(name, g); }
      g.episodes.push(video);
      g.totalViews += Number(video.views || 0);
    }

    const top10Series = [...groups.values()]
      .sort((a, b) => b.totalViews - a.totalViews)
      .slice(0, 10);

    if (!top10Series.length) {
      box.innerHTML = `<p class="text-xs text-gray-400 py-6">No other series found.</p>`;
      return;
    }

    const frag = document.createDocumentFragment();

    top10Series.forEach((series, idx) => {
      series.episodes.sort((a, b) =>
        Number(a.episode_number || 999999) - Number(b.episode_number || 999999)
      );
      const firstEpisode = series.episodes.find((ep) => Number(ep.episode_number) === 1) || series.episodes[0];
      const thumb = normalizeMediaUrl(firstEpisode.thumbnail);
      const rank = idx + 1;

      const card = document.createElement("div");
      card.className = "w-[155px] sm:w-[180px] shrink-0 snap-start cursor-pointer group";

      const img = document.createElement("img");
      img.src = thumb || "default.jpg";
      img.alt = series.name;
      img.loading = "lazy";
      img.className = "w-full h-full object-cover group-hover:scale-105 transition duration-300";
      img.onerror = () => { img.src = "default.jpg"; };

      card.innerHTML = `
        <div class="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-surface border border-white/10">
          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs border border-accent/40 text-accent text-[11px] font-bold z-10">#${rank}</span>
          <span class="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[10px] font-bold uppercase z-10">TV</span>
          <span class="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold z-10">EP ${series.episodes.length}</span>
        </div>
        <h3 class="mt-2 text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-accent transition">${esc(series.name)}</h3>
        <p class="mt-1 text-[11px] text-gray-400">${series.episodes.length} ep | ${series.totalViews.toLocaleString()} views</p>
        <div class="mt-1.5 flex items-center gap-1.5">
          <span class="px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400">Popular</span>
          <span class="px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400">Series</span>
        </div>
      `;

      // Insert img into the image wrapper
      const imgWrap = card.querySelector(".relative");
      if (imgWrap) imgWrap.prepend(img);

      card.addEventListener("click", () => openEpisode(firstEpisode.id));
      frag.appendChild(card);
    });

    box.replaceChildren(frag);
  } catch (error) {
    console.error("Recommendation error:", error);
    box.innerHTML = "";
  }
}

/* ---------- UI bindings ---------- */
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
      item.className = "bg-card/90 border border-white/[0.08] rounded-xl p-3.5 shadow-sm";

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

async function initPage() {
  setupBackToHome();
  await loadVideo();
  // These can run in parallel — neither blocks playback
  await Promise.allSettled([loadComments(), loadRecommended()]);
}

initPage();
