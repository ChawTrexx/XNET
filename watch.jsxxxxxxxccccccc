/* =====================================================================
   AnimeHub — watch.js
   Multi-Audio (External .m4a sync) + External WebVTT CC + IMA Ads
   ===================================================================== */

const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";

const IMA_AD_TAG_URL = "https://s.magsrv.com/v1/vast.php?idz=6138502&ex-av=name";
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

/* ---------- helpers ---------- */
function goHome() { location.replace(HOME_PAGE_URL); }

function setupBackToHome() {
  if (backGuardAttached) return;
  backGuardAttached = true;
  const pageBackBtn = document.getElementById("backBtn") || document.querySelector("[data-back-home]");
  if (pageBackBtn) {
    pageBackBtn.addEventListener("click", (e) => { e.preventDefault(); goHome(); });
  }
  try {
    history.pushState({ watchHomeGuard: true }, "", location.href);
    window.addEventListener("popstate", () => { goHome(); });
  } catch (e) {}
}

function normalizeMediaUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.hostname.endsWith("dropbox.com")) {
      url.searchParams.set("raw", "1");
      url.searchParams.delete("dl");
    }
    return url.href;
  } catch (e) {}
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
  } catch (e) {}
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

function finishImaAd(containerEl) {
  if (imaFinished) return;
  imaFinished = true;
  if (containerEl) containerEl.classList.add("hidden");
  if (imaAdsManager) {
    try { imaAdsManager.destroy(); } catch (_) {}
    imaAdsManager = null;
  }
  const cb = imaOnCompleteCallback;
  imaOnCompleteCallback = null;
  if (typeof cb === "function") cb();
}

function initImaSdkOnce(containerEl) {
  if (imaAdsLoader || !window.google || !google.ima) return;
  imaAdDisplayContainer = new google.ima.AdDisplayContainer(containerEl);
  imaAdsLoader = new google.ima.AdsLoader(imaAdDisplayContainer);

  imaAdsLoader.addEventListener(
    google.ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED,
    (event) => {
      if (imaFinished) return;
      const renderingSettings = new google.ima.AdsRenderingSettings();
      imaAdsManager = event.getAdsManager({ currentTime: 0 }, renderingSettings);
      imaAdsManager.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, () => finishImaAd(containerEl));
      imaAdsManager.addEventListener(google.ima.AdEvent.Type.ALL_ADS_COMPLETED, () => finishImaAd(containerEl));
      imaAdsManager.addEventListener(google.ima.AdEvent.Type.USER_CLOSE, () => finishImaAd(containerEl));
      try {
        const stage = getPlayerStageElement();
        const width = stage?.clientWidth || containerEl.clientWidth || 640;
        const height = stage?.clientHeight || containerEl.clientHeight || 360;
        imaAdsManager.init(width, height, google.ima.ViewMode.NORMAL);
        imaAdsManager.start();
      } catch (_) { finishImaAd(containerEl); }
    },
    false
  );
  imaAdsLoader.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, () => finishImaAd(containerEl), false);
}

function playImaPreroll(playerEl, onDone, adTagUrl = IMA_AD_TAG_URL) {
  imaFinished = false;
  imaOnCompleteCallback = onDone;

  const containerEl = getOrCreateImaContainer(playerEl);
  if (!window.google || !google.ima || !adTagUrl || !containerEl) {
    finishImaAd(containerEl);
    return;
  }
  containerEl.classList.remove("hidden");
  initImaSdkOnce(containerEl);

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
   ANIMEPLAYER — UPDATED MULTI-AUDIO & CC
   ===================================================================== */
(function(){
"use strict";

var $  = function(s){ return document.querySelector(s); };
var $$ = function(s){ return Array.prototype.slice.call(document.querySelectorAll(s)); };

var FALLBACK = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">' +
  '<rect width="300" height="450" fill="#171a23"/>' +
  '<circle cx="150" cy="205" r="34" fill="none" stroke="#f5b301" stroke-width="2.5" opacity=".55"/>' +
  '<path d="M142 190l24 15-24 15z" fill="#f5b301" opacity=".8"/></svg>'
);

var player = null, hideTimer = null;
var speedList = [1, 1.25, 1.5, 1.75, 2, 0.75], speedIdx = 0;
var autoplayBlocked = false, lastSave = 0, lastPct = 0;
var opts = {};

function esc(v){
  return String(v == null ? "" : v).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
function fmtTime(s){
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  var mm = (h && m < 10 ? "0" : "") + m;
  var ss = (sec < 10 ? "0" : "") + sec;
  return (h ? h + ":" : "") + mm + ":" + ss;
}
function safeImg(u){
  try { var x = new URL(u);
    if (x.protocol === "https:" || x.protocol === "http:") return x.href;
  } catch(e){}
  return FALLBACK;
}
function toast(msg){
  var t = document.getElementById("toast");
  if (!t) { console.log(msg); return; }
  var m = document.getElementById("toastMsg");
  if (m) m.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(function(){ t.classList.remove("on"); }, 2200);
}

function normalizeLink(raw){
  var s = String(raw || "").trim();
  if (!s) return "";
  if (/^\s*<iframe\b/i.test(s)){
    return s.indexOf("allow=") !== -1 ? s
      : s.replace(/<iframe\b/i, '<iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture"');
  }
  try {
    var u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (u.hostname === "www.dropbox.com" || u.hostname === "dropbox.com"){
      u.searchParams.set("raw", "1");
      u.searchParams.delete("dl");
      u.hostname = "dl.dropboxusercontent.com";
    }
    return u.href;
  } catch(e){ return ""; }
}
function mimeFor(url){
  var p = "";
  try { p = new URL(url).pathname.toLowerCase(); } catch(e){}
  if (/\.m3u8$/.test(p)) return "application/x-mpegURL";
  if (/\.mpd$/.test(p))  return "application/dash+xml";
  if (/\.webm$/.test(p)) return "video/webm";
  if (/\.(ogv|ogg)$/.test(p)) return "video/ogg";
  return "video/mp4";
}
function getBaseUrl(link){
  try {
    var u = new URL(link, location.href);
    var p = u.pathname.replace(/\.[^.\/]+$/, "");
    return u.origin + p;
  } catch(e){
    return link.replace(/\.[^.\/]+$/, "");
  }
}

/* ---------- Loader ---------- */
function setLoad(pct, sub){
  pct = Math.max(0, Math.min(100, pct));
  lastPct = pct;
  var bar = $("#loadBar"); if (bar) bar.style.width = pct + "%";
  if (sub) { var s = $("#loadSub"); if (s) s.textContent = sub; }
  var pctEl = $("#loadPct"); if (pctEl) pctEl.textContent = Math.round(pct) + "%";
}
function showLoader(){
  var l = $("#loader"); if (!l) return;
  l.classList.remove("out");
  if (!$("#loadPct")) {
    var loader = $("#loader");
    var subEl = $("#loadSub");
    var pctEl = document.createElement("div");
    pctEl.id = "loadPct";
    pctEl.style.cssText = "font-size:22px;font-weight:800;color:#f5b301;letter-spacing:0.5px;margin-top:2px;text-align:center;";
    pctEl.textContent = "0%";
    if (subEl && subEl.parentNode) subEl.parentNode.insertBefore(pctEl, subEl.nextSibling);
    else if (loader) loader.appendChild(pctEl);
  }
  setLoad(6, "Connecting…");
}
function hideLoader(){
  var l = $("#loader"); if (!l) return;
  setLoad(100, "Ready");
  setTimeout(function(){ l.classList.add("out"); }, 180);
}

function buildPlayer(v, options){
  opts = options || {};
  var link = normalizeLink(v.video_link);
  var host = $("#player");
  if (!host){ console.error("AnimePlayer: #player container missing"); return; }

  $$("#player video, #player iframe, #player .perr, #player .ctrl").forEach(function(n){ n.remove(); });
  var oldAudio = document.getElementById("ahAudio");
  if (oldAudio) oldAudio.remove();
  player = null;
  host.style.removeProperty("--ar");
  host.style.removeProperty("--maxh");

  if (!link){ showError("Invalid video link", "This episode has no playable source."); return; }

  if (/^\s*<iframe\b/i.test(link)){
    hideLoader();
    var tmp = document.createElement("div");
    tmp.innerHTML = link;
    var f = tmp.querySelector("iframe");
    if (f){
      f.setAttribute("allowfullscreen", "");
      f.setAttribute("loading", "eager");
      host.appendChild(f);
    }
    $("#bigPlay").classList.add("off");
    return;
  }

  var vid = document.createElement("video");
  vid.id = "ahVideo";
  vid.setAttribute("playsinline", "");
  vid.setAttribute("webkit-playsinline", "");
  vid.setAttribute("preload", "auto");
  vid.setAttribute("crossorigin", "anonymous");
  vid.controls = false;
  vid.volume = 1;
  vid.muted = false;
  vid.autoplay = true;
  if (v.thumbnail) vid.setAttribute("poster", safeImg(v.thumbnail));

  var src = document.createElement("source");
  src.src = link;
  src.type = mimeFor(link);
  vid.appendChild(src);
  host.insertBefore(vid, host.firstChild);
  player = vid;

  buildControls(host);
  wireVideo(vid, link, v, opts);
  try { vid.load(); } catch(e){}
}

function buildControls(host){
  var ctrl = document.createElement("div");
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
      '<div class="vol" id="vol">' +
        '<button class="cbtn" id="btnMute" aria-label="Mute">' +
          '<svg viewBox="0 0 24 24" fill="currentColor" id="icoVol"><path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 8.4a5 5 0 0 1 0 7.2l-1.3-1.3a3.2 3.2 0 0 0 0-4.6z"/></svg>' +
        '</button>' +
        '<div class="vol-slider"><input type="range" id="volRange" min="0" max="1" step="0.02" value="1" aria-label="Volume"></div>' +
      '</div>' +
      '<span class="time"><span id="tCur">0:00</span><span class="sep">/</span><span id="tDur">0:00</span></span>' +
      '<div style="flex:1"></div>' +
      /* Audio Track */
      '<div class="ccwrap" id="audioWrap" style="display:none">' +
        '<button class="cbtn cc" id="btnAudio" aria-label="Audio track" aria-haspopup="true" aria-expanded="false" title="Audio (A)">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5v5h3.2L12 19V5L6.2 9.5H3z"/><path d="M15.8 8.6a5 5 0 0 1 0 6.8"/><path d="M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>' +
        '</button>' +
        '<div class="ccmenu" id="audioMenu" role="menu">' +
          '<div class="hd">Audio Track</div>' +
          '<div id="audioList"></div>' +
        '</div>' +
      '</div>' +
      /* Subtitles */
      '<div class="ccwrap" id="ccWrap">' +
        '<button class="cbtn cc" id="btnCc" aria-label="Subtitles" aria-haspopup="true" aria-expanded="false" title="Subtitles (C)">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M9.4 10.2a2.6 2.6 0 0 0 0 3.6M15.6 10.2a2.6 2.6 0 0 1 0 3.6"/></svg>' +
        '</button>' +
        '<div class="ccmenu" id="ccMenu" role="menu">' +
          '<div class="hd">Subtitles</div>' +
          '<button class="ccopt sel" data-cc="0" role="menuitem">' +
            '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>' +
            '<span class="lbl">Off</span></button>' +
          '<button class="ccopt" data-cc="en" role="menuitem">' +
            '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>' +
            '<span class="lbl">English</span><span class="tag">EN</span></button>' +
          '<div class="ccnote" id="ccNote">English subtitles</div>' +
        '</div>' +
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

function wireVideo(vid, link, meta, options){
  var host = $("#player");
  var seek = $("#seek"), fill = $("#fill"), buf = $("#buf"), knob = $("#knob"), tip = $("#tip");
  var dragging = false;
  var onNext = options.onNext || function(){ toast("No next episode"); };
  var onProgress = options.onProgress || null;

  /* Volume state (applies to extAudio when active) */
  var userVol = 1, userMuted = false;

  function fitFrame(){
    var w = vid.videoWidth, h = vid.videoHeight;
    if (!w || !h) return;
    var ar = w / h;
    if (!isFinite(ar) || ar < 0.4 || ar > 3.2) return;
    host.style.setProperty("--ar", ar.toFixed(4));
    host.style.setProperty("--maxh", ar < 1.45 ? "70vh" : "74vh");
  }
  vid.addEventListener("loadedmetadata", fitFrame);
  vid.addEventListener("resize", fitFrame);

  /* =====================================================================
     EXTERNAL MULTI-AUDIO SUPPORT
     ===================================================================== */
  var extAudio = null;
  var audioTracksList = [];
  var currentAudioIdx = 0;
  var usingExtAudio = false;
  var audioProbed = false;
  var AUDIO_CANDIDATES = [
    { code: "hin", label: "Hindi" },
    { code: "eng", label: "English" },
    { code: "jpn", label: "Japanese" },
    { code: "tam", label: "Tamil" },
    { code: "tel", label: "Telugu" },
    { code: "mal", label: "Malayalam" },
    { code: "kan", label: "Kannada" },
    { code: "ben", label: "Bengali" }
  ];

  function ensureExtAudio(){
    if (extAudio) return extAudio;
    extAudio = document.getElementById("ahAudio");
    if (!extAudio) {
      extAudio = document.createElement("audio");
      extAudio.id = "ahAudio";
      extAudio.preload = "auto";
      extAudio.crossOrigin = "anonymous";
      extAudio.style.display = "none";
      document.body.appendChild(extAudio);
    }
    return extAudio;
  }

  function probeAudioFile(url){
    return fetch(url, { method: "HEAD" })
      .then(function(r){ if (r.ok) return true; throw 0; })
      .catch(function(){
        return fetch(url, { headers: { Range: "bytes=0-1" } })
          .then(function(r){ return !!(r.ok || r.status === 206); })
          .catch(function(){ return false; });
      });
  }

  function probeAudioTracks(){
    if (audioProbed) return;
    audioProbed = true;
    var base = getBaseUrl(link);
    var tasks = AUDIO_CANDIDATES.map(function(c){
      var url = base + "_" + c.code + ".m4a";
      return probeAudioFile(url).then(function(ok){
        return ok ? { code: c.code, label: c.label, url: url } : null;
      });
    });

    Promise.all(tasks).then(function(results){
      audioTracksList = results.filter(Boolean);
      if (!audioTracksList.length) {
        // Fallback: native audioTracks (desktop Chrome)
        try {
          if (vid.audioTracks && vid.audioTracks.length > 1) {
            for (var i = 0; i < vid.audioTracks.length; i++) {
              audioTracksList.push({
                code: "native_" + i,
                label: (vid.audioTracks[i].language || "Track " + (i + 1)),
                native: true,
                idx: i
              });
            }
          }
        } catch(e){}
      }
      if (audioTracksList.length) {
        var wrap = $("#audioWrap");
        if (wrap) wrap.style.display = "";
        currentAudioIdx = 0;
        renderAudioOptions();
        paintAudioMenu();
        // Activate first external track silently
        if (!audioTracksList[0].native) {
          selectAudioIndex(0, true);
        }
      }
    });
  }

  function renderAudioOptions(){
    var list = $("#audioList");
    if (!list) return;
    list.innerHTML = "";
    audioTracksList.forEach(function(tr, i){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ccopt" + (i === currentAudioIdx ? " sel" : "");
      btn.dataset.audio = i;
      btn.setAttribute("role", "menuitem");
      btn.innerHTML =
        '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>' +
        '<span class="lbl">' + esc(tr.label) + '</span>' +
        (i === currentAudioIdx ? '<span class="tag">ON</span>' : '');
      btn.addEventListener("click", function(e){
        e.stopPropagation();
        selectAudioIndex(i, false);
        closeAudioMenu();
      });
      list.appendChild(btn);
    });
  }

  function paintAudioMenu(){
    var items = $$("#audioList .ccopt");
    items.forEach(function(item){
      var idx = Number(item.dataset.audio);
      item.classList.toggle("sel", idx === currentAudioIdx);
      var tag = item.querySelector(".tag");
      if (tag) tag.remove();
      if (idx === currentAudioIdx) {
        var s = document.createElement("span");
        s.className = "tag";
        s.textContent = "ON";
        item.appendChild(s);
      }
    });
    var btn = $("#btnAudio");
    if (btn) btn.classList.toggle("on", usingExtAudio || audioTracksList.length > 0);
  }

  function selectAudioIndex(idx, silent){
    if (!audioTracksList[idx]) return;
    currentAudioIdx = idx;
    var tr = audioTracksList[idx];

    if (tr.native) {
      // Desktop native audioTracks switch
      usingExtAudio = false;
      try {
        for (var i = 0; i < vid.audioTracks.length; i++) {
          vid.audioTracks[i].enabled = (i === tr.idx);
        }
      } catch(e){}
      vid.muted = userMuted;
      vid.volume = userVol;
      if (extAudio) extAudio.pause();
      paintAudioMenu();
      if (!silent) toast("Audio: " + tr.label);
      return;
    }

    usingExtAudio = true;
    vid.muted = true; // main video track muted; sound comes from extAudio

    var ea = ensureExtAudio();
    if (ea.src !== tr.url) {
      ea.src = tr.url;
      ea.load();
    }

    function applyAudioState(){
      ea.volume = userVol;
      ea.muted = userMuted;
      ea.playbackRate = vid.playbackRate;
      try { ea.currentTime = vid.currentTime; } catch(e){}
      if (!vid.paused) {
        ea.play().catch(function(){});
      }
      paintAudioMenu();
    }

    if (ea.readyState >= 1) {
      applyAudioState();
    } else {
      ea.addEventListener("loadedmetadata", applyAudioState, { once: true });
    }

    if (!silent) toast("Audio: " + tr.label);
  }

  // sync events between video and external audio
  vid.addEventListener("play", function(){
    if (usingExtAudio && extAudio && extAudio.src) {
      try { extAudio.currentTime = vid.currentTime; } catch(e){}
      extAudio.playbackRate = vid.playbackRate;
      extAudio.play().catch(function(){});
    }
  });
  vid.addEventListener("pause", function(){
    if (usingExtAudio && extAudio) extAudio.pause();
  });
  vid.addEventListener("seeking", function(){
    if (usingExtAudio && extAudio) {
      try { extAudio.currentTime = vid.currentTime; } catch(e){}
    }
  });
  vid.addEventListener("seeked", function(){
    if (usingExtAudio && extAudio) {
      try { extAudio.currentTime = vid.currentTime; } catch(e){}
    }
  });
  vid.addEventListener("ratechange", function(){
    if (usingExtAudio && extAudio) extAudio.playbackRate = vid.playbackRate;
  });
  vid.addEventListener("timeupdate", function(){
    if (usingExtAudio && extAudio && !extAudio.paused) {
      if (Math.abs(extAudio.currentTime - vid.currentTime) > 0.45) {
        try { extAudio.currentTime = vid.currentTime; } catch(e){}
      }
    }
  });
  vid.addEventListener("ended", function(){
    if (usingExtAudio && extAudio) extAudio.pause();
  });

  // initialize probe after metadata so video starts fast
  vid.addEventListener("loadedmetadata", probeAudioTracks);
  vid.addEventListener("canplay", function(){ if (!audioProbed) probeAudioTracks(); });

  // Audio button / menus
  var btnAudio = $("#btnAudio");
  if (btnAudio) {
    btnAudio.addEventListener("click", function(e){
      e.stopPropagation();
      var m = $("#audioMenu");
      if (!m) return;
      var open = m.classList.toggle("on");
      btnAudio.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        closeCcMenu();
        paintAudioMenu();
      }
      scheduleHide();
    });
  }
  function closeAudioMenu(){
    var m = $("#audioMenu"), b = $("#btnAudio");
    if (m) m.classList.remove("on");
    if (b) b.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("click", function(){ closeAudioMenu(); });

  /* =====================================================================
     SUBTITLES / CC (External WebVTT)
     ===================================================================== */
  var ccMode = 0, ccTrackEl = null, ccLoading = false, ccTried = false;

  function subCandidates(){
    var out = [];
    if (meta) {
      ["subtitle_url","subtitle","subtitles","captions","vtt_url","subtitle_en"]
        .forEach(function(k){
          if (meta[k] && typeof meta[k] === "string") out.push(meta[k]);
        });
    }
    var base = getBaseUrl(link);
    out.push(
      base + "_en.vtt",
      base + "_eng.vtt",
      base + ".en.vtt",
      base + ".vtt",
      base + "_sub_en.vtt",
      base + ".srt"
    );
    return out;
  }

  function attachTrack(text){
    if (ccTrackEl) {
      try { ccTrackEl.remove(); } catch(e){}
      ccTrackEl = null;
    }
    var blob = new Blob([String(text)], { type: "text/vtt" });
    var url = URL.createObjectURL(blob);
    var tr = document.createElement("track");
    tr.kind = "subtitles";
    tr.label = "English";
    tr.srclang = "en";
    tr.src = url;
    tr.default = true;
    vid.appendChild(tr);
    ccTrackEl = tr;

    tr.addEventListener("load", function(){ applyCcMode(); });
    setTimeout(applyCcMode, 60);
  }

  function applyCcMode(){
    try {
      for (var i = 0; i < vid.textTracks.length; i++) {
        var tt = vid.textTracks[i];
        tt.mode = (ccMode === 1 && (tt.language === "en" || tt.kind === "subtitles")) ? "showing" : "hidden";
      }
    } catch(e){}
  }

  function loadSubs(cb){
    if (ccLoading) return;
    ccLoading = true;
    var list = subCandidates(), i = 0;

    function next(){
      if (i >= list.length) {
        ccLoading = false;
        ccTried = true;
        cb(false);
        return;
      }
      var url = list[i++];
      fetch(url, { mode: "cors", credentials: "omit" })
        .then(function(r){ if (!r.ok) throw 0; return r.text(); })
        .then(function(txt){
          if (!txt || txt.length < 12) throw 0;
          attachTrack(txt);
          ccLoading = false;
          ccTried = true;
          cb(true);
        })
        .catch(function(){ next(); });
    }
    next();
  }

  function paintCc(){
    var btn = $("#btnCc"), note = $("#ccNote");
    if (btn) btn.classList.toggle("on", ccMode === 1);
    $$("#ccMenu .ccopt").forEach(function(o){
      o.classList.toggle("sel",
        (o.dataset.cc === "en" && ccMode === 1) ||
        (o.dataset.cc === "0"  && ccMode === 0));
    });
    if (note) {
      note.textContent = ccTrackEl ? "English subtitles ready"
        : (ccTried ? "No English subtitles for this episode" : "English subtitles");
    }
  }

  function setCc(on){
    if (on) {
      if (ccTrackEl) {
        ccMode = 1;
        applyCcMode();
        paintCc();
      } else {
        var note = $("#ccNote");
        if (note) note.textContent = "Loading English subtitles…";
        loadSubs(function(ok){
          if (ok) {
            ccMode = 1;
            applyCcMode();
            paintCc();
            toast("English subtitles on");
          } else {
            ccMode = 0;
            paintCc();
            toast("English subtitles not available");
          }
        });
      }
    } else {
      ccMode = 0;
      applyCcMode();
      paintCc();
    }
  }

  function closeCcMenu(){
    var m = $("#ccMenu"), b = $("#btnCc");
    if (m) m.classList.remove("on");
    if (b) b.setAttribute("aria-expanded", "false");
  }

  var btnCc = $("#btnCc");
  if (btnCc) {
    btnCc.addEventListener("click", function(e){
      e.stopPropagation();
      var m = $("#ccMenu"); if (!m) return;
      var open = m.classList.toggle("on");
      btnCc.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        closeAudioMenu();
        if (ccMode === 1) setCc(1);
        else if (!ccTrackEl && !ccTried) loadSubs(function(){ paintCc(); });
      }
      scheduleHide();
    });
  }
  $$("#ccMenu .ccopt").forEach(function(o){
    o.addEventListener("click", function(e){
      e.stopPropagation();
      setCc(o.dataset.cc === "en");
      closeCcMenu();
    });
  });
  document.addEventListener("click", function(){ closeCcMenu(); });
  paintCc();

  /* ---------- seek ---------- */
  function pctFromEvent(e){
    var r = seek.getBoundingClientRect();
    var x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    return Math.max(0, Math.min(1, x / r.width));
  }
  function paint(){
    var d = vid.duration;
    if (!isFinite(d) || d <= 0) return;
    var p = (vid.currentTime / d) * 100;
    fill.style.width = p + "%";
    knob.style.left = p + "%";
    $("#tCur").textContent = fmtTime(vid.currentTime);
    $("#tDur").textContent = fmtTime(d);
    try {
      if (vid.buffered.length) {
        buf.style.width = (vid.buffered.end(vid.buffered.length - 1) / d * 100) + "%";
      }
    } catch(e){}
  }
  function startDrag(e){
    dragging = true; seek.classList.add("drag");
    var p = pctFromEvent(e);
    if (isFinite(vid.duration)) vid.currentTime = p * vid.duration;
    paint();
  }
  function moveDrag(e){
    var p = pctFromEvent(e);
    tip.style.left = (p * 100) + "%";
    if (isFinite(vid.duration)) tip.textContent = fmtTime(p * vid.duration);
    if (dragging && isFinite(vid.duration)) {
      vid.currentTime = p * vid.duration;
      paint();
    }
  }
  function endDrag(){ dragging = false; seek.classList.remove("drag"); }
  seek.addEventListener("mousedown", startDrag);
  seek.addEventListener("mousemove", moveDrag);
  window.addEventListener("mouseup", endDrag);
  seek.addEventListener("touchstart", function(e){ startDrag(e); }, { passive: true });
  seek.addEventListener("touchmove", function(e){ moveDrag(e); e.preventDefault(); }, { passive: false });
  seek.addEventListener("touchend", endDrag);

  /* ---------- media events ---------- */
  vid.addEventListener("loadedmetadata", function(){ setLoad(72, "Buffering…"); paint(); });
  vid.addEventListener("progress", function(){ setLoad(Math.min(90, lastPct + 2), "Buffering…"); paint(); });
  vid.addEventListener("canplay", function(){ hideLoader(); setLoad(96, "Ready"); });
  vid.addEventListener("timeupdate", paint);
  vid.addEventListener("durationchange", paint);

  vid.addEventListener("play", function(){
    $("#icoPlay").innerHTML = '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/>';
    $("#bigPlay").classList.add("off");
    host.classList.add("show");
    scheduleHide();
  });
  vid.addEventListener("pause", function(){
    $("#icoPlay").innerHTML = '<path d="M8 5.2v13.6L19 12z"/>';
    host.classList.add("show");
    clearTimeout(hideTimer);
    if (!vid.ended && vid.readyState > 2) $("#bigPlay").classList.remove("off");
  });
  vid.addEventListener("waiting", function(){
    if (vid.currentTime > 0 && !vid.paused) {
      setLoad(60, "Buffering…");
      $("#loader").classList.remove("out");
    }
  });
  vid.addEventListener("playing", function(){ hideLoader(); });
  vid.addEventListener("timeupdate", function(){
    if (vid.currentTime > 0.2 && vid.readyState >= 3) {
      var l = $("#loader");
      if (l && !l.classList.contains("out")) hideLoader();
    }
  });
  vid.addEventListener("ended", function(){ $("#bigPlay").classList.remove("off"); });

  vid.addEventListener("loadedmetadata", function(){
    if (vid.videoWidth === 0) {
      setTimeout(function(){
        if (vid.videoWidth === 0 && !vid.error) {
          showError("Format not supported",
            "This file is likely HEVC / MKV, which browsers cannot decode. Pick another episode.",
            vid.currentSrc || link);
        }
      }, 2200);
    }
  });

  vid.addEventListener("error", function(){
    var code = vid.error && vid.error.code;
    var map = {
      1: ["Playback cancelled", "Tap play to try again."],
      2: ["Network error", "The video could not be downloaded. Check your connection."],
      3: ["Decode error", "This video uses a codec your browser cannot play."],
      4: ["Source not supported", "This link is not a playable video file, or format is unsupported."]
    };
    var m = map[code] || ["Playback failed", "Something went wrong while loading this video."];
    showError(m[0], m[1], vid.currentSrc || link);
  });

  /* ---------- buttons ---------- */
  $("#btnPlay").addEventListener("click", function(){
    if (vid.paused) {
      vid.play().catch(function(){ showTapToPlay(); });
      if (usingExtAudio && extAudio && extAudio.src) extAudio.play().catch(function(){});
    } else {
      vid.pause();
      if (usingExtAudio && extAudio) extAudio.pause();
    }
  });
  $("#bigPlayBtn").addEventListener("click", function(){
    $("#bigPlay").classList.add("off");
    vid.play().catch(function(){ showTapToPlay(); });
    if (usingExtAudio && extAudio && extAudio.src) {
      try { extAudio.currentTime = vid.currentTime; } catch(e){}
      extAudio.play().catch(function(){});
    }
  });
  $("#btnNext").addEventListener("click", function(){ onNext(); });

  $("#btnMute").addEventListener("click", function(){
    userMuted = !userMuted;
    applyVol();
  });
  var vr = $("#volRange");
  vr.addEventListener("input", function(){
    userVol = Number(vr.value);
    userMuted = userVol === 0;
    applyVol();
  });
  function applyVol(){
    if (usingExtAudio && extAudio) {
      extAudio.volume = userVol;
      extAudio.muted = userMuted;
    } else {
      vid.volume = userVol;
      vid.muted = userMuted;
    }
    paintVol();
  }
  function paintVol(){
    var v = userMuted ? 0 : userVol;
    vr.value = v;
    vr.style.setProperty("--v", (v * 100) + "%");
    var ico = $("#icoVol");
    if (v === 0) {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="m16 9.5 4 5M20 9.5l-4 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>';
    } else if (v < 0.5) {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 10.6a2.4 2.4 0 0 1 0 2.8l-1.2-1.2a1 1 0 0 0 0-.4z"/>';
    } else {
      ico.innerHTML = '<path d="M4 9.5h3.2L12 5.4v13.2L7.2 14.5H4z"/><path d="M15.6 8.4a5 5 0 0 1 0 7.2l-1.3-1.3a3.2 3.2 0 0 0 0-4.6z"/>';
    }
  }
  paintVol();

  $("#btnSpeed").addEventListener("click", function(){
    speedIdx = (speedIdx + 1) % speedList.length;
    var s = speedList[speedIdx];
    vid.playbackRate = s;
    var b = $("#btnSpeed");
    b.textContent = s + "x";
    b.classList.toggle("alt", s !== 1);
    toast("Speed " + s + "x");
  });

  $("#btnPip").addEventListener("click", function(){
    if (!document.pictureInPictureEnabled || !vid.requestPictureInPicture) return toast("PiP not supported");
    if (document.pictureInPictureElement) document.exitPictureInPicture();
    else vid.requestPictureInPicture().catch(function(){ toast("PiP unavailable"); });
  });

  $("#btnFs").addEventListener("click", function(){
    if (document.fullscreenElement) document.exitFullscreen();
    else if (host.requestFullscreen) host.requestFullscreen();
    else if (vid.webkitEnterFullscreen) vid.webkitEnterFullscreen();
  });
  document.addEventListener("fullscreenchange", function(){
    var on = !!document.fullscreenElement;
    $("#icoFs").innerHTML = on
      ? '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>'
      : '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>';
  });

  /* ---------- autoplay ---------- */
  function attempt(){
    userMuted = false;
    userVol = 1;
    if (!usingExtAudio) {
      vid.muted = false;
      vid.volume = 1;
    } else {
      vid.muted = true;
      if (extAudio) {
        extAudio.muted = false;
        extAudio.volume = 1;
      }
    }
    var p = vid.play();
    if (usingExtAudio && extAudio && extAudio.src) {
      try { extAudio.currentTime = vid.currentTime; } catch(e){}
      extAudio.play().catch(function(){});
    }
    if (p && p.catch) {
      p.catch(function(err){
        if (err && (err.name === "NotAllowedError" || err.name === "SecurityError"))
          showTapToPlay();
      });
    }
  }
  setLoad(30, "Starting playback…");
  attempt();

  /* ---------- controls show/hide ---------- */
  function scheduleHide(){
    clearTimeout(hideTimer);
    if (vid.paused) return;
    hideTimer = setTimeout(function(){
      host.classList.remove("show");
      host.classList.add("nocursor");
    }, 2800);
  }
  host.addEventListener("mousemove", function(){
    host.classList.add("show");
    host.classList.remove("nocursor");
    scheduleHide();
  });
  host.addEventListener("touchstart", function(){
    host.classList.add("show");
    host.classList.remove("nocursor");
    scheduleHide();
  }, { passive: true });
  host.addEventListener("mouseleave", function(){ scheduleHide(); });

  /* ---------- keyboard ---------- */
  document.addEventListener("keydown", function(e){
    if (/input|textarea/i.test(e.target.tagName)) return;
    var k = e.key;
    if (k === " " || k === "k"){ e.preventDefault(); if (vid.paused) vid.play(); else vid.pause(); }
    else if (k === "ArrowRight"){ vid.currentTime = Math.min(vid.duration || 0, vid.currentTime + 10); }
    else if (k === "ArrowLeft"){  vid.currentTime = Math.max(0, vid.currentTime - 10); }
    else if (k === "ArrowUp"){    e.preventDefault(); userVol = Math.min(1, userVol + 0.1); userMuted = false; applyVol(); }
    else if (k === "ArrowDown"){  e.preventDefault(); userVol = Math.max(0, userVol - 0.1); userMuted = userVol === 0; applyVol(); }
    else if (k === "m"){ userMuted = !userMuted; applyVol(); }
    else if (k === "f"){ $("#btnFs").click(); }
    else if (k === "c" || k === "C"){ setCc(ccMode === 1 ? 0 : 1); }
    else if (k === "a" || k === "A") {
      if (audioTracksList.length > 1) {
        var next = (currentAudioIdx + 1) % audioTracksList.length;
        selectAudioIndex(next, false);
      }
    }
  });

  /* ---------- progress callback ---------- */
  vid.addEventListener("timeupdate", function(){
    var now = Date.now();
    if (now - lastSave < 5000) return;
    lastSave = now;
    var d = vid.duration;
    if (!isFinite(d) || d <= 0) return;
    if (onProgress) onProgress((vid.currentTime / d) * 100, meta);
  });
}

function showTapToPlay(){
  autoplayBlocked = true;
  $("#bigPlayHint").textContent = "Tap to play";
  $("#bigPlay").classList.remove("off");
}
function showError(title, msg, link){
  hideLoader();
  var host = $("#player");
  if (!host) return;
  var old = host.querySelector(".perr");
  if (old) old.remove();
  var d = document.createElement("div");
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
  var bp = $("#bigPlay"); if (bp) bp.classList.add("off");
}

window.AnimePlayer = {
  mount: function(videoData, options){ opts = options || {}; buildPlayer(videoData, opts); },
  toast: toast,
  fmtTime: fmtTime,
  esc: esc,
  showError: showError
};

})();

/* =====================================================================
   PAGE LOGIC
   ===================================================================== */
function attachNextEpisodeAutoPlay(playerEl) {
  const videoEl = playerEl?.querySelector("video");
  if (!videoEl) return;
  videoEl.addEventListener("ended", () => {
    if (!Array.isArray(EPISODES) || !EPISODES.length) return;
    const currentIndex = EPISODES.findIndex((ep) => ep.id == videoId);
    if (currentIndex !== -1 && currentIndex < EPISODES.length - 1) {
      const nextEp = EPISODES[currentIndex + 1];
      if (nextEp?.id) openEpisode(nextEp.id);
    }
  });
}

async function enterPiPIfPlaying(videoEl) {
  if (!videoEl) return;
  if (!("pictureInPictureEnabled" in document)) return;
  if (typeof videoEl.requestPictureInPicture !== "function") return;
  if (videoEl.paused || videoEl.readyState === 0) return;
  if (document.pictureInPictureElement === videoEl) return;
  try { await videoEl.requestPictureInPicture(); } catch (err) {}
}

function setupAutoPiP(playerEl) {
  const videoEl = playerEl?.querySelector("video");
  activePiPVideo = videoEl || null;
  if (!activePiPVideo) return;

  if ("mediaSession" in navigator && CURRENT_VIDEO) {
    const epNum = CURRENT_VIDEO.episode_number || 1;
    const seriesName = CURRENT_VIDEO.series_title || CURRENT_VIDEO.title || "AnimeHub";
    const thumb = normalizeMediaUrl(CURRENT_VIDEO.thumbnail);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${seriesName} — Ep ${epNum}`,
      artist: "AnimeHub",
      artwork: thumb ? [{ src: thumb, sizes: "512x512", type: "image/jpeg" }] : []
    });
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
  AnimePlayer.mount(videoData, {
    onNext: () => {
      const idx = EPISODES.findIndex((e) => e.id == videoId);
      if (idx !== -1 && idx < EPISODES.length - 1) openEpisode(EPISODES[idx + 1].id);
      else AnimePlayer.toast("No next episode");
    }
  });
  setupAutoPiP(playerEl);
  attachNextEpisodeAutoPlay(playerEl);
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

    await incrementViews();

    const currentViews = Number(CURRENT_VIDEO.views || 0) + 1;
    const vmeta = document.getElementById("vmeta");
    if (vmeta) {
      vmeta.innerHTML = `
        <svg class="w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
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
  try {
    const response = await supabaseFetch("rpc/increment_video_views", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: videoId })
    });
    const updatedViews = await response.json();
    CURRENT_VIDEO.views = Number(updatedViews);
  } catch (error) {
    console.error("Views update failed:", error);
  }
}

function renderEpisodeGrid() {
  const grid = document.getElementById("episodeGrid");
  if (!grid) return;
  grid.innerHTML = "";

  if (SHOW_EPISODE_NAMES) {
    grid.className = "p-4 grid grid-cols-1 sm:grid-cols-2 gap-2";
  } else {
    grid.className = "p-4 grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 gap-2.5";
  }

  EPISODES.forEach((episode, index) => {
    const isActive = episode.id == videoId;
    const epNumber = episode.episode_number || index + 1;

    const btn = document.createElement("button");
    btn.type = "button";

    if (SHOW_EPISODE_NAMES) {
      btn.className = isActive
        ? "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-accent text-black font-bold text-xs text-left shadow-[0_0_15px_rgba(245,176,65,0.35)] transition cursor-pointer"
        : "flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-medium text-xs text-left transition cursor-pointer";
      btn.innerHTML = `
        <span class="shrink-0 font-extrabold">${epNumber}.</span>
        <span class="truncate">${episode.title || "Episode " + epNumber}</span>
      `;
    } else {
      btn.className = isActive
        ? "h-11 rounded-xl bg-accent text-black font-extrabold text-sm flex items-center justify-center shadow-[0_0_16px_rgba(245,176,65,0.4)] transition cursor-pointer"
        : "h-11 rounded-xl bg-surface hover:bg-surfaceHover border border-white/5 text-gray-200 font-semibold text-sm flex items-center justify-center transition cursor-pointer";
      btn.textContent = epNumber;
    }

    btn.addEventListener("click", () => { if (!isActive) openEpisode(episode.id); });
    grid.appendChild(btn);
  });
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
      select.innerHTML = "";
      EPISODES.forEach((episode, idx) => {
        const option = document.createElement("option");
        const epNum = episode.episode_number || idx + 1;
        option.value = episode.id;
        option.textContent = `Episode ${epNum}`;
        if (episode.id == videoId) option.selected = true;
        select.appendChild(option);
      });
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

    const groups = {};
    data.forEach((video) => {
      const name = (video.series_title || video.title || "Untitled").trim();
      if (currentSeriesKey && name.toLowerCase() === currentSeriesKey) return;
      if (!groups[name]) groups[name] = { name, episodes: [], totalViews: 0 };
      groups[name].episodes.push(video);
      groups[name].totalViews += Number(video.views || 0);
    });

    const top10Series = Object.values(groups)
      .sort((a, b) => b.totalViews - a.totalViews)
      .slice(0, 10);

    box.innerHTML = "";
    if (!top10Series.length) {
      box.innerHTML = `<p class="text-xs text-gray-400 py-6">No other series found.</p>`;
      return;
    }

    top10Series.forEach((series, idx) => {
      series.episodes.sort((a, b) => Number(a.episode_number || 999999) - Number(b.episode_number || 999999));
      const firstEpisode = series.episodes.find((ep) => Number(ep.episode_number) === 1) || series.episodes[0];
      const thumb = normalizeMediaUrl(firstEpisode.thumbnail);
      const rank = idx + 1;

      const card = document.createElement("div");
      card.className = "w-[155px] sm:w-[180px] shrink-0 snap-start cursor-pointer group";
      card.innerHTML = `
        <div class="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-surface border border-white/10">
          <img src="${thumb || "default.jpg"}" alt="${series.name.replace(/"/g, "&quot;")}" loading="lazy"
            class="w-full h-full object-cover group-hover:scale-105 transition duration-300">
          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs border border-accent/40 text-accent text-[11px] font-bold">#${rank}</span>
          <span class="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[10px] font-bold uppercase">TV</span>
          <span class="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">EP ${series.episodes.length}</span>
        </div>
        <h3 class="mt-2 text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-accent transition">${series.name}</h3>
        <p class="mt-1 text-[11px] text-gray-400">${series.episodes.length} ep | ${series.totalViews.toLocaleString()} views</p>
        <div class="mt-1.5 flex items-center gap-1.5">
          <span class="px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400">Popular</span>
          <span class="px-2 py-0.5 rounded-md bg-card border border-white/10 text-[10px] text-gray-400">Series</span>
        </div>
      `;
      card.addEventListener("click", () => openEpisode(firstEpisode.id));
      box.appendChild(card);
    });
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
  } catch (err) {}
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
    list.innerHTML = "";

    const countEl = document.getElementById("commentCount");
    if (countEl) countEl.innerText = data.length;

    if (!data.length) {
      list.innerHTML = `<p class="text-xs text-gray-500 text-center py-4">No comments yet. Be the first to comment!</p>`;
      list.scrollTop = 0;
      return;
    }

    data.forEach((comment) => {
      const item = document.createElement("div");
      item.className = "bg-card/90 border border-white/[0.08] rounded-xl p-3.5 shadow-sm";
      const user = document.createElement("div");
      user.className = "text-xs font-bold text-accent mb-1";
      user.textContent = comment.user_name || "Guest";
      const content = document.createElement("div");
      content.className = "text-xs sm:text-sm text-gray-200 break-words leading-relaxed";
      content.textContent = comment.content;
      item.appendChild(user);
      item.appendChild(content);
      list.appendChild(item);
    });
    list.scrollTop = 0;
  } catch (error) {
    console.error("Comments loading error:", error);
  }
}

async function initPage() {
  setupBackToHome();
  await loadVideo();
  await loadComments();
  await loadRecommended();
}

initPage();
