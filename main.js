import {
  IS_MOBILE,
  IS_LOW_END,
  REDUCED_MOTION,
  isMobileAddressBarJitter,
  playClickSound,
  lenis,
  isNavScrollActive,
  setNavScrollActive,
} from './src/env.js';
import { WORK_GL_CONFIG, createWorkGL, buildTitleReels } from './src/work-gl.js';
import { initModals } from './src/modals.js';
import { initTeamExperience } from './src/team.js';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });


/* ---------- frame sequence ---------- */
const TOTAL = 153;
const FRAME_STEP = IS_MOBILE ? 2 : 1;
const cv = document.getElementById("cv"), ctx = cv.getContext("2d", { alpha: false });
const frames = new Array(TOTAL);
const inflight = new Array(TOTAL);
const decoded = new Uint8Array(TOTAL);
const decodingPromises = new Array(TOTAL);
let current = 0, loaded = 0, lastPainted = null;
let drawGeom = null, lastSrcW = 0, lastSrcH = 0;
let lastCvWinW = 0, lastCvWinH = 0;

const src = (i) => `frames/f${String(i + 1).padStart(4, "0")}.webp?v=8`;

const decodeFrame = (i) => {
  if (i < 0 || i >= TOTAL) return Promise.resolve();
  if (decoded[i]) return Promise.resolve();
  const im = frames[i];
  if (!im) return Promise.resolve();
  if (decodingPromises[i]) return decodingPromises[i];
  if (typeof im.decode === "function") {
    decodingPromises[i] = im.decode().then(
      () => { decoded[i] = 1; decodingPromises[i] = null; },
      () => { decoded[i] = 1; decodingPromises[i] = null; }
    );
    return decodingPromises[i];
  }
  decoded[i] = 1;
  return Promise.resolve();
};

const loadFrame = (i, decodeNow = false) => {
  if (i < 0 || i >= TOTAL) return Promise.resolve();
  if (frames[i]) return decodeNow ? decodeFrame(i) : Promise.resolve();
  if (inflight[i]) return decodeNow ? inflight[i].then(() => decodeFrame(i)) : inflight[i];
  inflight[i] = new Promise((res) => {
    const im = new Image();
    im.decoding = "async";
    im.onload = () => {
      frames[i] = im;
      loaded++;
      if (decodeNow) {
        decodeFrame(i).then(res);
      } else {
        decodeFrame(i);
        res();
      }
    };
    im.onerror = () => res();
    im.src = src(i);
  });
  return inflight[i];
};

// Warm and pre-decode a sliding lookahead window around the playhead so ctx.drawImage never blocks on synchronous WebP decode
let lastWarmIdx = -999;
function warmLookahead(idx) {
  if (Math.abs(idx - lastWarmIdx) < (IS_MOBILE ? 4 : 3)) return;
  lastWarmIdx = idx;
  const span = IS_MOBILE ? 16 : 30;
  const end = Math.min(TOTAL - 1, idx + span);
  for (let k = idx; k <= end; k += FRAME_STEP) {
    if (!frames[k]) {
      loadFrame(k, true);
    } else if (!decoded[k]) {
      decodeFrame(k);
    }
  }
}

function computeDrawGeom(srcW, srcH) {
  const sw = srcW, sh = srcH;
  const sx = 0, sy = 0;
  const s = Math.max(cv.width / sw, cv.height / sh);
  const w = sw * s, h = sh * s;
  drawGeom = { sx, sy, sw, sh, dx: (cv.width - w) * 0.5, dy: (cv.height - h) * 0.5, dw: w, dh: h };
  lastSrcW = srcW;
  lastSrcH = srcH;
}

function size(force) {
  // Ignore mobile browser address-bar height-only resize jitter while scrolling
  if (force !== true && isMobileAddressBarJitter(lastCvWinW, lastCvWinH)) {
    return;
  }
  lastCvWinW = innerWidth;
  lastCvWinH = innerHeight;
  // Cap backing-store resolution (854x480 on mobile, 1651x928 on desktop) so GPU blit takes <0.25ms
  const dpr = Math.min(devicePixelRatio || 1, IS_MOBILE ? 1.0 : 1.25);
  const targetW = Math.round(innerWidth * dpr);
  const targetH = Math.round(innerHeight * dpr);
  const maxW = IS_MOBILE ? 854 : 1651;
  const maxH = IS_MOBILE ? 480 : 928;
  const scaleCap = Math.min(1, maxW / Math.max(1, targetW), maxH / Math.max(1, targetH));
  cv.width = Math.max(1, Math.round(targetW * scaleCap));
  cv.height = Math.max(1, Math.round(targetH * scaleCap));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "low";
  drawGeom = null;
  lastPainted = null;
  draw(current);
}

function draw(f) {
  const rawIdx = Math.min(TOTAL - 1, Math.max(0, Math.round(f)));
  const idx = IS_MOBILE ? Math.min(TOTAL - 1, Math.round(rawIdx / FRAME_STEP) * FRAME_STEP) : rawIdx;
  warmLookahead(idx);
  let A = frames[idx];
  if (!A) {
    for (let d = 1; d < TOTAL; d++) {
      if (idx - d >= 0 && frames[idx - d]) { A = frames[idx - d]; break; }
      if (idx + d < TOTAL && frames[idx + d]) { A = frames[idx + d]; break; }
    }
  }
  if (!A || A === lastPainted) return;
  lastPainted = A;
  if (!drawGeom || A.width !== lastSrcW || A.height !== lastSrcH) {
    computeDrawGeom(A.width, A.height);
  }
  const g = drawGeom;
  ctx.drawImage(A, g.sx, g.sy, g.sw, g.sh, g.dx, g.dy, g.dw, g.dh);
}
addEventListener("resize", () => size(false), { passive: true });

/* ---------- studio palette (warm ivory / architectural neutral) ---------- */
const stops = [
  [0.0, [234, 228, 216]],
  [0.5, [226, 220, 208]],
  [1.0, [234, 228, 216]],
];
function accent(p) {
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i][0]) {
      const [p0, c0] = stops[i - 1], [p1, c1] = stops[i];
      const t = (p - p0) / (p1 - p0 || 1);
      return c0.map((v, k) => Math.round(v + (c1[k] - v) * t));
    }
  }
  return stops[stops.length - 1][1];
}

/* ---------- scroll story ---------- */
const beats = [...document.querySelectorAll(".beat")].map((el) => ({
  el,
  a: +el.dataset.in,
  o: +el.dataset.out,
  fi: +(el.dataset.fadeIn || 0.035),
  fo: +(el.dataset.fadeOut || 0.035),
  still: el.dataset.still === "1",
  under: el.dataset.under === "1",
  lastV: -1,
  lastPE: "",
}));
const bar = document.getElementById("bar");
const clamp = (v) => Math.min(1, Math.max(0, v));
const state = { f: 0 };
const VIDEO_FADE_START_P = 0.68;
const VIDEO_END_P = 0.89;
const smoothstep = (t) => t * t * (3 - 2 * t);
let lastCvOpacity = "";

function update(p) {
  if (bar) bar.style.transform = `scaleX(${p.toFixed(4)})`;
  const fadeT = clamp((p - VIDEO_FADE_START_P) / (VIDEO_END_P - VIDEO_FADE_START_P));
  const cvOpacity = 1 - smoothstep(fadeT);
  const cvOpacityStr = cvOpacity.toFixed(4);
  if (cvOpacityStr !== lastCvOpacity) {
    lastCvOpacity = cvOpacityStr;
    cv.style.opacity = cvOpacityStr;
  }
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const fadeIn = b.a === 0 ? 1 : smoothstep(clamp((p - b.a) / b.fi));
    const fadeOut = smoothstep(clamp((b.o - p) / b.fo));
    const v = fadeIn * fadeOut;
    if (Math.abs(v - b.lastV) > 0.0005) {
      b.lastV = v;
      b.el.style.opacity = v.toFixed(4);
      if (b.still) {
        b.el.style.transform = "translate3d(0,0,0) scale(1)";
      } else {
        b.el.style.transform = `translate3d(0,${((1 - v) * 40).toFixed(2)}px,0) scale(${(0.96 + 0.04 * v).toFixed(4)})`;
      }
    }
    const pe = v > 0.6 ? "auto" : "none";
    if (pe !== b.lastPE) {
      b.lastPE = pe;
      b.el.style.pointerEvents = pe;
    }
  }
}

let maxContiguous = 0;
function updateContiguous() {
  while (maxContiguous < TOTAL && frames[maxContiguous]) maxContiguous++;
}

function initStory() {
  const c = accent(0);
  document.documentElement.style.setProperty("--accent", `rgb(${c})`);
  gsap.to(state, {
    f: TOTAL - 1, ease: "none",
    scrollTrigger: { trigger: "#story", start: "top top", end: "bottom bottom", scrub: true,
      onUpdate: (s) => {
        const videoProg = Math.min(1, Math.max(0, s.progress / VIDEO_END_P));
        current = videoProg * (TOTAL - 1);
        state.f = current;
        draw(current);
        update(s.progress);
      } },
  });
  update(0);

  initWork();
  initWorkInteractions();
  initTeamExperience();

  /* reveals */
  gsap.utils.toArray(".services li, footer > *").forEach((el) =>
    gsap.from(el, { y: 50, opacity: 0, duration: 1, ease: "power3.out",
      scrollTrigger: { trigger: el, start: "top 90%" } })
  );
}

/* ---------- featured work: WebGL card mesh renderer ----------
   One shared transparent canvas draws the six project cards as subdivided quads.
   The vertex shader bends the mesh from scroll velocity, so the image texture itself
   is sheared/bowed (not just clipped). The fragment shader does the rounded corners,
   the bottom-up bloom mask, cover-fit crop, parallax, zoom and directional motion blur.
   It owns no ticker: initWork() adds one callback to the existing gsap.ticker.
   Until a card's texture is uploaded AND a probe render succeeds, its DOM image stays
   visible; on any failure (no WebGL2, context loss, slow device) cards fall back to the
   original DOM images. */

/* ---------- featured work: editorial grid + organic section lines ----------
   One system, built inside gsap.matchMedia so breakpoint / reduced-motion changes
   revert every tween, ScrollTrigger and listener it created. It reuses the Lenis
   instance, ScrollTrigger and the single gsap.ticker above (one extra ticker callback,
   added and removed with the matchMedia context). */
function initWork() {
  const mainEl = document.getElementById("top");
  const work = document.getElementById("work"), services = document.getElementById("services"),
    team = document.getElementById("team"),
    contact = document.getElementById("contact");
  const svgA = document.getElementById("line-a");
  if (!work || !services || !team || !svgA) return;
  const head = work.querySelector(".work-head"), title = work.querySelector(".work-title");
  const wiWords = gsap.utils.toArray(".wi", title), side = gsap.utils.toArray(".work-intro, .work-caps li", head);
  const projs = gsap.utils.toArray("#work .proj");
  const grid = work.querySelector(".work-grid");
  const glCanvas = document.getElementById("work-gl");
  const abs = (el) => el.getBoundingClientRect().top + window.scrollY;

  const GLYPHS = "+I/F4_<L8X#@7%09ZKW3=";

  // Split heading words into per-character overflow masks (.h-char > .h-glyph)
  const headGlyphs = [];
  wiWords.forEach((wordEl) => {
    const txt = wordEl.textContent || "";
    wordEl.textContent = "";
    [...txt].forEach((ch) => {
      const wrap = document.createElement("span");
      wrap.className = "h-char";
      const g = document.createElement("span");
      g.className = "h-glyph";
      g.textContent = ch;
      wrap.appendChild(g);
      wordEl.appendChild(wrap);
      headGlyphs.push(g);
    });
  });

  // Per-project parts + title reels (real letters only)
  const projMeta = projs.map((p, idx) => {
    const mediaWrap = p.querySelector(".mediaWrap");
    const media = p.querySelector(".media");
    const inner = p.querySelector(".inner");
    const zoom = p.querySelector(".zoom");
    const img = p.querySelector(".zoom img");
    const cap = p.querySelector(".cap");
    const numEl = p.querySelector(".cap-top .n");
    const catEl = p.querySelector(".cap-top .cat");
    const titleEl = p.querySelector(".cap .t");
    const descEl = p.querySelector(".cap .desc");
    const linksEl = p.querySelector(".cap .links");

    const rawTitle = (titleEl && (titleEl.dataset.title || titleEl.childNodes[0]?.nodeValue || titleEl.textContent))
      .replace(/\s*\(opens in a new tab\)\s*/i, "")
      .trim();
    const srEl = titleEl ? titleEl.querySelector(".sr") : null;
    const catFull = catEl ? (catEl.dataset.cat || catEl.textContent).trim() : "";

    let drums = [], count = 1;
    if (titleEl) {
      titleEl.textContent = "";
      ({ drums, count } = buildTitleReels(titleEl, rawTitle));
      const srTitle = document.createElement("span");
      srTitle.className = "sr";
      srTitle.textContent = rawTitle + (srEl ? " " + srEl.textContent : "");
      titleEl.appendChild(srTitle);
    }

    return {
      p, idx, mediaWrap, media, inner, zoom, img, cap, numEl, catEl, catFull,
      titleEl, rawTitle, drums, count, descEl, linksEl,
      st: { reveal: 0, zoom: 1.18, par: -3.5 }, // shared by the DOM fallback and the WebGL renderer
      hv: { v: 0 }, glReady: false, hovered: false,
    };
  });

  // Format Category text with deterministic Lusion-style leading-edge glyph scramble (+I/F4_<L8X)
  const formatCategory = (full, prog, seed) => {
    if (prog <= 0.01) return "";
    if (prog >= 0.99) return full;
    const len = full.length;
    const locked = Math.floor(prog * len);
    const tailLen = Math.min(4, len - locked);
    let out = full.slice(0, locked);
    const step = Math.floor(prog * 28);
    for (let j = 0; j < tailLen; j++) {
      const c = full[locked + j];
      if (c === " ") {
        out += " ";
      } else {
        out += GLYPHS[(seed * 11 + locked * 7 + j * 13 + step * 5) % GLYPHS.length];
      }
    }
    return out;
  };

  // Dense, symmetrical harmonic S-curves across the entire vertical height of the site
  const buildWaypoints = (mobile, H) => {
    const targetHalfWave = mobile ? 310 : 370;
    const halfWaves = Math.max(8, Math.round(H / targetHalfWave));
    const stepY = H / halfWaves;
    const pts = [];
    for (let i = 0; i <= halfWaves; i++) {
      const y = i * stepY;
      let x;
      if (i === 0) {
        x = mobile ? 1.06 : 1.04;
      } else if (i === halfWaves) {
        x = i % 2 === 1 ? (mobile ? -0.06 : -0.04) : (mobile ? 1.06 : 1.04);
      } else {
        const side = i % 2 === 1 ? -1 : 1;
        const amp = (mobile ? 0.41 : 0.40) + 0.035 * Math.sin(i * 0.85);
        x = 0.5 + side * amp;
      }
      pts.push([x, y]);
    }
    return pts;
  };
  // Exact vertical-tangent symmetric S-curve cubic Beziers between crests for clean architectural geometry
  const spline = (pts, W) => {
    const P = pts.map(([x, y]) => [x * W, y]);
    if (P.length < 2) return "";
    const f = (n) => n.toFixed(1);
    const k = 0.46;
    let d = `M${f(P[0][0])},${f(P[0][1])}`;
    for (let i = 0; i < P.length - 1; i++) {
      const [x0, y0] = P[i];
      const [x1, y1] = P[i + 1];
      const dy = y1 - y0;
      d += ` C${f(x0)},${f(y0 + dy * k)} ${f(x1)},${f(y1 - dy * k)} ${f(x1)},${f(y1)}`;
    }
    return d;
  };
  const place = (svg, W, H, pts, sw) => {
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.width = W + "px"; svg.style.height = H + "px";
    const d = spline(pts, W);
    const grads = svg.querySelectorAll("linearGradient");
    grads.forEach((g) => g.setAttribute("y2", H));
    const paths = [...svg.querySelectorAll("path")];
    const mainPath = svg.querySelector(".swoosh-main") || paths[0];
    const widths = new Map([
      ["swoosh-aura", Math.round(sw * 2.1)],
      ["swoosh-main", sw],
    ]);
    paths.forEach((p) => {
      p.setAttribute("d", d);
      const cls = [...p.classList].find((c) => widths.has(c));
      p.style.strokeWidth = (cls ? widths.get(cls) : sw) + "px";
    });
    const L = Math.ceil(mainPath.getTotalLength()) + 2;
    paths.forEach((p) => { p.style.strokeDasharray = `${L} ${L}`; });
    const N = 320;
    const ys = new Float64Array(N + 1);
    const lens = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const s = (i / N) * L;
      const pt = mainPath.getPointAtLength(Math.min(L - 2, s));
      ys[i] = i === 0 ? Math.max(0, pt.y) : Math.max(ys[i - 1], pt.y);
      lens[i] = s;
    }
    return { path: mainPath, paths, L, H, ys, lens };
  };
  const lookupLen = (data, targetY) => {
    const { ys, lens, L } = data;
    const n = ys.length - 1;
    if (targetY <= ys[0]) return 0;
    if (targetY >= ys[n]) return L;
    let lo = 0, hi = n;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (ys[mid] <= targetY) lo = mid; else hi = mid;
    }
    const span = ys[hi] - ys[lo];
    const t = span > 0.001 ? (targetY - ys[lo]) / span : 0;
    return lens[lo] + (lens[hi] - lens[lo]) * t;
  };
  const setRibbonOffset = (data, offset) => {
    if (!data) return;
    const val = typeof offset === "number" ? offset.toFixed(1) : offset;
    data.paths.forEach((p) => { p.style.strokeDashoffset = val; });
  };

  // DOM (original-image) presentation of the bloom state. Used until WebGL has taken a card over, and as the fallback.
  let animating = false;
  const applyDom = (m) => {
    if (!animating || m.glReady) return;
    if (!m._rad) m._rad = parseFloat(getComputedStyle(m.media).borderRadius) || WORK_GL_CONFIG.defaultRadius;
    const rad = m._rad;
    const z = m.st.zoom * (1 + WORK_GL_CONFIG.hoverZoom * (m.hv ? m.hv.v : 0));
    m.media.style.clipPath = `inset(${((1 - m.st.reveal) * 100).toFixed(2)}% 0% 0% 0% round ${rad}px)`;
    m.zoom.style.transform = `scale(${z.toFixed(4)})`;
    m.inner.style.transform = `translate3d(0,${m.st.par.toFixed(3)}%,0)`;
  };
  const clearDom = (m) => { m.media.style.clipPath = ""; m.zoom.style.transform = ""; m.inner.style.transform = ""; };

  const hasGL2 = (() => {
    try { return !!(glCanvas && window.WebGL2RenderingContext && glCanvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })); }
    catch (_) { return false; }
  })();
  const renderer = hasGL2 ? createWorkGL(glCanvas, (s) => {
    work.dataset.gl = s;
    work.classList.toggle("gl-on", s === "on");
  }) : null;
  if (!hasGL2) {
    work.dataset.gl = "fallback";
  }
  work._glRenderer = renderer;
  if (renderer) {
    renderer.setCards(projMeta.map((m) => ({
      title: m.rawTitle, card: m.p, wrap: m.media, img: m.img, st: m.st, hv: m.hv,
      onReady: (v) => { m.glReady = v; m.p.classList.toggle("gl-ready", v); v ? clearDom(m) : applyDom(m); },
    })));
  }
  const sync = (m) => { applyDom(m); renderer && renderer.markDirty(); };

  const mm = gsap.matchMedia();
  mm.add({ any: "(min-width: 1px)", calm: "(prefers-reduced-motion: reduce)", mobile: "(max-width: 700px)", coarse: "(pointer: coarse)" }, (c) => {
    const { calm, mobile, coarse } = c.conditions;
    let A;
    const lineProxy = { p: 0 };

    const layout = () => {
      const W = document.documentElement.clientWidth;
      const sw = Math.round(Math.max(16, Math.min(48, W * (mobile ? 0.036 : 0.028))));
      const aTop = abs(services);
      const endEl = contact || team;
      const aEnd = abs(endEl) + endEl.offsetHeight;
      const H = Math.max(400, Math.round(aEnd - aTop));
      const mainTop = mainEl ? abs(mainEl) : 0;
      svgA.style.top = Math.round(aTop - mainTop) + "px";
      const pts = buildWaypoints(mobile, H);
      A = place(svgA, W, H, pts, sw);
      const maskEl = svgA.querySelector("#mLineATeam");
      const maskBg = svgA.querySelector("#mLineABg");
      const maskCut = svgA.querySelector("#mLineACut");
      if (maskEl) {
        maskEl.setAttribute("width", String(W));
        maskEl.setAttribute("height", String(H));
      }
      if (maskBg) {
        maskBg.setAttribute("width", String(W));
        maskBg.setAttribute("height", String(H));
      }
      if (maskCut && team) {
        const teamEl = document.getElementById("team-canvas") || team;
        const teamSmall = window.matchMedia("(max-width: 760px)").matches;
        const teamW = teamEl.clientWidth || W;
        const teamH = teamEl.clientHeight || team.offsetHeight || window.innerHeight;
        const teamTopInSvg = abs(teamEl) - aTop;
        const targetW = Math.min(teamW * (teamSmall ? 0.88 : 0.62), teamSmall ? 520 : 790);
        const targetH = teamH * (teamSmall ? 0.65 : 0.82);
        maskCut.setAttribute("cx", (teamW * (teamSmall ? 0.5 : 0.52)).toFixed(1));
        maskCut.setAttribute("cy", (teamTopInSvg + teamH * 0.48).toFixed(1));
        maskCut.setAttribute("rx", (targetW * 0.58).toFixed(1));
        maskCut.setAttribute("ry", (targetH * 0.60).toFixed(1));
      }
      if (calm) {
        setRibbonOffset(A, 0);
      } else {
        const drawn = lookupLen(A, lineProxy.p * A.H);
        setRibbonOffset(A, A.L - drawn);
      }
    };
    layout();
    ScrollTrigger.addEventListener("refreshInit", layout);
    const glLayout = () => renderer && renderer.layout();
    ScrollTrigger.addEventListener("refresh", glLayout);
    grid && grid.addEventListener("transitionend", glLayout);
    const ro = "ResizeObserver" in window && grid ? new ResizeObserver(() => glLayout()) : null;
    if (ro) ro.observe(grid);

    if (calm) {
      animating = false;
      renderer && renderer.disable();
      setRibbonOffset(A, 0);
      projMeta.forEach((m) => {
        const { drums, catEl, catFull } = m;
        clearDom(m);
        if (catEl) catEl.textContent = catFull;
        drums.forEach(({ drum }) => gsap.set(drum, { yPercent: 0 })); // final letters showing
      });
      return () => {
        ScrollTrigger.removeEventListener("refreshInit", layout);
        ScrollTrigger.removeEventListener("refresh", glLayout);
        grid && grid.removeEventListener("transitionend", glLayout);
        ro && ro.disconnect();
      };
    }

    animating = true;
    projMeta.forEach((m) => { m.st.reveal = 0; m.st.zoom = 1.18; m.st.par = -3.5; m.hv.v = 0; applyDom(m); });

    // 1. Continuous seamless ribbon: smoothly tracks scroll from Services down to Footer
    gsap.fromTo(lineProxy, { p: 0 }, {
      p: 1, ease: "none",
      scrollTrigger: { trigger: svgA, start: "top 82%", end: "bottom bottom", scrub: 0.75, invalidateOnRefresh: true },
      onUpdate: () => {
        if (!A) return;
        const drawn = lookupLen(A, lineProxy.p * A.H);
        setRibbonOffset(A, A.L - drawn);
      },
    });

    // 2. Featured Work heading: per-character overflow-masked wave reveal + coordinated side paragraph & capabilities
    gsap.set(headGlyphs, { yPercent: 115, rotateZ: 4, transformOrigin: "0% 100%" });
    gsap.set(side, { y: 22, opacity: 0 });
    gsap.timeline({
      defaults: { ease: "power3.out" },
      scrollTrigger: { trigger: head, start: "top 92%", end: "top 42%", scrub: 0.65, invalidateOnRefresh: true },
    })
      .to(headGlyphs, { yPercent: 0, rotateZ: 0, duration: 0.65, stagger: 0.028, ease: "power3.out" }, 0)
      .to(side, { y: 0, opacity: 1, duration: 0.48, stagger: 0.055, ease: "power3.out" }, 0.28);

    // 3. Projects: time-based bottom-up bloom on view (top 88%) -> scale settle -> caption & title reel after ~40% revealed
    projMeta.forEach((item, i) => {
      const { p, numEl, catEl, catFull, drums, count, descEl, linksEl, st } = item;
      const right = !mobile && i % 2 === 1;
      const rowDelay = right ? 0.08 : 0;
      const capStart = rowDelay + 0.44; // ~40% of 1.1s bloom

      if (numEl) gsap.set(numEl, { yPercent: 110, opacity: 0 });
      if (descEl) gsap.set(descEl, { y: 16, opacity: 0 });
      if (linksEl) gsap.set(linksEl, { y: 14, opacity: 0 });

      // Reels start fully below their clipped window (blank, like the reference)
      drums.forEach(({ drum }) => gsap.set(drum, { yPercent: 100 }));

      const catState = { p: 0 };
      if (catEl) catEl.textContent = "";

      const revealTl = gsap.timeline({
        paused: true,
        onUpdate: () => sync(item),
        onReverseComplete: () => {
          st.reveal = 0;
          st.zoom = 1.18;
          if (catEl) catEl.textContent = "";
          sync(item);
        },
      });

      // Step A: ~1.1s bottom-up bloom + 1.18 -> 1 scale settle (same state feeds the WebGL shader or the DOM fallback)
      revealTl
        .fromTo(st, { reveal: 0 }, { reveal: 1, duration: 1.1, ease: "power3.inOut", immediateRender: false }, rowDelay)
        .fromTo(st, { zoom: 1.18 }, { zoom: 1, duration: 1.15, ease: "power3.out", immediateRender: false }, rowDelay);

      // Step B: index & category decode (~40% revealed)
      if (numEl) revealTl.to(numEl, { yPercent: 0, opacity: 0.75, duration: 0.35, ease: "power2.out" }, capStart);
      if (catEl) {
        revealTl.fromTo(catState, { p: 0 }, {
          p: 1, duration: 0.5, ease: "none", immediateRender: false,
          onUpdate: () => {
            const nextTxt = formatCategory(catFull, catState.p, i + 1);
            if (nextTxt !== item._lastCat) {
              item._lastCat = nextTxt;
              catEl.textContent = nextTxt;
            }
          },
        }, capStart + 0.04);
      }

      // Step C: arcade title reel (~40% revealed)
      const TITLE = { rollIn: 0.38, hold: 0.08, rollOut: 0.42 };
      const stagger = count > 1 ? Math.max(0.02, Math.min(0.055, 0.32 / (count - 1))) : 0;
      drums.forEach(({ drum, k }) => {
        const s0 = capStart + 0.06 + k * stagger;
        revealTl
          .to(drum, { yPercent: 50, duration: TITLE.rollIn, ease: "power2.out" }, s0)
          .to(drum, { yPercent: 0, duration: TITLE.rollOut, ease: "power2.inOut" }, s0 + TITLE.rollIn + TITLE.hold);
      });

      // Step D: supporting description and links
      if (descEl) revealTl.to(descEl, { y: 0, opacity: 1, duration: 0.42, ease: "power3.out" }, capStart + 0.24);
      if (linksEl) revealTl.to(linksEl, { y: 0, opacity: 1, duration: 0.38, ease: "power3.out" }, capStart + 0.32);

      // Attach ScrollTrigger AFTER all tweens are populated on revealTl so initial in-view evaluation never runs on a 0-duration timeline
      const syncTriggerState = (self) => {
        if (self.scroll() > self.end) {
          revealTl.progress(1);
          sync(item);
        } else if (self.isActive || self.scroll() >= self.start) {
          revealTl.play();
        } else {
          revealTl.pause(0);
          st.reveal = 0;
          st.zoom = 1.18;
          sync(item);
        }
      };
      const stTrig = ScrollTrigger.create({
        trigger: p,
        start: "top 88%",
        end: "bottom top",
        onEnter: () => revealTl.play(),
        onEnterBack: () => {
          if (revealTl.progress() < 1 && !revealTl.isActive()) revealTl.play();
        },
        onLeaveBack: () => revealTl.reverse(),
        onRefresh: syncTriggerState,
      });
      syncTriggerState(stTrig);
    });

    // 4. WebGL mesh deformation: one extra callback on the existing ticker, driven by scroll velocity
    let glTick = null;
    if (renderer) {
      const small = mobile || coarse;
      const scale = Math.max(0.5, Math.min(1.2, innerWidth / 1908));
      renderer.enable({
        dpr: small ? WORK_GL_CONFIG.dprMobile : WORK_GL_CONFIG.dpr,
        mx: small ? WORK_GL_CONFIG.mxMobile : WORK_GL_CONFIG.mx,
        my: small ? WORK_GL_CONFIG.myMobile : WORK_GL_CONFIG.my,
        taps: small ? WORK_GL_CONFIG.tapsMobile : WORK_GL_CONFIG.taps,
        blurMax: (small ? WORK_GL_CONFIG.blurMaxMobile : WORK_GL_CONFIG.blurMax) * (small ? 1 : scale),
        bendScale: WORK_GL_CONFIG.bendScale,
        amp: small ? WORK_GL_CONFIG.ampMobile : WORK_GL_CONFIG.amp,
        vref: small ? WORK_GL_CONFIG.vrefMobile : WORK_GL_CONFIG.vref,
        rise: WORK_GL_CONFIG.rise,
        fall: WORK_GL_CONFIG.fall,
        maxDisp: small ? WORK_GL_CONFIG.maxDispMobile : WORK_GL_CONFIG.maxDisp,
        bloomArc: WORK_GL_CONFIG.bloomArc,
        hoverZoom: WORK_GL_CONFIG.hoverZoom,
      });
      glTick = (t, dt) => renderer.tick(t, dt);
      gsap.ticker.add(glTick);
    }

    // hover: arrow + title shift stay in CSS; the card tint, border brightening and image zoom run through the shader uniform (m.hv)
    const setHover = (proj) => projMeta.forEach((m) => {
      const on = m.p === proj;
      if (m.hovered === on) return;
      m.hovered = on;
      gsap.to(m.hv, { v: on ? 1 : 0, duration: 1.15, ease: "power3.out", onUpdate: () => sync(m) });
    });
    const onOver = (e) => setHover(e.target.closest && e.target.closest(".proj"));
    const onLeave = () => setHover(null);
    if (!coarse) {
      grid.addEventListener("pointerover", onOver);
      grid.addEventListener("pointerleave", onLeave);
      grid.addEventListener("focusin", onOver);
      grid.addEventListener("focusout", onLeave);
    }

    // Video previews play only while visible
    const vids = work.querySelectorAll("video"), vio = "IntersectionObserver" in window && vids.length
      ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const r = e.target.play(); r && r.catch && r.catch(() => {}); } else e.target.pause(); }), { threshold: 0.25 }) : null;
    vids.forEach((v) => { v.muted = true; v.loop = true; v.playsInline = true; vio && vio.observe(v); });

    return () => {
      animating = false;
      ScrollTrigger.removeEventListener("refreshInit", layout);
      ScrollTrigger.removeEventListener("refresh", glLayout);
      grid && grid.removeEventListener("transitionend", glLayout);
      ro && ro.disconnect();
      glTick && gsap.ticker.remove(glTick);
      renderer && renderer.disable();
      grid.removeEventListener("pointerover", onOver);
      grid.removeEventListener("pointerleave", onLeave);
      grid.removeEventListener("focusin", onOver);
      grid.removeEventListener("focusout", onLeave);
      vio && vio.disconnect();
      projMeta.forEach((m) => {
        const { catEl, catFull } = m;
        if (catEl) catEl.textContent = catFull;
        clearDom(m);
        m.p.classList.remove("gl-ready"); m.glReady = false; m.hovered = false;
      });
    };
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      ScrollTrigger.refresh();
      renderer && renderer.layout();
    });
  }
}

/* ---------- featured work: interactive filters, layout switcher & quick view / PDF modals ---------- */
function initWorkInteractions() {
  const work = document.getElementById("work");
  if (!work) return;

  const projs = work.querySelectorAll(".proj");
  const controlsBar = work.querySelector(".work-controls-bar");
  const tabsWrap = work.querySelector(".work-filter-tabs");
  const filterTabs = work.querySelectorAll(".filter-tab");
  const pillBg = work.querySelector(".filter-pill-bg");
  const hoverBg = work.querySelector(".filter-hover-bg");
  const viewBtns = work.querySelectorAll(".view-btn");
  const grid = work.querySelector(".work-grid");
  const countEl = document.getElementById("work-visible-count");
  const modal = document.getElementById("work-modal");

  // Sliding active pill & hover ghost pill inside .work-filter-tabs
  const movePillTo = (targetEl, tabEl, immediate = false) => {
    if (!targetEl || !tabEl || !tabsWrap) return;
    const x = tabEl.offsetLeft;
    const y = tabEl.offsetTop;
    const w = tabEl.offsetWidth;
    const h = tabEl.offsetHeight;
    if (immediate || !window.gsap) {
      gsap.set(targetEl, { x, y, width: w, height: h });
    } else {
      gsap.to(targetEl, {
        x,
        y,
        width: w,
        height: h,
        duration: 0.46,
        ease: "expo.out",
        overwrite: "auto",
      });
    }
  };

  const syncActivePill = (immediate = false) => {
    const activeTab = work.querySelector(".filter-tab.is-active") || filterTabs[0];
    if (activeTab && pillBg) {
      filterTabs.forEach((t) => t.classList.add("has-pill"));
      movePillTo(pillBg, activeTab, immediate);
    }
  };

  syncActivePill(true);
  requestAnimationFrame(() => syncActivePill(true));
  window.addEventListener("resize", () => syncActivePill(true), { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => syncActivePill(true));
  }
  if (window.ScrollTrigger) {
    window.ScrollTrigger.addEventListener("refresh", () => syncActivePill(true));
  }

  // Entrance reveal on .work-controls-bar (no vertical shift on filterTabs so "All Works" stays strictly inside the bar)
  if (controlsBar && window.gsap && window.ScrollTrigger && !REDUCED_MOTION) {
    gsap.fromTo(
      controlsBar,
      { y: 18, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 0.7,
        ease: "power3.out",
        onComplete: () => syncActivePill(true),
        scrollTrigger: {
          trigger: controlsBar,
          start: "top 92%",
          toggleActions: "play none none reverse",
        },
      }
    );
  }

  // Hover ghost pill on filter tabs (strictly contained, zero x/y drift)
  filterTabs.forEach((tab) => {
    tab.addEventListener("pointerenter", () => {
      if (hoverBg) {
        movePillTo(hoverBg, tab, hoverBg.style.opacity === "0" || !hoverBg.style.opacity);
        gsap.to(hoverBg, { opacity: 1, duration: 0.2, ease: "power2.out" });
      }
    });
  });

  if (tabsWrap && hoverBg) {
    tabsWrap.addEventListener("pointerleave", () => {
      gsap.to(hoverBg, { opacity: 0, duration: 0.22, ease: "power2.out" });
    });
  }

  // Category Filtering (no transform on .proj.card so WebGL rects stay 100% synced)
  let activeFilter = "all";
  const tabArray = Array.from(filterTabs);
  filterTabs.forEach((tab, idx) => {
    tab.addEventListener("keydown", (e) => {
      let nextIdx = -1;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabArray.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabArray.length) % tabArray.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = tabArray.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        tabArray[nextIdx].focus();
        tabArray[nextIdx].click();
      }
    });
    tab.addEventListener("click", () => {
      const f = tab.dataset.filter || "all";
      if (f === activeFilter) return;
      activeFilter = f;
      playClickSound();

      filterTabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });

      syncActivePill(false);
      const badge = tab.querySelector(".tab-badge");
      if (badge && window.gsap) {
        gsap.fromTo(badge, { scale: 0.85 }, { scale: 1, duration: 0.34, ease: "back.out(2)" });
      }

      const matchedCards = [];
      projs.forEach((p) => {
        const cat = p.dataset.category || "";
        const matches = activeFilter === "all" || cat.includes(activeFilter);
        p.classList.toggle("is-filtered-out", !matches);
        if (matches) matchedCards.push(p);
      });

      if (countEl) {
        if (window.gsap) {
          gsap.fromTo(
            countEl,
            { y: -6, opacity: 0, scale: 0.88 },
            {
              y: 0,
              opacity: 1,
              scale: 1,
              duration: 0.3,
              ease: "back.out(2)",
              onStart: () => {
                countEl.textContent = matchedCards.length;
              },
            }
          );
        } else {
          countEl.textContent = matchedCards.length;
        }
      }

      if (window.ScrollTrigger) window.ScrollTrigger.refresh();
      if (work._glRenderer) {
        work._glRenderer.layout();
        requestAnimationFrame(() => work._glRenderer && work._glRenderer.layout());
      }
    });
  });

  // Layout View Switcher (Bento Grid vs Expanded Showcase)
  viewBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.view;
      playClickSound();
      viewBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
      if (grid) {
        grid.classList.toggle("is-showcase-view", v === "showcase");
      }
      if (window.ScrollTrigger) window.ScrollTrigger.refresh();
      if (work._glRenderer) {
        work._glRenderer.layout();
        requestAnimationFrame(() => work._glRenderer && work._glRenderer.layout());
      }
    });
  });


  initModals({ projs, modal });

  // Interactive glossy CLIENTS reflection & Brands section reveal
  const clientsWrap = document.getElementById("clients-word-wrap");
  const clientsWord = clientsWrap ? clientsWrap.querySelector(".clients-word") : null;
  if (clientsWrap && clientsWord) {
    let sheenTween = null;
    let cachedRect = null;
    let pointerRaf = 0;
    let lastPx = 0, lastPy = 0;
    const measureClientsRect = () => { cachedRect = clientsWord.getBoundingClientRect(); };
    window.addEventListener("resize", () => { cachedRect = null; }, { passive: true });

    clientsWrap.addEventListener("pointerenter", () => {
      clientsWrap.classList.add("is-hovered");
      measureClientsRect();
      if (window.gsap && !IS_LOW_END) {
        if (sheenTween) sheenTween.kill();
        const stateObj = { s: 10 };
        sheenTween = gsap.to(stateObj, {
          s: 90,
          duration: 1.35,
          ease: "power2.inOut",
          onUpdate: () => {
            clientsWord.style.setProperty("--sheen", `${stateObj.s.toFixed(1)}%`);
          },
        });
      }
    });

    clientsWrap.addEventListener("pointermove", (e) => {
      lastPx = e.clientX;
      lastPy = e.clientY;
      if (pointerRaf) return;
      pointerRaf = requestAnimationFrame(() => {
        pointerRaf = 0;
        if (!cachedRect) measureClientsRect();
        const r = cachedRect;
        const cx = ((lastPx - r.left) / Math.max(1, r.width)) * 100;
        const cy = ((lastPy - r.top) / Math.max(1, r.height)) * 100;
        clientsWord.style.setProperty("--cx", `${cx.toFixed(1)}%`);
        clientsWord.style.setProperty("--cy", `${cy.toFixed(1)}%`);
        clientsWord.style.setProperty("--sheen", `${cx.toFixed(1)}%`);
      });
    }, { passive: true });

    clientsWrap.addEventListener("pointerleave", () => {
      clientsWrap.classList.remove("is-hovered");
      if (pointerRaf) {
        cancelAnimationFrame(pointerRaf);
        pointerRaf = 0;
      }
    });
  }

  // Pause offscreen marquees & pre-decode brand logos before #brands enters viewport
  if ("IntersectionObserver" in window) {
    const marqueeTargets = document.querySelectorAll(".work-ticker, .brands-track");
    if (marqueeTargets.length) {
      const marqueeIO = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          entry.target.classList.toggle("is-paused", !entry.isIntersecting);
        });
      }, { rootMargin: "250px 0px" });
      marqueeTargets.forEach((el) => marqueeIO.observe(el));
    }

    const brandsEl = document.getElementById("brands");
    if (brandsEl) {
      const brandsWarmIO = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        brandsWarmIO.disconnect();
        const imgs = Array.from(brandsEl.querySelectorAll(".brand-item img")).slice(0, 4);
        imgs.forEach((img) => {
          img.loading = "eager";
          if (typeof img.decode === "function") img.decode().catch(() => {});
        });
      }, { rootMargin: "700px 0px" });
      brandsWarmIO.observe(brandsEl);
    }
  }

  const brandsSection = document.getElementById("brands");
  if (brandsSection && window.gsap && window.ScrollTrigger && !REDUCED_MOTION) {
    const bHead = brandsSection.querySelectorAll(".brands-title, .brands-sub");
    const bRows = brandsSection.querySelectorAll(".brands-row");
    gsap.fromTo(
      bHead,
      { y: 32, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 0.85,
        stagger: 0.12,
        ease: "power3.out",
        scrollTrigger: { trigger: brandsSection, start: "top 85%" },
      }
    );
    gsap.fromTo(
      bRows,
      { y: 28, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 0.9,
        stagger: 0.14,
        ease: "power3.out",
        scrollTrigger: { trigger: brandsSection, start: "top 75%" },
      }
    );
  }
}

/* ---------- boot: preload first frames & decode, then stream the rest with playhead priority ---------- */
const PRELOAD = window.scrollY > window.innerHeight * 0.8 ? 2 : (IS_MOBILE ? 10 : 18);
const pct = document.getElementById("pct");

let storyStart = 0, storyEnd = 0;
let lastAutoWinW = 0, lastAutoWinH = 0;
function updateAutoBounds(force) {
  if (force !== true && isMobileAddressBarJitter(lastAutoWinW, lastAutoWinH)) {
    return;
  }
  lastAutoWinW = innerWidth;
  lastAutoWinH = innerHeight;
  const vh = window.innerHeight || 1;
  const story = document.getElementById("story");
  if (story) {
    storyStart = story.offsetTop;
    storyEnd = storyStart + story.offsetHeight - vh;
  }
}
addEventListener("resize", () => updateAutoBounds(false), { passive: true });
if (window.ScrollTrigger) {
  ScrollTrigger.addEventListener("refresh", () => updateAutoBounds(true));
}

(async () => {
  const tick = setInterval(() => (pct.textContent = Math.min(99, Math.round((loaded / PRELOAD) * 100))), 40);
  // Preload and GPU-decode the initial frames so playback starts at 60fps with zero decode stalls
  await Promise.all(
    Array.from({ length: PRELOAD }, (_, i) => {
      const frameIdx = Math.min(TOTAL - 1, i * FRAME_STEP);
      return loadFrame(frameIdx, true);
    })
  );
  updateContiguous();
  clearInterval(tick); pct.textContent = 100;
  size(true); initStory(); updateAutoBounds(true); lenis.start();
  gsap.set("#loader", { pointerEvents: "none" });
  gsap.to("#loader", { opacity: 0, duration: 0.35, delay: 0, onComplete: () => {
    const ld = document.getElementById("loader"); if (ld) ld.remove(); } });

  // Multi-pass priority loader:
  // 1) Always prioritize frames right ahead of the current playhead
  // 2) Fill in keyframes across the timeline (on mobile, skip odd frames so memory stays well under mobile Safari/Chrome limits)
  const order = [];
  const seen = new Uint8Array(TOTAL);
  for (let i = 0; i < PRELOAD; i++) seen[Math.min(TOTAL - 1, i * FRAME_STEP)] = 1;
  const steps = [4, 2, 1];
  for (const step of steps) {
    for (let i = 0; i < TOTAL; i += step) {
      if (!seen[i]) { seen[i] = 1; order.push(i); }
    }
  }

  let cursor = 0;
  const pickNextBatch = (batchSize) => {
    const batch = [];
    const rawCur = Math.min(TOTAL - 1, Math.max(0, Math.round(current)));
    const cur = IS_MOBILE ? Math.min(TOTAL - 1, Math.round(rawCur / FRAME_STEP) * FRAME_STEP) : rawCur;
    const lookSpan = IS_MOBILE ? 28 : 48;
    // First grab any unloaded frames in the immediate sequential lookahead window
    for (let k = cur; k <= Math.min(TOTAL - 1, cur + lookSpan) && batch.length < batchSize; k += FRAME_STEP) {
      if (!frames[k] && !inflight[k]) batch.push(k);
    }
    // Fill remaining slots from the multi-pass stride queue
    while (cursor < order.length && batch.length < batchSize) {
      const idx = order[cursor++];
      if (!frames[idx] && !inflight[idx]) batch.push(idx);
    }
    return batch;
  };

  while (cursor < order.length) {
    const inStory = window.scrollY <= storyEnd + window.innerHeight * 0.5;
    const batchSize = IS_LOW_END ? (inStory ? 8 : 2) : (inStory ? 16 : 3);
    const batch = pickNextBatch(batchSize);
    if (!batch.length) break;
    await Promise.all(batch.map((idx) => loadFrame(idx, inStory)));
    updateContiguous();
    if (!inStory) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }
})();

/* ---------- continuous flow autoplay: blends seamlessly with fast forward scrolling ---------- */
const AUTO = {
  on: true,        // set to false to turn autoplay off
  upPauseMs: 220,  // brief pause only when scrolling UPWARD so backward scroll never fights autoplay
  touchPauseMs: 850, // let native mobile touch & inertia momentum scroll run with zero JS interference
  speed: 0.82      // viewport heights per second (~4.55s for the 4.0s intro video slowed by 0.5s)
};
let lastBackwardInput = -1e9;
let lastTouchActivity = -1e9;
let isTouching = false;
let lastTouchY = 0;
addEventListener("wheel", (e) => {
  setNavScrollActive(false);
  if (e.deltaY < 0) lastBackwardInput = performance.now();
}, { passive: true });
addEventListener("touchstart", (e) => {
  setNavScrollActive(false);
  isTouching = true;
  lastTouchActivity = performance.now();
  if (e.touches && e.touches[0]) lastTouchY = e.touches[0].clientY;
}, { passive: true });
addEventListener("touchmove", (e) => {
  isTouching = true;
  lastTouchActivity = performance.now();
  if (e.touches && e.touches[0]) {
    const dy = lastTouchY - e.touches[0].clientY;
    lastTouchY = e.touches[0].clientY;
    if (dy < -1) lastBackwardInput = performance.now();
  }
}, { passive: true });
const onTouchEnd = () => {
  isTouching = false;
  lastTouchActivity = performance.now();
};
addEventListener("touchend", onTouchEnd, { passive: true });
addEventListener("touchcancel", onTouchEnd, { passive: true });
addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" || e.key === "PageUp") lastBackwardInput = performance.now();
}, { passive: true });

let lastTick = performance.now();
gsap.ticker.add(() => {
  const now = performance.now();
  const dt = Math.min((now - lastTick) / 1000, 0.05);
  lastTick = now;

  if (!AUTO.on || lenis.isStopped || document.hidden || isNavScrollActive()) {
    return;
  }

  // Never fight active mobile touch gestures or native mobile momentum scrolling
  if (isTouching || now - lastTouchActivity < AUTO.touchPauseMs) {
    return;
  }

  // Only pause forward flow if the user is actively scrolling upward/backward
  const scrollingBackward =
    lenis.targetScroll < lenis.animatedScroll - 0.5 ||
    now - lastBackwardInput < AUTO.upPauseMs;
  if (scrollingBackward) {
    return;
  }

  if (!storyEnd) updateAutoBounds(true);

  const y = lenis.scroll;
  let activeSpeed = 0;
  let maxEnd = 0;

  if (storyEnd > storyStart && y >= storyStart - 2 && y < storyEnd - 2) {
    const p = clamp((y - storyStart) / Math.max(1, storyEnd - storyStart));
    const openSlow = 1 - smoothstep(clamp((p - 0.03) / 0.19));
    const afterBoost = smoothstep(clamp((p - 0.58) / 0.10)) * (1 - smoothstep(clamp((p - 0.76) / 0.12)));
    const endSlow = smoothstep(clamp((p - 0.76) / 0.24));
    activeSpeed = AUTO.speed * (1 - 0.47 * openSlow + 0.22 * afterBoost - 0.52 * endSlow);
    maxEnd = storyEnd;
  }

  if (!activeSpeed) {
    return;
  }

  const step = activeSpeed * innerHeight * dt;
  const nextY = Math.min(maxEnd, y + step);
  const nextP = clamp((nextY - storyStart) / Math.max(1, storyEnd - storyStart));
  const nextFrameIdx = Math.min(TOTAL - 1, Math.round(clamp(nextP / VIDEO_END_P) * (TOTAL - 1)));
  if (nextFrameIdx > 0 && !frames[nextFrameIdx]) {
    return;
  }

  // If user is currently gliding forward from a wheel/touch flick, advance the glide target
  // continuously by `step` so the fast scroll never decelerates to a stop or pauses!
  if (lenis.animate && lenis.animate.isRunning && lenis.targetScroll >= lenis.animatedScroll && lenis.targetScroll <= maxEnd + 2) {
    const nextTarget = Math.min(maxEnd, lenis.targetScroll + step);
    lenis.targetScroll = nextTarget;
    lenis.animate.to = nextTarget;
    return;
  }

  lenis.scrollTo(nextY, { immediate: true, force: true });
});

