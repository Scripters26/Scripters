import { IS_LOW_END, REDUCED_MOTION, isMobileAddressBarJitter } from './env.js';

export function initTeamExperience() {
  const section = document.getElementById("team");
  const canvas = document.getElementById("team-canvas");
  if (!section || !canvas) return;
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  const sourceEls = [...section.querySelectorAll("[data-team-source]")];
  const people = [...section.querySelectorAll(".team-person")];
  const counter = section.querySelector(".team-counter");
  const progressBar = section.querySelector(".team-progress i");
  const nextButton = section.querySelector(".team-next");
  const prevButton = section.querySelector(".team-prev");
  const dots = [...section.querySelectorAll("[data-team-go]")];
  const reduced = REDUCED_MOTION;
  const small = window.matchMedia("(max-width: 760px)").matches;
  const count = Math.max(1, people.length);
  const state = { from: 0, to: 0, mix: 1 };
  let targetPerson = 0;
  let activeTween = null;

  const images = sourceEls.map((el, idx) => {
    if (idx === 0) el.loading = "eager";
    const img = new Image();
    img.decoding = "async";
    img.src = el.src;
    return img;
  });
  const glyphs = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/+=*";
  let w = 0, h = 0, dpr = 1, raf = 0, lastT = 0, glyphColumns = [];
  const off = document.createElement("canvas");
  const offCtx = off.getContext("2d", { willReadFrequently: true });
  const portraitCache = new Array(images.length).fill(null);

  function buildPortraitCache(idx) {
    const img = images[idx];
    if (!img || !img.complete || !img.naturalWidth || w <= 0 || h <= 0) return null;
    const targetW = Math.min(w * (small ? 0.88 : 0.62), small ? 520 : 790);
    const targetH = h * (small ? 0.65 : 0.82);
    const scale = Math.min(targetW / img.naturalWidth, targetH / img.naturalHeight);
    const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
    const dx = w * (small ? 0.5 : 0.52) - dw * 0.5, dy = h * 0.48 - dh * 0.5;
    const sampleW = Math.max(180, Math.round(dw * (small ? 0.48 : 0.58)));
    const sampleH = Math.max(220, Math.round(dh * (small ? 0.48 : 0.58)));
    off.width = sampleW; off.height = sampleH;
    offCtx.clearRect(0, 0, sampleW, sampleH);
    offCtx.drawImage(img, 0, 0, sampleW, sampleH);
    let data;
    try { data = offCtx.getImageData(0, 0, sampleW, sampleH).data; } catch (_e) { return null; }

    // Pre-render the restrained grayscale photographic underlay once per resize so frames are instantaneous
    const underlay = document.createElement("canvas");
    underlay.width = Math.max(1, Math.round(dw));
    underlay.height = Math.max(1, Math.round(dh));
    const uCtx = underlay.getContext("2d");
    if (uCtx) {
      uCtx.filter = "grayscale(1) contrast(1.18) brightness(.72)";
      uCtx.drawImage(img, 0, 0, underlay.width, underlay.height);
      uCtx.filter = "none";
    }

    const step = (small || IS_LOW_END) ? 5.6 : 4.0;
    const dot = small ? 1.45 : 1.55;
    const dotsByColor = [[], [], []]; // 0: #e2ded7, 1: #f5f4f0, 2: #787982
    for (let y = 1; y < sampleH - 1; y += step) {
      for (let x = 1; x < sampleW - 1; x += step) {
        const p = (Math.floor(y) * sampleW + Math.floor(x)) * 4;
        const a = data[p + 3] / 255;
        if (a < 0.08) continue;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const chroma = (b - r) / 255;
        const visibility = Math.max(0, Math.min(1, (lum - 0.055) * 1.65)) * a;
        if (visibility < 0.035) continue;
        const radius = dot * (0.28 + visibility * 0.85);
        const px = dx + (x / sampleW) * dw, py = dy + (y / sampleH) * dh;
        const cIdx = chroma > 0.06 ? 0 : (lum > 0.68 ? 1 : 2);
        dotsByColor[cIdx].push({ px, py, radius, visibility, phase: x * 0.05 + y * 0.03 });
      }
    }

    const cached = { dx, dy, dw, dh, underlay, dotsByColor };
    portraitCache[idx] = cached;
    return cached;
  }

  let lastTeamW = 0, lastTeamH = 0;
  function resize(force) {
    const nextW = Math.max(1, canvas.clientWidth);
    const nextH = Math.max(1, canvas.clientHeight);
    if (force !== true && isMobileAddressBarJitter(lastTeamW, lastTeamH, nextW, nextH)) {
      return;
    }
    lastTeamW = nextW;
    lastTeamH = nextH;
    dpr = Math.min(window.devicePixelRatio || 1, (small || IS_LOW_END) ? 1.0 : 1.5);
    w = nextW; h = nextH;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const step = small ? 36 : 38;
    glyphColumns = [];
    for (let x = 18; x < w; x += step) {
      glyphColumns.push({ x, y: Math.random() * h, speed: 12 + Math.random() * 28, alpha: 0.08 + Math.random() * 0.2, seed: Math.random() * 100 });
    }
    for (let i = 0; i < images.length; i++) {
      portraitCache[i] = null;
      if (teamVisible && i === targetPerson && images[i] && images[i].complete && images[i].naturalWidth) {
        buildPortraitCache(i);
      }
    }
    if (teamVisible) render(performance.now(), true);
    else syncTeamUI(targetPerson);
  }

  function drawDigitalBackground(t) {
    ctx.clearRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.56, h * 0.49, 10, w * 0.56, h * 0.49, Math.max(w, h) * 0.62);
    glow.addColorStop(0, "rgba(234,228,216,.045)"); glow.addColorStop(1, "rgba(3,7,18,0)");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.font = `italic 400 ${small ? 10 : 12}px "Cormorant Garamond", Georgia, serif`;
    const glyphRows = small ? 6 : 9;
    glyphColumns.forEach((c, i) => {
      const y = ((c.y + t * c.speed * 0.001) % (h + 120)) - 60;
      for (let k = 0; k < glyphRows; k++) {
        const yy = y - k * 15;
        ctx.globalAlpha = c.alpha * (1 - k / 10);
        ctx.fillStyle = k === 0 ? "#f0eee9" : "#787982";
        const ch = glyphs[(Math.floor(c.seed + k * 7 + t * 0.02) + i) % glyphs.length];
        ctx.fillText(ch, c.x, yy);
      }
    });
    ctx.restore();
    drawContours(t, 0.56);
    // Erase background glyphs & contour lines behind the human portrait and softly at top/bottom edges
    const activeCache = portraitCache[state.to] || portraitCache.find(Boolean);
    const dw = activeCache ? activeCache.dw : Math.min(w * (small ? 0.88 : 0.62), small ? 520 : 790);
    const dh = activeCache ? activeCache.dh : h * (small ? 0.65 : 0.82);
    const px = activeCache ? activeCache.dx + dw * 0.5 : w * (small ? 0.5 : 0.52);
    const py = activeCache ? activeCache.dy + dh * 0.5 : h * 0.48;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(Math.max(1, dw * 0.62), Math.max(1, dh * 0.60));
    const cutout = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    cutout.addColorStop(0, "rgba(0,0,0,1)");
    cutout.addColorStop(0.72, "rgba(0,0,0,1)");
    cutout.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cutout;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    const edgeFade = ctx.createLinearGradient(0, 0, 0, h);
    edgeFade.addColorStop(0, "rgba(0,0,0,1)");
    edgeFade.addColorStop(0.18, "rgba(0,0,0,0)");
    edgeFade.addColorStop(0.82, "rgba(0,0,0,0)");
    edgeFade.addColorStop(1, "rgba(0,0,0,1)");
    ctx.fillStyle = edgeFade;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  function drawContours(t, alpha) {
    ctx.save(); ctx.globalAlpha = alpha;
    const lineCount = small ? 10 : 18;
    const xStep = small ? 14 : 8;
    for (let line = 0; line < lineCount; line++) {
      ctx.beginPath();
      for (let x = 0; x <= w; x += xStep) {
        const nx = x / w;
        const base = h * (0.76 + line * 0.012);
        const wave = Math.sin(nx * 7.5 + line * 0.42 + t * 0.00018) * h * 0.025 +
          Math.sin(nx * 17 - line * 0.3 + t * 0.00012) * h * 0.009;
        const y = base + wave + (Math.pow(Math.abs(nx - 0.52), 1.6) * h * 0.12);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = line % 4 === 0 ? "rgba(255,255,255,.22)" : "rgba(255,255,255,.06)";
      ctx.lineWidth = line % 4 === 0 ? 1 : 0.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  const PALETTE = ["#e2ded7", "#f5f4f0", "#787982"];
  function drawPortrait(idx, alpha, t) {
    if (alpha <= 0.001) return;
    const img = images[idx];
    if (!img || !img.complete || !img.naturalWidth) return;
    const cached = portraitCache[idx] || buildPortraitCache(idx);
    if (!cached) return;
    const { dx, dy, dw, dh, underlay, dotsByColor } = cached;
    ctx.save();
    ctx.globalAlpha = alpha * 0.22;
    ctx.drawImage(underlay, dx, dy, dw, dh);
    const tPhase = t * 0.0015;
    for (let c = 0; c < 3; c++) {
      const list = dotsByColor[c];
      if (!list.length) continue;
      ctx.fillStyle = PALETTE[c];
      for (let i = 0, n = list.length; i < n; i++) {
        const d = list[i];
        const shimmer = 0.84 + 0.16 * Math.sin(tPhase + d.phase);
        ctx.globalAlpha = alpha * d.visibility * shimmer;
        const r = d.radius;
        ctx.fillRect(d.px - r, d.py - r, r * 2, r * 2);
      }
    }
    // Sparse moving particles around the silhouette, not over the face.
    ctx.globalAlpha = alpha * 0.35;
    for (let i = 0; i < 110; i++) {
      const seed = i * 91.7;
      const px = dx + ((Math.sin(seed) * 0.5 + 0.5) * dw);
      const py = dy + ((Math.cos(seed * 1.7 + t * 0.0002) * 0.5 + 0.5) * dh);
      if (px > dx + dw * 0.18 && px < dx + dw * 0.82 && py < dy + dh * 0.72) continue;
      ctx.fillStyle = i % 5 === 0 ? "#f0eee9" : "#787982";
      ctx.fillRect(px, py, 1, 1);
    }
    ctx.restore();
  }

  let lastSyncedPerson = -1;
  function syncTeamUI(personIdx) {
    if (personIdx === lastSyncedPerson) return;
    lastSyncedPerson = personIdx;
    people.forEach((el, i) => {
      const active = i === personIdx;
      el.style.opacity = active ? "1" : "0";
      el.style.transform = active ? "translateY(0)" : "translateY(14px)";
    });
    if (counter) counter.textContent = `0${personIdx + 1} — 0${count}`;
    if (progressBar) progressBar.style.width = `${(personIdx / Math.max(1, count - 1)) * 100}%`;
    dots.forEach((dot, i) => {
      const active = i === personIdx;
      dot.classList.toggle("is-active", active);
      if (active) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
  }

  let teamVisible = false;
  function render(now = performance.now(), force = false) {
    if (!ctx || (!teamVisible && !force)) return;
    drawDigitalBackground(now);
    const mix = Math.max(0, Math.min(1, state.mix));
    if (mix < 0.999 && state.from !== state.to) {
      drawPortrait(state.from, 1 - mix, now);
      drawPortrait(state.to, mix, now);
    } else {
      drawPortrait(state.to, 1, now);
    }
    syncTeamUI(targetPerson);
    if (!reduced && teamVisible && !raf) {
      raf = requestAnimationFrame(loop);
    }
  }

  function loop(now) {
    raf = 0;
    if (!teamVisible) return;
    if (now - lastT >= (IS_LOW_END ? 34 : 28)) {
      lastT = now;
      render(now);
    }
    if (!reduced && teamVisible && !raf) {
      raf = requestAnimationFrame(loop);
    }
  }

  const scheduleIdleCache = (idx) => {
    const run = () => {
      if (!portraitCache[idx] && images[idx] && images[idx].complete && images[idx].naturalWidth && w > 0 && h > 0) {
        buildPortraitCache(idx);
      }
    };
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(run, { timeout: 2000 });
    } else {
      setTimeout(run, 300);
    }
  };

  if ("IntersectionObserver" in window) {
    const teamIO = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        teamVisible = e.isIntersecting;
        if (teamVisible) {
          render(performance.now(), true);
          if (!reduced && !raf) raf = requestAnimationFrame(loop);
        } else if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      });
    }, { rootMargin: "160px 0px" });
    teamIO.observe(section);
  } else {
    teamVisible = true;
  }

  images.forEach((img, idx) => {
    img.onload = () => {
      if (teamVisible && idx === targetPerson) {
        buildPortraitCache(idx);
        render(performance.now(), true);
      } else if (idx === 0) {
        scheduleIdleCache(0);
      }
    };
    img.onerror = () => { section.classList.add("team-static"); };
  });
  resize();
  window.addEventListener("resize", resize, { passive: true });
  if (teamVisible) render(performance.now(), true);
  else syncTeamUI(targetPerson);

  function goToPerson(index) {
    const nextIndex = ((index % count) + count) % count;
    const prevTarget = targetPerson;
    targetPerson = nextIndex;
    // Immediately update the name, counter, progress bar, and active dot on the exact click event
    syncTeamUI(targetPerson);

    if (activeTween) {
      activeTween.kill();
      activeTween = null;
    }

    // Show the new founder's portrait immediately on click, with a fast, non-blocking settle
    state.from = prevTarget;
    state.to = nextIndex;
    if (window.gsap && !reduced && prevTarget !== nextIndex) {
      state.mix = 0.68; // Jump 68% into the new portrait on frame 0 so the picture visibly switches immediately on every click
      render(performance.now(), true);
      activeTween = gsap.to(state, {
        mix: 1,
        duration: 0.14,
        ease: "power2.out",
        overwrite: true,
        onUpdate: () => render(performance.now(), true),
        onComplete: () => {
          state.from = nextIndex;
          state.mix = 1;
          activeTween = null;
          render(performance.now(), true);
        },
      });
      return;
    }
    state.from = nextIndex;
    state.to = nextIndex;
    state.mix = 1;
    render(performance.now(), true);
  }

  if (nextButton) {
    nextButton.addEventListener("click", (e) => {
      e.preventDefault();
      goToPerson((targetPerson + 1) % count);
    });
  }
  if (prevButton) {
    prevButton.addEventListener("click", (e) => {
      e.preventDefault();
      goToPerson((targetPerson + count - 1) % count);
    });
  }
  dots.forEach((dot) => {
    dot.addEventListener("click", (e) => {
      e.preventDefault();
      goToPerson(Number(dot.dataset.teamGo) || 0);
    });
  });

  if (!reduced && window.gsap && window.ScrollTrigger) {
    const q = (s) => section.querySelectorAll(s);
    gsap.timeline({
      defaults: { ease: "none" },
      scrollTrigger: { trigger: section, start: "top 90%", end: "top 20%", scrub: 0.6, invalidateOnRefresh: true },
    })
      .fromTo(q(".team-visual"), { opacity: 0, scale: 1.06 }, { opacity: 1, scale: 1 }, 0)
      .fromTo(q(".team-copy"), { opacity: 0, y: 36 }, { opacity: 1, y: 0 }, 0.12)
      .fromTo(q(".team-copy h2"), { clipPath: "inset(-10% -10% -10% 100%)" }, { clipPath: "inset(-10% -10% -10% -10%)" }, 0.12)
      .fromTo(q(".team-topline, .team-bottomline, .team-prev, .team-next, .team-description"), { opacity: 0 }, { opacity: 1 }, 0.5);
  }
}

