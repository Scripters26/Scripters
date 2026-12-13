import { playClickSound, createModalController } from './env.js';

export function initModals({ projs, modal }) {
  const pdfModal = document.getElementById("pdf-modal");
  const pdfFrame = document.getElementById("pdf-viewer-frame");
  const pdfCanvasContainer = document.getElementById("pdf-canvas-container");
  const pdfTitle = document.getElementById("pdf-modal-title");
  const pdfDownload = document.getElementById("pdf-download-link");
  const pdfNewTab = document.getElementById("pdf-newtab-link");
  const pdfStatus = document.getElementById("pdf-modal-status");
  const pdfSpinner = document.getElementById("pdf-status-spinner");
  const pdfStatusText = document.getElementById("pdf-status-text");
  const pdfProgressTrack = document.getElementById("pdf-progress-track");
  const pdfProgressFill = document.getElementById("pdf-progress-fill");
  const pdfStatusActions = document.getElementById("pdf-status-actions");
  const pdfStatusOpenBtn = document.getElementById("pdf-status-open-btn");
  const pdfStatusDownloadBtn = document.getElementById("pdf-status-download-btn");

  const PDFJS_CDN_BASE = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";
  let pdfJsPromise = null;
  let pdfWorkerBlobUrl = null;
  let activePdfLoadToken = 0;
  let activePageObserver = null;
  let currentPdfState = { rawUrl: "", verifiedUrl: "", filename: "document.pdf", title: "" };

  // Session cache stores { verifiedUrl, absoluteUrl, filename, bytes, blob, pdfDoc }
  const pdfSessionCache = new Map();

  const ensurePdfJsLoaded = () => {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfJsPromise) return pdfJsPromise;
    pdfJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${PDFJS_CDN_BASE}/pdf.min.js`;
      script.integrity = "sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e";
      script.crossOrigin = "anonymous";
      script.async = true;
      script.onload = () => {
        if (window.pdfjsLib) {
          try {
            if (!pdfWorkerBlobUrl) {
              const workerBlob = new Blob(
                [`importScripts("${PDFJS_CDN_BASE}/pdf.worker.min.js");`],
                { type: "application/javascript" }
              );
              pdfWorkerBlobUrl = URL.createObjectURL(workerBlob);
            }
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerBlobUrl;
          } catch (_) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN_BASE}/pdf.worker.min.js`;
          }
          resolve(window.pdfjsLib);
        } else {
          reject(new Error("PDF.js library unavailable"));
        }
      };
      script.onerror = () => {
        pdfJsPromise = null;
        reject(new Error("Failed to load PDF.js script"));
      };
      document.head.appendChild(script);
    });
    return pdfJsPromise;
  };

  // Warm the lightweight PDF.js engine when a visitor hovers/focuses a poster card (never fetches PDFs on load)
  document.querySelectorAll('.proj[data-category="design"]').forEach((card) => {
    const warmEngine = () => { ensurePdfJsLoaded().catch(() => {}); };
    card.addEventListener("pointerenter", warmEngine, { once: true, passive: true });
    card.addEventListener("focusin", warmEngine, { once: true, passive: true });
  });

  // Resolve poster metadata and candidate URLs using window.SCRIPTERS_MEDIA.posters
  const resolvePosterConfig = (rawUrl, titleText) => {
    const cleanRaw = String(rawUrl || "").split("#")[0].split("?")[0].trim();
    const rawFile = cleanRaw.split("/").pop() || "";
    const mediaPosters = (window.SCRIPTERS_MEDIA && window.SCRIPTERS_MEDIA.posters) || {};
    const titleUpper = String(titleText || "").toUpperCase();

    for (const key of Object.keys(mediaPosters)) {
      const entry = mediaPosters[key];
      if (
        entry.url === cleanRaw ||
        entry.filename === rawFile ||
        (entry.fallbacks && entry.fallbacks.includes(cleanRaw)) ||
        (entry.title && titleUpper.includes(entry.title.toUpperCase()))
      ) {
        const candidates = [
          entry.url,
          ...(entry.fallbacks || []),
          cleanRaw,
          entry.filename ? `work/${entry.filename}` : "",
        ].filter(Boolean);
        return {
          filename: entry.filename || rawFile || "poster.pdf",
          primaryUrl: entry.url || cleanRaw,
          candidates: [...new Set(candidates)],
        };
      }
    }

    const normalizedUrl = /^https?:\/\//i.test(cleanRaw) ? cleanRaw : cleanRaw.replace(/^\/+/, "");
    const candidates = [
      normalizedUrl,
      rawFile ? `work/${rawFile}` : "",
    ].filter(Boolean);

    return {
      filename: rawFile || "poster.pdf",
      primaryUrl: normalizedUrl,
      candidates: [...new Set(candidates)],
    };
  };

  const toAbsolutePdfUrl = (pathOrUrl) => {
    try {
      return new URL(pathOrUrl, window.location.href).href;
    } catch (_) {
      return pathOrUrl;
    }
  };

  const setProgressPercent = (pct) => {
    if (!pdfProgressTrack || !pdfProgressFill) return;
    if (pct === null || pct === undefined) {
      pdfProgressTrack.hidden = true;
      pdfProgressFill.style.width = "0%";
      return;
    }
    pdfProgressTrack.hidden = false;
    const clamped = Math.max(4, Math.min(100, Math.round(pct)));
    pdfProgressFill.style.width = `${clamped}%`;
  };

  // Stream & verify actual PDF binary (%PDF- signature), preventing HTML fallback pages from ever being used
  const fetchVerifiedPdfBinary = async (rawUrl, titleText, onProgress) => {
    const cfg = resolvePosterConfig(rawUrl, titleText);
    const cacheKey = cfg.primaryUrl;
    if (pdfSessionCache.has(cacheKey)) {
      return pdfSessionCache.get(cacheKey);
    }

    for (const candidate of cfg.candidates) {
      try {
        const res = await fetch(candidate, { method: "GET", credentials: "same-origin" });
        if (!res.ok) continue;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("text/html")) continue;

        const total = Number(res.headers.get("content-length")) || 0;
        let bytes;

        if (res.body && typeof res.body.getReader === "function") {
          const reader = res.body.getReader();
          const chunks = [];
          let loaded = 0;
          let firstChunkChecked = false;
          let validMagic = true;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength) {
              chunks.push(value);
              loaded += value.byteLength;
              if (!firstChunkChecked && loaded >= 5) {
                firstChunkChecked = true;
                const head = chunks[0];
                const magic = String.fromCharCode(head[0], head[1], head[2], head[3], head[4]);
                if (magic !== "%PDF-") {
                  validMagic = false;
                  await reader.cancel().catch(() => {});
                  break;
                }
              }
              if (onProgress && total > 0) {
                onProgress(Math.min(99, Math.round((loaded / total) * 100)));
              }
            }
          }

          if (!validMagic || loaded < 64) continue;
          bytes = new Uint8Array(loaded);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
        } else {
          const buf = await res.arrayBuffer();
          bytes = new Uint8Array(buf);
        }

        if (bytes.byteLength < 64) continue;
        const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
        if (magic !== "%PDF-") continue;

        const actualFilename = candidate.split("/").pop().split("?")[0] || cfg.filename;
        const absoluteUrl = toAbsolutePdfUrl(candidate);
        const blob = new Blob([bytes], { type: "application/pdf" });
        const record = {
          cacheKey,
          verifiedUrl: candidate,
          absoluteUrl,
          filename: cfg.filename || actualFilename,
          bytes,
          blob,
          pdfDoc: null,
        };
        pdfSessionCache.set(cacheKey, record);
        return record;
      } catch (_) {}
    }
    return null;
  };

  // Dedicated download handler guarantees downloading the actual PDF binary with its original filename
  const triggerVerifiedPdfDownload = async (e) => {
    if (!currentPdfState.rawUrl) return;
    e.preventDefault();
    e.stopPropagation();

    const record = await fetchVerifiedPdfBinary(currentPdfState.rawUrl, currentPdfState.title);
    if (!record || !record.blob) {
      const fallbackUrl = toAbsolutePdfUrl(currentPdfState.verifiedUrl || currentPdfState.rawUrl);
      const a = document.createElement("a");
      a.href = fallbackUrl;
      a.download = currentPdfState.filename || "poster.pdf";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    const blobUrl = URL.createObjectURL(record.blob);
    const a = document.createElement("a");
    a.style.display = "none";
    a.href = blobUrl;
    a.download = record.filename || currentPdfState.filename || "poster.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
  };

  if (pdfDownload) pdfDownload.addEventListener("click", triggerVerifiedPdfDownload);
  if (pdfStatusDownloadBtn) pdfStatusDownloadBtn.addEventListener("click", triggerVerifiedPdfDownload);

  // Direct click handler on "Open in New Tab" buttons using window.open(pdfUrl, '_blank', 'noopener,noreferrer')
  const triggerOpenPdfInNewTab = (e) => {
    const rawOrVerified = currentPdfState.verifiedUrl || currentPdfState.rawUrl;
    if (!rawOrVerified) return;
    e.preventDefault();
    e.stopPropagation();
    const cfg = resolvePosterConfig(rawOrVerified, currentPdfState.title);
    const pdfUrl = toAbsolutePdfUrl(currentPdfState.verifiedUrl || cfg.primaryUrl || rawOrVerified);
    window.open(pdfUrl, "_blank", "noopener,noreferrer");
  };

  if (pdfNewTab) pdfNewTab.addEventListener("click", triggerOpenPdfInNewTab);
  if (pdfStatusOpenBtn) pdfStatusOpenBtn.addEventListener("click", triggerOpenPdfInNewTab);

  const renderSinglePageToSlot = async (pdfDoc, pageNum, slotEl, token) => {
    if (token !== activePdfLoadToken || slotEl.dataset.rendered === "1") return;
    slotEl.dataset.rendered = "1";
    const page = await pdfDoc.getPage(pageNum);
    if (token !== activePdfLoadToken) return;

    const unscaledViewport = page.getViewport({ scale: 1 });
    const stageWidth = pdfCanvasContainer && pdfCanvasContainer.clientWidth > 100
      ? pdfCanvasContainer.clientWidth - 48
      : Math.min(window.innerWidth - 48, 860);
    const targetCssWidth = Math.min(860, Math.max(280, stageWidth));
    const cssScale = targetCssWidth / unscaledViewport.width;
    const outputScale = Math.min(window.devicePixelRatio || 1, 2.25);
    const viewport = page.getViewport({ scale: cssScale * outputScale });

    const canvas = document.createElement("canvas");
    canvas.className = "pdf-page-canvas";
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.aspectRatio = `${unscaledViewport.width} / ${unscaledViewport.height}`;

    slotEl.style.aspectRatio = `${unscaledViewport.width} / ${unscaledViewport.height}`;
    slotEl.innerHTML = "";
    slotEl.appendChild(canvas);

    const ctx = canvas.getContext("2d", { alpha: false });
    await page.render({ canvasContext: ctx, viewport }).promise;
    if (token !== activePdfLoadToken) return;
    canvas.classList.add("is-rendered");
  };

  const renderPdfProgressively = async (pdfDoc, token) => {
    if (!pdfCanvasContainer || token !== activePdfLoadToken) return;
    if (activePageObserver) {
      activePageObserver.disconnect();
      activePageObserver = null;
    }

    pdfCanvasContainer.innerHTML = "";
    pdfCanvasContainer.hidden = false;
    pdfCanvasContainer.scrollTop = 0;
    if (pdfFrame) pdfFrame.classList.add("is-hidden");

    const totalPages = pdfDoc.numPages || 1;
    const slots = [];

    for (let i = 1; i <= totalPages; i++) {
      const slot = document.createElement("div");
      slot.className = "pdf-page-slot";
      slot.dataset.pageNumber = String(i);
      pdfCanvasContainer.appendChild(slot);
      slots.push(slot);
    }

    // 1. Render Page 1 immediately
    await renderSinglePageToSlot(pdfDoc, 1, slots[0], token);
    if (token !== activePdfLoadToken) return;

    if (pdfStatus) pdfStatus.classList.add("is-hidden");
    setProgressPercent(null);

    // 2. Render subsequent pages progressively via IntersectionObserver
    if (totalPages > 1 && "IntersectionObserver" in window) {
      activePageObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const slot = entry.target;
            const pageNum = Number(slot.dataset.pageNumber);
            if (activePageObserver) activePageObserver.unobserve(slot);
            renderSinglePageToSlot(pdfDoc, pageNum, slot, token).catch(() => {});
          });
        },
        { root: pdfCanvasContainer, rootMargin: "320px 0px" }
      );
      for (let i = 1; i < slots.length; i++) {
        activePageObserver.observe(slots[i]);
      }
    } else if (totalPages > 1) {
      for (let i = 2; i <= totalPages; i++) {
        if (token !== activePdfLoadToken) break;
        await renderSinglePageToSlot(pdfDoc, i, slots[i - 1], token);
      }
    }
  };

  const syncModalControlLinks = (directPdfUrl, originalFilename) => {
    const absUrl = toAbsolutePdfUrl(directPdfUrl);
    if (pdfDownload) {
      pdfDownload.href = absUrl;
      pdfDownload.setAttribute("download", originalFilename);
    }
    if (pdfStatusDownloadBtn) {
      pdfStatusDownloadBtn.href = absUrl;
      pdfStatusDownloadBtn.setAttribute("download", originalFilename);
    }
    if (pdfNewTab) {
      pdfNewTab.href = absUrl;
      pdfNewTab.setAttribute("target", "_blank");
      pdfNewTab.setAttribute("rel", "noopener noreferrer");
    }
    if (pdfStatusOpenBtn) {
      pdfStatusOpenBtn.href = absUrl;
      pdfStatusOpenBtn.setAttribute("target", "_blank");
      pdfStatusOpenBtn.setAttribute("rel", "noopener noreferrer");
    }
  };

  const pdfCtrl = createModalController({
    modal: pdfModal,
    closeSelector: "[data-close-pdf]",
    focusSelector: ".pdf-close-btn",
    siblingModals: [modal],
    onClose: () => {
      activePdfLoadToken++;
      if (activePageObserver) {
        activePageObserver.disconnect();
        activePageObserver = null;
      }
      setTimeout(() => {
        if (pdfModal && !pdfModal.classList.contains("is-open")) {
          if (pdfFrame) pdfFrame.src = "about:blank";
          setProgressPercent(null);
        }
      }, 280);
    },
  });

  const openPdfModal = async (pdfUrl, titleText) => {
    if (!pdfUrl) return;
    playClickSound();
    if (!pdfModal || !pdfFrame || !pdfCtrl) return;

    const token = ++activePdfLoadToken;
    const cfg = resolvePosterConfig(pdfUrl, titleText);
    currentPdfState = {
      rawUrl: pdfUrl,
      verifiedUrl: cfg.primaryUrl,
      filename: cfg.filename,
      title: titleText || "Poster",
    };

    if (pdfTitle) pdfTitle.textContent = `${titleText || "Poster"} — Full Design PDF`;
    syncModalControlLinks(cfg.primaryUrl, cfg.filename);

    pdfCtrl.open();

    // Fast path: if already cached in session, render immediately with zero network transfers
    const cached = pdfSessionCache.get(cfg.primaryUrl);
    if (cached && cached.pdfDoc) {
      currentPdfState.verifiedUrl = cached.verifiedUrl;
      currentPdfState.filename = cached.filename;
      syncModalControlLinks(cached.verifiedUrl, cached.filename);
      await renderPdfProgressively(cached.pdfDoc, token);
      return;
    }

    // Reset viewer state & display loading indicator
    if (pdfCanvasContainer) {
      pdfCanvasContainer.hidden = true;
      pdfCanvasContainer.innerHTML = "";
    }
    pdfFrame.classList.add("is-loading", "is-hidden");
    pdfFrame.classList.remove("is-error");
    pdfFrame.src = "about:blank";

    if (pdfStatus) pdfStatus.classList.remove("is-hidden");
    if (pdfSpinner) pdfSpinner.style.display = "block";
    if (pdfStatusText) pdfStatusText.textContent = "Loading PDF document…";
    if (pdfStatusActions) pdfStatusActions.hidden = true;
    setProgressPercent(10);

    const [record, pdfjsLib] = await Promise.all([
      fetchVerifiedPdfBinary(pdfUrl, titleText, (pct) => {
        if (token !== activePdfLoadToken) return;
        setProgressPercent(pct);
        if (pdfStatusText) pdfStatusText.textContent = `Loading PDF document… ${pct}%`;
      }),
      ensurePdfJsLoaded().catch(() => null),
    ]);

    if (token !== activePdfLoadToken) return;

    if (!record) {
      setProgressPercent(null);
      if (pdfSpinner) pdfSpinner.style.display = "none";
      if (pdfStatusText) {
        pdfStatusText.textContent = "Unable to load the inline PDF preview. You can open the full poster PDF directly in a new tab or download it:";
      }
      syncModalControlLinks(cfg.primaryUrl, cfg.filename);
      if (pdfStatusActions) pdfStatusActions.hidden = false;
      return;
    }

    currentPdfState.verifiedUrl = record.verifiedUrl;
    currentPdfState.filename = record.filename;
    syncModalControlLinks(record.verifiedUrl, record.filename);

    if (pdfjsLib) {
      try {
        const loadingTask = pdfjsLib.getDocument({
          data: record.bytes.slice(0),
        });
        const pdfDoc = await loadingTask.promise;
        if (token !== activePdfLoadToken) return;

        record.pdfDoc = pdfDoc;
        await renderPdfProgressively(pdfDoc, token);
        return;
      } catch (_) {
        if (token !== activePdfLoadToken) return;
      }
    }

    // Fallback to native iframe viewer using verified Blob URL
    setProgressPercent(null);
    if (pdfCanvasContainer) pdfCanvasContainer.hidden = true;
    const fallbackBlobUrl = URL.createObjectURL(record.blob);
    pdfFrame.classList.remove("is-hidden", "is-loading");
    pdfFrame.onload = () => {
      if (token !== activePdfLoadToken) return;
      if (pdfStatus) pdfStatus.classList.add("is-hidden");
    };
    pdfFrame.src = `${fallbackBlobUrl}#toolbar=1&navpanes=0&view=FitH`;
    if (pdfStatus) pdfStatus.classList.add("is-hidden");
  };

  // Quick View Modal Controller
  if (modal) {
    const workCtrl = createModalController({
      modal,
      closeSelector: "[data-close-modal]",
      focusSelector: ".modal-close-btn",
      siblingModals: [pdfModal],
    });
    const modalImg = document.getElementById("modal-img");
    const modalNum = document.getElementById("modal-num");
    const modalCat = document.getElementById("modal-cat");
    const modalTitle = document.getElementById("modal-title");
    const modalSubtitle = document.getElementById("modal-subtitle");
    const modalDesc = document.getElementById("modal-desc");
    const modalBrief = document.getElementById("modal-brief");
    const modalTech = document.getElementById("modal-tech");
    const modalLive = document.getElementById("modal-live-link");
    const modalLiveText = document.getElementById("modal-live-text");
    const modalGithub = document.getElementById("modal-github-link");
    const modalBadge = document.getElementById("modal-badge");

    const openModal = (p) => {
      playClickSound();
      const num = p.querySelector(".cap-top .n")?.textContent?.trim() || "01";
      const cat = p.dataset.cat || p.querySelector(".cap-top .cat")?.dataset.cat || "";
      const rawTitle = p.dataset.title || p.querySelector(".cap h3 a.t")?.dataset.title || "";
      const sub = p.dataset.subtitle || "";
      const desc = p.dataset.desc || p.querySelector(".cap .desc")?.textContent || "";
      const brief = p.dataset.brief || "";
      const techList = (p.dataset.tech || "").split(",").map((s) => s.trim()).filter(Boolean);
      const live = p.dataset.live || "";
      const pdfUrl = p.dataset.pdf || "";
      const liveLabel = p.dataset.liveLabel || "Launch Live Project";
      const github = p.dataset.github || "";
      const badge = p.dataset.badge || "";
      const imgSrc = p.dataset.img || p.querySelector(".zoom img")?.getAttribute("src") || "";

      if (modalImg) {
        modalImg.src = imgSrc;
        modalImg.alt = rawTitle;
      }
      if (modalNum) modalNum.textContent = num;
      if (modalCat) modalCat.textContent = cat;
      if (modalTitle) modalTitle.textContent = rawTitle;
      if (modalSubtitle) modalSubtitle.textContent = sub;
      if (modalDesc) modalDesc.textContent = desc;
      if (modalBrief) modalBrief.textContent = brief;
      if (modalBadge) {
        modalBadge.textContent = badge;
        modalBadge.style.display = badge ? "inline-block" : "none";
      }

      if (modalTech) {
        modalTech.innerHTML = "";
        techList.forEach((t) => {
          const span = document.createElement("span");
          span.textContent = t;
          modalTech.appendChild(span);
        });
      }

      if (modalLive) {
        if (live && live !== "null" && live.trim() !== "") {
          modalLive.href = live;
          modalLive.dataset.pdf = pdfUrl;
          modalLive.dataset.title = rawTitle;
          modalLive.style.display = "inline-flex";
          if (modalLiveText) modalLiveText.textContent = liveLabel;
        } else {
          modalLive.dataset.pdf = "";
          modalLive.style.display = "none";
        }
      }

      if (modalGithub) {
        if (github && github !== "null" && github.trim() !== "") {
          modalGithub.href = github;
          modalGithub.style.display = "inline-flex";
        } else {
          modalGithub.style.display = "none";
        }
      }

      if (workCtrl) workCtrl.open();
    };

    if (modalLive) {
      modalLive.addEventListener("click", (e) => {
        const pdfUrl = modalLive.dataset.pdf;
        if (pdfUrl) {
          e.preventDefault();
          openPdfModal(pdfUrl, modalLive.dataset.title || "Poster");
        }
      });
    }

    projs.forEach((p) => {
      const pdfUrl = p.dataset.pdf;
      const cardTitle = p.dataset.title || "Poster";

      const triggerBtn = p.querySelector(".modal-trigger");
      if (triggerBtn) {
        triggerBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openModal(p);
        });
      }

      const inspectBtn = p.querySelector(".proj-inspect-btn");
      if (inspectBtn) {
        inspectBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pdfUrl) {
            openPdfModal(pdfUrl, cardTitle);
          } else {
            openModal(p);
          }
        });
      }

      // For Design & Posters cards: clicking any part of the poster card (except Quick Inspect) opens the PDF of that poster
      if (pdfUrl) {
        p.querySelectorAll(".proj-hit, .cap h3 a.t, .link-btn.primary").forEach((linkEl) => {
          linkEl.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openPdfModal(pdfUrl, cardTitle);
          });
        });

        p.addEventListener("click", (e) => {
          if (e.target.closest(".modal-trigger")) return;
          e.preventDefault();
          openPdfModal(pdfUrl, cardTitle);
        });
      }
    });
  }
}
