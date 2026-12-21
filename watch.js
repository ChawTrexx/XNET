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
    video.muted = false;   // ✅ try to play WITH sound
    video.volume = 1;
    video.controls = false;
    video.style.cssText =
      "width:100%;height:100%;object-fit:contain;background:#000;";
    containerEl.appendChild(video);
  }
  return video;
}

/* --- Ad "Tap for sound" chip (fallback when browser blocks unmuted autoplay) --- */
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
  try {
    containerEl?.querySelector(".ad-unmute-chip")?.remove();
  } catch (_) {}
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
        // If the ad failed because the browser blocked unmuted autoplay,
        // fall back to muted so the ad still plays (chip will appear on STARTED).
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

        // 1) Force sound ON
        try {
          adVideo.muted = false;
          adVideo.volume = 1;
          const p = adVideo.play();
          if (p && p.catch) p.catch(() => {});
        } catch (_) {}

        // 2) If browser blocked unmuted playback, show the unmute chip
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

  // Make sure the ad video element is unmuted & loud before ads start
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
