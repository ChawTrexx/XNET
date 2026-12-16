const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";

const IMA_AD_TAG_URL =
  "https://s.magsrv.com/v1/vast.php?idz=6138502";

const HEADERS = {
  apikey: API_KEY,
  Authorization: "Bearer " + API_KEY
};

const HOME_PAGE_URL = "index.html";

const rawId = new URLSearchParams(location.search).get("id");
const videoId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;

let CURRENT_VIDEO = null;
let EPISODES = [];
let SHOW_EPISODE_NAMES = false;

let activePiPVideo = null;
let pipListenersAttached = false;
let backGuardAttached = false;

// Google IMA SDK state
let imaAdDisplayContainer = null;
let imaAdsLoader = null;
let imaAdsManager = null;
let imaOnCompleteCallback = null;
let imaFinished = false;

function goHome() {
  location.replace(HOME_PAGE_URL);
}

function setupBackToHome() {
  if (backGuardAttached) return;
  backGuardAttached = true;

  const pageBackBtn =
    document.getElementById("backBtn") || document.querySelector("[data-back-home]");
  if (pageBackBtn) {
    pageBackBtn.addEventListener("click", (e) => {
      e.preventDefault();
      goHome();
    });
  }

  try {
    history.pushState({ watchHomeGuard: true }, "", location.href);
    window.addEventListener("popstate", () => {
      goHome();
    });
  } catch (e) {}
}

function normalizeMediaUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "";
    }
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
  } catch (e) {}
}

async function supabaseFetch(url, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${url}`, {
    ...options,
    headers: {
      ...HEADERS,
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response;
}

function getPlayerStageElement(playerEl) {
  return (
    document.getElementById("playerStage") ||
    playerEl?.parentElement ||
    playerEl
  );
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

  if (containerEl) {
    containerEl.classList.add("hidden");
  }

  if (imaAdsManager) {
    try {
      imaAdsManager.destroy();
    } catch (_) {}
    imaAdsManager = null;
  }

  const cb = imaOnCompleteCallback;
  imaOnCompleteCallback = null;
  if (typeof cb === "function") {
    cb();
  }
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

      imaAdsManager.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, () => {
        finishImaAd(containerEl);
      });

      imaAdsManager.addEventListener(google.ima.AdEvent.Type.ALL_ADS_COMPLETED, () => {
        finishImaAd(containerEl);
      });

      imaAdsManager.addEventListener(google.ima.AdEvent.Type.USER_CLOSE, () => {
        finishImaAd(containerEl);
      });

      try {
        const stage = getPlayerStageElement();
        const width = stage?.clientWidth || containerEl.clientWidth || 640;
        const height = stage?.clientHeight || containerEl.clientHeight || 360;
        imaAdsManager.init(width, height, google.ima.ViewMode.NORMAL);
        imaAdsManager.start();
      } catch (_) {
        finishImaAd(containerEl);
      }
    },
    false
  );

  imaAdsLoader.addEventListener(
    google.ima.AdErrorEvent.Type.AD_ERROR,
    () => {
      finishImaAd(containerEl);
    },
    false
  );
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

  try {
    imaAdDisplayContainer.initialize();
  } catch (_) {}

  if (imaAdsManager) {
    try {
      imaAdsManager.destroy();
    } catch (_) {}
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

  try {
    imaAdsLoader.requestAds(adsRequest);
  } catch (_) {
    finishImaAd(containerEl);
  }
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









    
  let activeVjsPlayer = null;
const ANIMEHUB_LOGO_URL = "/Logo.png";

function ensurePlayerCover() {
  const stage = document.getElementById("playerStage") || document.getElementById("player");
  if (!stage) return null;

  if (!document.getElementById("animehubCoverStyle")) {
    const styleEl = document.createElement("style");
    styleEl.id = "animehubCoverStyle";
    styleEl.textContent = `
      @keyframes animehubLineSlide {
        0% {
          transform: translateX(-110%);
        }
        100% {
          transform: translateX(260%);
        }
      }
    `;
    document.head.appendChild(styleEl);
  }

  let mask = document.getElementById("playerCoverMask");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "playerCoverMask";
    mask.style.cssText =
      "position:absolute;inset:0;background:#090a0d;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:12px;z-index:40;transition:opacity 0.25s ease;pointer-events:none;";
    mask.innerHTML = `
      <img
        src="${ANIMEHUB_LOGO_URL}"
        alt="AnimeHub"
        style="width:300px;max-width:82%;max-height:68%;height:auto;object-fit:contain;display:block;"
        onerror="this.style.display='none'"
      />
      <div style="width:150px;max-width:46%;height:3px;background:rgba(255,255,255,0.12);border-radius:999px;overflow:hidden;position:relative;">
        <div style="width:45%;height:100%;background:linear-gradient(90deg,#f59e0b,#fbbf24);border-radius:999px;animation:animehubLineSlide 1.15s cubic-bezier(0.4,0,0.2,1) infinite;"></div>
      </div>
    `;
    stage.appendChild(mask);
  }

  mask.style.opacity = "1";
  mask.style.display = "flex";
  return mask;
}

function hidePlayerCover() {
  const mask = document.getElementById("playerCoverMask");
  if (!mask) return;

  mask.style.opacity = "0";
  setTimeout(() => {
    const currentMask = document.getElementById("playerCoverMask");
    if (currentMask && currentMask.style.opacity === "0") {
      currentMask.style.display = "none";
    }
  }, 250);
}

function renderVideo(video) {
  const link = (video.video_link || "").trim();
  ensurePlayerCover();

  if (link.startsWith("<iframe") && link.includes("sandbox")) {
    requestAnimationFrame(() => {
      const iframeEl = document.querySelector("#player iframe, #playerStage iframe");
      if (iframeEl) iframeEl.addEventListener("load", () => setTimeout(hidePlayerCover, 800), { once: true });
      setTimeout(hidePlayerCover, 5000);
    });
    return link.includes("allow=")
      ? link
      : link.replace("<iframe", '<iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture"');
  }

  const safeLink = normalizeMediaUrl(link);
  if (!safeLink) {
    hidePlayerCover();
    return `<p class="text-red-400 text-sm p-4">Invalid Video Link</p>`;
  }

  const escaped = safeLink.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const isHls = /\.m3u8(\?|$)/i.test(safeLink);
  const mimeType = isHls ? "application/x-mpegURL" : "video/mp4";
  const id = "vjs-" + Math.random().toString(36).slice(2, 9);

  return `
    <video id="${id}" class="video-js vjs-default-skin"
      playsinline webkit-playsinline preload="metadata" controls
      disablepictureinpicture="false" x-webkit-airplay="allow">
      <source src="${escaped}" type="${mimeType}" />
    </video>`;
}

function updatePlayerAspect(videoEl) {
  const stage = document.getElementById("playerStage");
  if (!stage || !videoEl?.videoWidth || !videoEl?.videoHeight) return;
  stage.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
  stage.dataset.videoRatio = `${videoEl.videoWidth}:${videoEl.videoHeight}`;
}

async function togglePictureInPicture(videoEl) {
  if (!videoEl) return;
  try {
    if (document.pictureInPictureElement === videoEl && document.exitPictureInPicture) {
      await document.exitPictureInPicture();
    } else if (videoEl.webkitPresentationMode === "picture-in-picture" &&
               typeof videoEl.webkitSetPresentationMode === "function") {
      videoEl.webkitSetPresentationMode("inline");
    } else if (document.pictureInPictureEnabled &&
               typeof videoEl.requestPictureInPicture === "function") {
      await videoEl.requestPictureInPicture();
    } else if (typeof videoEl.webkitSetPresentationMode === "function") {
      videoEl.webkitSetPresentationMode("picture-in-picture");
    }
  } catch (error) {
    console.debug("Picture in Picture unavailable:", error);
  }
}

function addPictureInPictureButton(player, videoEl) {
  const root = player.el();
  if (!root || root.querySelector(".animehub-pip-button")) return;

  if (!document.getElementById("animehubPipButtonStyle")) {
    const style = document.createElement("style");
    style.id = "animehubPipButtonStyle";
    style.textContent = `
      .animehub-pip-button svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8}
      .animehub-pip-button .pip-window{fill:currentColor}
      .animehub-pip-button:active{transform:scale(.94)}
    `;
    document.head.appendChild(style);
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "animehub-pip-button";
  button.title = "Picture in Picture";
  button.setAttribute("aria-label", "Picture in Picture");
  button.style.cssText = `
    position:absolute;right:12px;top:12px;z-index:30;width:42px;height:42px;
    display:flex;align-items:center;justify-content:center;padding:10px;
    border:1px solid rgba(255,255,255,.24);border-radius:12px;
    color:#fff;background:rgba(0,0,0,.68);backdrop-filter:blur(8px);
    cursor:pointer;touch-action:manipulation;
  `;
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2"></rect>
    <rect class="pip-window" x="11" y="11" width="8" height="6" rx="1"></rect>
  </svg>`;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    togglePictureInPicture(videoEl);
  });
  root.appendChild(button);
}

function triggerAutoPlay(container) {
  const videoEl = container?.querySelector("video");
  if (!videoEl) return;
  const promise = videoEl.play();
  if (promise?.catch) promise.catch(() => {});
}

function initVideoJsPlayer(container) {
  const videoEl = container?.querySelector("video.video-js");
  if (!videoEl || typeof window.videojs !== "function") return null;

  try {
    const existing = window.videojs.getPlayer?.(videoEl);
    if (existing) existing.dispose();

    const player = window.videojs(videoEl, {
      autoplay: true,
      controls: true,
      playsinline: true,
      preload: "metadata",
      fluid: false,
      responsive: true,
      controlBar: { pictureInPictureToggle: true, volumePanel: { inline: false } }
    });

    player.ready(() => {
      const media = player.el().querySelector("video");
      if (!media) return;
      media.setAttribute("playsinline", "");
      media.setAttribute("webkit-playsinline", "");
      media.setAttribute("autopictureinpicture", "");

      const updateRatio = () => updatePlayerAspect(media);
      media.addEventListener("loadedmetadata", updateRatio);
      media.addEventListener("resize", updateRatio);
      updateRatio();
      addPictureInPictureButton(player, media);
      triggerAutoPlay(container);

      // Double-tap left/right to seek 10 seconds; hold to temporarily play at 2x.
      let lastTap = 0, tapTimer = null, pressTimer = null, boosting = false, oldRate = 1;
      const stopBoost = () => {
        if (pressTimer) clearTimeout(pressTimer);
        pressTimer = null;
        if (boosting) { media.playbackRate = oldRate || 1; boosting = false; }
      };
      const onStart = (e) => {
        if (e.touches.length !== 1) return;
        oldRate = media.playbackRate || 1;
        pressTimer = setTimeout(() => {
          boosting = true;
          if (tapTimer) clearTimeout(tapTimer);
          tapTimer = null;
          media.playbackRate = 2;
          if (media.paused) media.play().catch(() => {});
        }, 450);
      };
      const onMove = () => {
        if (pressTimer && !boosting) { clearTimeout(pressTimer); pressTimer = null; }
      };
      const onEnd = (e) => {
        if (boosting) { e.preventDefault(); stopBoost(); return; }
        if (pressTimer) clearTimeout(pressTimer);
        pressTimer = null;
        const touch = e.changedTouches?.[0];
        if (!touch) return;
        const now = Date.now();
        if (now - lastTap < 280) {
          e.preventDefault();
          if (tapTimer) clearTimeout(tapTimer);
          const rect = player.el().getBoundingClientRect();
          const x = touch.clientX - rect.left;
          if (x < rect.width * .38) media.currentTime = Math.max(0, media.currentTime - 10);
          else if (x > rect.width * .62) media.currentTime = Math.min(media.duration || Infinity, media.currentTime + 10);
          lastTap = 0;
        } else {
          lastTap = now;
          if (tapTimer) clearTimeout(tapTimer);
          tapTimer = setTimeout(() => {
            if (media.paused) media.play().catch(() => {}); else media.pause();
            tapTimer = null;
          }, 280);
        }
      };
      const root = player.el();
      root.addEventListener("touchstart", onStart, {passive:true});
      root.addEventListener("touchmove", onMove, {passive:true});
      root.addEventListener("touchend", onEnd, {passive:false});
      root.addEventListener("touchcancel", stopBoost, {passive:true});
      player.one("dispose", () => {
        stopBoost();
        if (tapTimer) clearTimeout(tapTimer);
        root.removeEventListener("touchstart", onStart);
        root.removeEventListener("touchmove", onMove);
        root.removeEventListener("touchend", onEnd);
        root.removeEventListener("touchcancel", stopBoost);
      });
    });
    return player;
  } catch (error) {
    console.error("Video.js init error:", error);
    return null;
  }
}

function attachVideoErrorHandler(container) {
  const videoEl = container?.querySelector("video");
  if (!videoEl) return;

  videoEl.addEventListener("error", () => {
    const code = videoEl.error?.code;
    console.error("Video playback error:", {
      code,
      src: videoEl.currentSrc || videoEl.src
    });
    container.innerHTML = `
      <div class="p-4 text-center text-xs sm:text-sm text-red-400">
        Video stream load nahi ho pa raha hai (Error code: ${code || "unknown"}). Link public/direct media file ka hona chahiye aur browser-supported codec mein hona chahiye.
      </div>
    `;
  });
}

function attachNextEpisodeAutoPlay(container) {
  const videoEl = container?.querySelector("video");
  if (!videoEl) return;

  videoEl.addEventListener("ended", () => {
    if (!Array.isArray(EPISODES) || !EPISODES.length) return;
    const currentIndex = EPISODES.findIndex((ep) => ep.id == videoId);
    if (currentIndex !== -1 && currentIndex < EPISODES.length - 1) {
      const nextEp = EPISODES[currentIndex + 1];
      if (nextEp?.id) {
        openEpisode(nextEp.id);
      }
    }
  });
}

async function enterPiPIfPlaying(videoEl) {
  if (!videoEl || videoEl.paused || videoEl.readyState < 2) return;
  if (document.pictureInPictureElement === videoEl ||
      videoEl.webkitPresentationMode === "picture-in-picture") return;
  try {
    if (document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === "function") {
      await videoEl.requestPictureInPicture();
    } else if (typeof videoEl.webkitSetPresentationMode === "function") {
      videoEl.webkitSetPresentationMode("picture-in-picture");
    }
  } catch (error) {
    console.debug("Auto PiP skipped by browser:", error);
  }
}

function setupAutoPiP(container) {
  const videoEl = container?.querySelector("video");
  activePiPVideo = videoEl || null;
  if (!activePiPVideo) return;

  if ("mediaSession" in navigator && CURRENT_VIDEO && "MediaMetadata" in window) {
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

  if (activeVjsPlayer) {
    try { activeVjsPlayer.dispose(); } catch (_) {}
    activeVjsPlayer = null;
  }
  playerEl.innerHTML = renderVideo(videoData);
  activeVjsPlayer = initVideoJsPlayer(playerEl);
  attachVideoErrorHandler(playerEl);
  attachNextEpisodeAutoPlay(playerEl);
  setupAutoPiP(playerEl);
}

async function loadVideo() {
  const playerEl = document.getElementById("player");
  const seriesHeadingEl = document.getElementById("seriesHeading");
  const episodeSubheadingEl = document.getElementById("episodeSubheading");

  if (!videoId) {
    seriesHeadingEl.innerText = "No Video Selected";
    episodeSubheadingEl.innerText = "Choose a series or episode from the home page.";
    playerEl.innerHTML = `<span class="text-gray-400">Select a series or episode to watch.</span>`;
    return;
  }

  try {
    const res = await supabaseFetch(`videos?id=eq.${videoId}&select=*`);
    const data = await res.json();

    if (!data.length) {
      seriesHeadingEl.innerText = "Video Not Found";
      episodeSubheadingEl.innerText = "This episode may have been removed.";
      playerEl.innerHTML = `<span class="text-gray-400">Video unavailable.</span>`;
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

    const badge = document.getElementById("vbadge");
    if (badge) {
      badge.textContent = `EP${epNum}`;
      badge.classList.remove("hidden");
    }

    const commentHeader = document.getElementById("commentHeaderLabel");
    if (commentHeader) {
      commentHeader.innerText = `Episode ${epNum} Comments`;
    }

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

    // Video start hone se pehle IMA pre-roll ad chalayein
    playImaPreroll(playerEl, () => {
      startMainPlayer(playerEl, CURRENT_VIDEO);
    });
  } catch (error) {
    console.error(error);
    seriesHeadingEl.innerText = "Unable to load video";
    playerEl.innerHTML = `<span class="text-red-400">Failed to load video stream.</span>`;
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

    btn.addEventListener("click", () => {
      if (!isActive) openEpisode(episode.id);
    });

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

    if (!EPISODES.length) {
      EPISODES = [CURRENT_VIDEO];
    }

    if (select) {
      select.innerHTML = "";
      EPISODES.forEach((episode, idx) => {
        const option = document.createElement("option");
        const epNum = episode.episode_number || idx + 1;
        option.value = episode.id;
        option.textContent = `Episode ${epNum}`;
        if (episode.id == videoId) {
          option.selected = true;
        }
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
      previousButton.onclick = () => {
        if (currentIndex > 0) openEpisode(EPISODES[currentIndex - 1].id);
      };
    }

    if (nextButton) {
      nextButton.disabled = currentIndex === -1 || currentIndex >= EPISODES.length - 1;
      nextButton.onclick = () => {
        if (currentIndex < EPISODES.length - 1) openEpisode(EPISODES[currentIndex + 1].id);
      };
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
      if (currentSeriesKey && name.toLowerCase() === currentSeriesKey) {
        return;
      }

      if (!groups[name]) {
        groups[name] = {
          name,
          episodes: [],
          totalViews: 0
        };
      }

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
      series.episodes.sort(
        (a, b) => Number(a.episode_number || 999999) - Number(b.episode_number || 999999)
      );

      const firstEpisode =
        series.episodes.find((ep) => Number(ep.episode_number) === 1) || series.episodes[0];

      const thumb = normalizeMediaUrl(firstEpisode.thumbnail);
      const rank = idx + 1;

      const card = document.createElement("div");
      card.className = "w-[155px] sm:w-[180px] shrink-0 snap-start cursor-pointer group";

      card.innerHTML = `
        <div class="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-surface border border-white/10">
          <img
            src="${thumb || "default.jpg"}"
            alt="${series.name.replace(/"/g, "&quot;")}"
            loading="lazy"
            class="w-full h-full object-cover group-hover:scale-105 transition duration-300"
          >
          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs border border-accent/40 text-accent text-[11px] font-bold">
            #${rank}
          </span>
          <span class="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[10px] font-bold uppercase">
            TV
          </span>
          <span class="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">
            EP ${series.episodes.length}
          </span>
        </div>

        <h3 class="mt-2 text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-accent transition">
          ${series.name}
        </h3>
        <p class="mt-1 text-[11px] text-gray-400">
          ${series.episodes.length} ep | ${series.totalViews.toLocaleString()} views
        </p>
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
  if (!isHidden) {
    document.getElementById("commentText")?.focus();
  }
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
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        video_id: videoId,
        user_name: username,
        content: text
      })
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
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendComment();
  }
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
