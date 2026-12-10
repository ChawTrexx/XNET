const SUPABASE_URL = "https://lwrijyzrkrplpnyjoljh.supabase.co";
const API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx3cmlqeXpya3JwbHBueWpvbGpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4OTk0NTcsImV4cCI6MjExMjQ3NTQ1N30.NQWq1QrPaE99snPB-miIDw3yAnti6XR_NKEzN-jdLdI";
const IMGBB_KEY = "51003ac5ab998ab8cca3e10be95e90eb";

const headers = {
    "apikey": API_KEY,
    "Authorization": `Bearer ${API_KEY}`
};

let uploadMode = "new";
let seriesListData = [];
let allVideosCache = [];

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[c]);
}

function setMode(mode) {
    uploadMode = mode;
    const newBtn = document.getElementById("modeNewBtn");
    const existBtn = document.getElementById("modeExistingBtn");
    const thumbnailSection = document.getElementById("thumbnailSection");
    const uploadBtn = document.getElementById("upload");

    const activeClasses = ["bg-primary", "text-white", "shadow-[0_4px_16px_rgba(99,91,255,0.4)]"];
    const inactiveClasses = ["bg-transparent", "text-slate-400", "hover:text-white"];

    if (mode === "new") {
        newBtn.classList.add(...activeClasses);
        newBtn.classList.remove(...inactiveClasses);
        existBtn.classList.remove(...activeClasses);
        existBtn.classList.add(...inactiveClasses);
        uploadBtn.textContent = "UPLOAD NEW SERIES";
    } else {
        existBtn.classList.add(...activeClasses);
        existBtn.classList.remove(...inactiveClasses);
        newBtn.classList.remove(...activeClasses);
        newBtn.classList.add(...inactiveClasses);
        uploadBtn.textContent = "ADD EPISODES TO SERIES";
    }

    document.getElementById("newSeriesFields").classList.toggle("hidden", mode !== "new");
    document.getElementById("existingSeriesFields").classList.toggle("hidden", mode !== "existing");

    // Existing mode mein Thumbnail Upload & URL section ko completely hide karo
    thumbnailSection.classList.toggle("hidden", mode === "existing");

    const pill = document.getElementById("seriesPreviewPill");
    if (mode === "existing") {
        updateSeriesPreview();
    } else {
        pill.classList.remove("flex");
        pill.classList.add("hidden");
    }
}

document.getElementById("modeNewBtn").addEventListener("click", () => setMode("new"));
document.getElementById("modeExistingBtn").addEventListener("click", () => setMode("existing"));

async function uploadThumbnail() {
    const file = document.getElementById("imageUpload").files[0];
    if (!file) return;

    const result = document.getElementById("result");
    result.classList.remove("text-red-400");
    result.classList.add("text-accent");
    result.textContent = "Uploading thumbnail...";

    try {
        const form = new FormData();
        form.append("image", file);

        const response = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_KEY}`, {
            method: "POST",
            body: form
        });

        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error("ImgBB upload failed");
        }

        document.getElementById("thumb").value = data.data.url;
        result.textContent = "✔ Thumbnail uploaded!";
    } catch (error) {
        result.classList.remove("text-accent");
        result.classList.add("text-red-400");
        result.textContent = "❌ Thumbnail upload failed";
        console.error(error);
    }
}

document.getElementById("imageUpload").addEventListener("change", uploadThumbnail);

function convertDropboxURL(url) {
    try {
        if (url.includes("dropbox.com")) {
            const u = new URL(url);
            u.searchParams.set("raw", "1");
            u.searchParams.delete("dl");
            return u.toString();
        }
    } catch (e) {}
    return url;
}

function convertTeraBoxURL(url) {
    try {
        const match = url.match(/\/s\/([a-zA-Z0-9_-]+)/);
        if (match) {
            return `https://terabox.beer/watch/${match[1]}`;
        }
    } catch (e) {}
    return url;
}

function extractIframeSrc(iframe) {
    const match = iframe.match(/src\s*=\s*["']([^"']+)["']/i);
    return match ? match[1] : null;
}

function makeSafeIframe(url) {
    const safeURL = new URL(url);
    if (!["http:", "https:"].includes(safeURL.protocol)) {
        throw new Error("Invalid iframe URL");
    }
    return `<iframe src="${safeURL.href}" width="100%" height="100%" frameborder="0" scrolling="no" sandbox="allow-scripts allow-same-origin" allowfullscreen></iframe>`;
}

function detectType(input) {
    input = input.trim();

    if (input.startsWith("<iframe")) {
        const src = extractIframeSrc(input);
        if (!src) throw new Error("Invalid iframe");
        return { type: "iframe", url: makeSafeIframe(src) };
    }

    if (input.includes("terabox.com") || input.includes("1024terabox.com")) {
        return { type: "iframe", url: makeSafeIframe(convertTeraBoxURL(input)) };
    }

    if (input.includes("dropbox.com")) {
        return { type: "video", url: convertDropboxURL(input) };
    }

    const parsed = new URL(input);
    if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("Invalid video URL");
    }

    return { type: "video", url: input };
}

async function loadSeriesDropdown() {
    const select = document.getElementById("existingSeriesSelect");
    const pill = document.getElementById("seriesPreviewPill");
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_series_list`, {
            method: "POST",
            headers: {
                ...headers,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({})
        });

        if (!res.ok) throw new Error(await res.text());
        seriesListData = await res.json();

        if (!seriesListData.length) {
            select.innerHTML = `<option value="">No series found — switch to Create Series</option>`;
            pill.classList.remove("flex");
            pill.classList.add("hidden");
            return;
        }

        const currentVal = select.value;
        select.innerHTML = `<option value="">-- Choose a series --</option>` +
            seriesListData.map(s => `
                <option value="${escapeHTML(s.series_title)}">
                    ${escapeHTML(s.series_title)} (${s.episode_count} eps)
                </option>
            `).join("");

        if (currentVal && seriesListData.some(s => s.series_title === currentVal)) {
            select.value = currentVal;
        }

        if (uploadMode === "existing") {
            updateSeriesPreview();
        }
    } catch (err) {
        console.error("Series dropdown error:", err);
        select.innerHTML = `<option value="">Failed to load series list</option>`;
    }
}

function updateSeriesPreview() {
    const selectedName = document.getElementById("existingSeriesSelect").value;
    const pill = document.getElementById("seriesPreviewPill");
    const found = seriesListData.find(s => s.series_title === selectedName);

    if (!found) {
        pill.classList.remove("flex");
        pill.classList.add("hidden");
        return;
    }

    const nextEp = Number(found.max_episode || found.episode_count || 0) + 1;
    document.getElementById("previewSeriesImg").src = found.thumbnail || "https://placehold.co/80x60?text=No+Img";
    document.getElementById("previewSeriesName").textContent = found.series_title;
    document.getElementById("previewSeriesStats").textContent =
        `Current Episodes: ${found.episode_count} • Next Episode starts at EP ${nextEp}`;
    pill.classList.remove("hidden");
    pill.classList.add("flex");
}

document.getElementById("existingSeriesSelect").addEventListener("change", updateSeriesPreview);
document.getElementById("upload").addEventListener("click", uploadSeriesOrEpisodes);

async function uploadSeriesOrEpisodes() {
    const thumbInput = document.getElementById("thumb").value.trim();
    const videoText = document.getElementById("videos").value.trim();
    const links = videoText.split(/\r?\n/).map(v => v.trim()).filter(Boolean);

    let seriesName = "";
    if (uploadMode === "new") {
        seriesName = document.getElementById("series").value.trim();
        if (!seriesName || !thumbInput || !links.length) {
            alert("Please enter Series Name, Thumbnail, and at least one Video Link!");
            return;
        }
    } else {
        seriesName = document.getElementById("existingSeriesSelect").value.trim();
        if (!seriesName || !links.length) {
            alert("Please select an existing series and paste at least one video link!");
            return;
        }
    }

    const button = document.getElementById("upload");
    const status = document.getElementById("status");
    button.disabled = true;

    try {
        if (uploadMode === "new") {
            status.innerText = "Checking existing episodes...";

            const check = await fetch(
                `${SUPABASE_URL}/rest/v1/videos?series_title=eq.${encodeURIComponent(seriesName)}&select=episode_number&order=episode_number.desc&limit=1`,
                { headers }
            );
            if (!check.ok) throw new Error(await check.text());

            const existing = await check.json();
            let episodeNumber = (existing[0]?.episode_number || 0) + 1;

            const uploadData = links.map((link, index) => {
                const detected = detectType(link);
                const ep = episodeNumber + index;
                return {
                    title: `${seriesName} EP ${ep}`,
                    series_title: seriesName,
                    episode_number: ep,
                    thumbnail: thumbInput,
                    video_link: detected.url,
                    type: detected.type,
                    views: 0
                };
            });

            status.innerText = `Uploading ${uploadData.length} episodes...`;

            const response = await fetch(`${SUPABASE_URL}/rest/v1/videos`, {
                method: "POST",
                headers: {
                    ...headers,
                    "Content-Type": "application/json",
                    "Prefer": "return=representation"
                },
                body: JSON.stringify(uploadData)
            });

            if (!response.ok) throw new Error(await response.text());
            const uploaded = await response.json();
            status.innerText = `✔ ${uploaded.length} episodes uploaded successfully!`;
            alert(`Successfully uploaded ${uploaded.length} episodes to "${seriesName}"!`);
        } else {
            let addedCount = 0;
            for (let i = 0; i < links.length; i++) {
                status.innerText = `Adding episode ${i + 1} of ${links.length} to "${seriesName}"...`;
                const detected = detectType(links[i]);

                const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/add_series_episode`, {
                    method: "POST",
                    headers: {
                        ...headers,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        p_series_title: seriesName,
                        p_video_link: detected.url,
                        p_title: null,
                        p_episode_number: null,
                        p_thumbnail: null,
                        p_type: detected.type
                    })
                });

                if (!rpcRes.ok) throw new Error(await rpcRes.text());
                addedCount++;
            }

            status.innerText = `✔ ${addedCount} new episodes added to "${seriesName}"!`;
            alert(`Successfully added ${addedCount} episodes to "${seriesName}"!`);
        }

        // Form inputs reset karo
        document.getElementById("series").value = "";
        document.getElementById("videos").value = "";
        document.getElementById("thumb").value = "";
        document.getElementById("imageUpload").value = "";
        document.getElementById("result").innerText = "";

        await Promise.all([loadList(), loadSeriesDropdown()]);
    } catch (error) {
        console.error(error);
        status.innerText = "❌ Upload failed";
        alert("Upload Error: " + error.message);
    } finally {
        button.disabled = false;
    }
}

async function loadList() {
    const list = document.getElementById("list");
    list.innerHTML = '<p class="text-center text-slate-400 py-8 text-[13px]">Loading series...</p>';

    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/videos?select=id,title,series_title,episode_number,thumbnail,views,type,created_at&order=created_at.desc`,
            { headers }
        );

        if (!response.ok) throw new Error(await response.text());
        allVideosCache = await response.json();
        renderSeriesLibrary();
    } catch (error) {
        console.error(error);
        list.innerHTML = '<p class="text-center text-slate-400 py-8 text-[13px]">Error loading series.</p>';
    }
}

function renderSeriesLibrary() {
    const list = document.getElementById("list");
    const query = (document.getElementById("filterInput").value || "").trim().toLowerCase();

    const groups = {};
    allVideosCache.forEach(v => {
        const name = (v.series_title || v.title || "Untitled").trim();
        if (!groups[name]) groups[name] = [];
        groups[name].push(v);
    });

    const seriesNames = Object.keys(groups).filter(name =>
        !query || name.toLowerCase().includes(query)
    );

    if (!seriesNames.length) {
        list.innerHTML = '<p class="text-center text-slate-400 py-8 text-[13px]">No matching series found.</p>';
        return;
    }

    list.innerHTML = seriesNames.map((name, idx) => {
        const episodes = groups[name].sort((a, b) =>
            Number(a.episode_number || 999999) - Number(b.episode_number || 999999)
        );
        const totalViews = episodes.reduce((sum, v) => sum + Number(v.views || 0), 0);
        const thumbnail = episodes.find(e => e.thumbnail)?.thumbnail || "";

        const epRows = episodes.map(ep => `
            <div class="flex justify-between items-center gap-2.5 px-3.5 py-2 bg-panel border border-white/10 rounded-xl mt-2 text-xs">
                <div class="min-w-0">
                    <strong class="text-white block truncate">${escapeHTML(ep.title)}</strong>
                    <div class="text-[11px] text-slate-400 mt-0.5">${Number(ep.views || 0).toLocaleString()} views • ${escapeHTML(ep.type || "video")}</div>
                </div>
                <span class="bg-gold/15 border border-gold/25 text-gold px-2.5 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap">EP ${ep.episode_number ?? "-"}</span>
            </div>
        `).join("");

        return `
            <div class="bg-[#121723]/95 hover:bg-[#151b29] border border-white/10 hover:border-primary/30 rounded-2xl overflow-hidden transition-all duration-200 shadow-[0_12px_30px_rgba(0,0,0,0.4)]">
                <div class="p-4 flex items-center justify-between gap-4">
                    <!-- Left Column: Thumbnail + Name & Metadata -->
                    <div class="flex-1 min-w-0">
                        <div class="relative inline-block">
                            <img src="${escapeHTML(thumbnail)}" onerror="this.src='https://placehold.co/112x76?text=No+Img'" alt="Cover" class="w-28 h-20 object-cover rounded-xl bg-black border border-white/15 shadow-md block">
                        </div>
                        <div class="mt-2.5 text-left">
                            <h3 class="m-0 font-bold text-[13.5px] sm:text-[14px] text-white leading-snug break-words">${escapeHTML(name)}</h3>
                            <p class="m-0 mt-1 text-[11.5px] text-slate-400 font-medium tracking-tight">${episodes.length} Episodes • ${totalViews.toLocaleString()} Total Views</p>
                        </div>
                    </div>

                    <!-- Right Column: 3 Polished Action Buttons -->
                    <div class="flex flex-col justify-center gap-2 shrink-0 w-[124px] sm:w-[134px]">
                        <button type="button" data-action="toggle" data-idx="${idx}" class="w-full border border-white/10 bg-panel hover:bg-[#1d2538] text-slate-200 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold cursor-pointer transition text-center shadow-sm">
                            Episodes
                        </button>
                        <button type="button" data-action="quick-add" data-series="${escapeHTML(name)}" class="w-full border border-primary/50 bg-primary/20 hover:bg-primary/35 text-indigo-200 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold cursor-pointer transition text-center shadow-[0_4px_14px_rgba(99,91,255,0.2)]">
                            + Add Episodes
                        </button>
                        <a href="delete.html?series=${encodeURIComponent(name)}" class="w-full no-underline border border-white/10 bg-panel hover:bg-red-500/15 hover:border-red-500/35 text-slate-200 hover:text-red-200 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold transition text-center shadow-sm">
                            Manage / Delete
                        </a>
                    </div>
                </div>
                <div id="ep-box-${idx}" class="hidden px-4 pb-4 pt-2 border-t border-white/10 bg-bg/55">${epRows}</div>
            </div>
        `;
    }).join("");
}




// Event Delegation for Library Buttons (Safe with special characters/quotes in series names)
document.getElementById("list").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;
    if (action === "toggle") {
        const el = document.getElementById(`ep-box-${btn.dataset.idx}`);
        if (el) el.classList.toggle("hidden");
    } else if (action === "quick-add") {
        quickSelectSeries(btn.dataset.series);
    }
});

function quickSelectSeries(seriesName) {
    setMode("existing");
    const select = document.getElementById("existingSeriesSelect");

    // Ensure option exists in dropdown before selecting
    const exists = Array.from(select.options).some(opt => opt.value === seriesName);
    if (!exists && seriesName) {
        const opt = document.createElement("option");
        opt.value = seriesName;
        opt.textContent = seriesName;
        select.appendChild(opt);
    }

    select.value = seriesName;
    updateSeriesPreview();
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => document.getElementById("videos").focus(), 350);
}

document.getElementById("filterInput").addEventListener("input", renderSeriesLibrary);

// Initial Load
setMode("new");
loadList();
loadSeriesDropdown();
