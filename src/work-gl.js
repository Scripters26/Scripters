import { IS_LOW_END } from './env.js';

/* Single tunable configuration for Featured Work WebGL2 curvy scroll & curved bloom */
export const WORK_GL_CONFIG = {
  bendScale: 1.0,      // Single master multiplier to tune all scroll-bend displacements with one number
  amp: 1.0,            // Desktop scroll-bend amplitude (higher = stronger sheet flex & lag)
  ampMobile: 0.72,     // Mobile / coarse-pointer scroll-bend amplitude
  vref: 1650,          // Reference scroll velocity in px/s for tanh saturation (desktop)
  vrefMobile: 1450,    // Reference scroll velocity in px/s (mobile)
  rise: 16.0,          // How fast bend snaps on when scrolling starts (1/s)
  fall: 5.2,           // How fast bend settles back to flat (~0.5s settle with slight overshoot)
  maxDisp: 36.0,       // Maximum vertex displacement clamp in px (desktop) so image never covers its caption or a neighbor
  maxDispMobile: 22.0, // Maximum vertex displacement clamp in px (mobile)
  blurMax: 12.0,       // Peak directional vertical motion blur in px at high scroll velocity (desktop)
  blurMaxMobile: 6.0,  // Peak directional vertical motion blur in px (mobile)
  bloomArc: 0.14,      // Height of the curved arc on the bottom-up bloom leading edge
  hoverZoom: 0.045,    // Extra zoom factor added via shader uniform (m.hv) on card hover
  dpr: 1.35,           // Max devicePixelRatio for WebGL drawing buffer (desktop)
  dprMobile: 1.15,     // Max devicePixelRatio (mobile)
  mx: 24,              // Horizontal mesh subdivisions per image quad (desktop)
  my: 16,              // Vertical mesh subdivisions per image quad (desktop)
  mxMobile: 14,        // Horizontal mesh subdivisions (mobile)
  myMobile: 9,         // Vertical mesh subdivisions (mobile)
  taps: 5,             // Directional motion-blur kernel taps (desktop)
  tapsMobile: 3,       // Directional motion-blur kernel taps (mobile)
  defaultRadius: 12,   // Fallback corner radius in px (~12px) if getComputedStyle(media).borderRadius is 0
};

export function createWorkGL(canvas, onStatus) {
  const VS = `#version 300 es
in vec2 aUv;
uniform vec4 uRect;
uniform vec2 uRes;
uniform float uVel;
uniform float uCol;
uniform float uPhase;
uniform float uMaxDisp;
out vec2 vUv;
void main(){
  vec2 size = uRect.zw;
  float u = aUv.x, v = aUv.y;
  vec2 base = aUv * size;
  vec2 dp = vec2(0.0);
  // Strictly flat when idle: zero vertex displacement below tiny threshold
  if (abs(uVel) >= 0.0005) {
    float a = uVel * (1.0 - 0.12 * abs(uPhase));
    float vc = (v - 0.5) * 2.0; // -1 at top edge (v=0), +1 at bottom edge (v=1)
    float uc = (u - 0.5) * 2.0; // -1 at left edge (u=0), +1 at right edge (u=1)
    // Scroll down (a > 0): bottom edge (v = 1) is trailing; scroll up (a < 0): top edge (v = 0) is trailing
    float dir = 0.5 + 0.5 * tanh(a * 3.0);
    float trail = mix(1.0 - v, v, dir);
    // 1. Top-vs-bottom trapezoid width taper (~10-14% of width at 2000 px/s; top narrows when scrolling down, bottom flares)
    dp.x += uc * vc * a * 0.075 * size.x;
    // 2. Mirrored shear per column (~6-8% of width at 2000 px/s; left & right columns lean in opposite directions)
    dp.x += uCol * a * 0.085 * size.x * (v - 0.5);
    // 3. Side-edge outward bow (~3-4% of width at 2000 px/s; both left and right edges bow outward)
    dp.x += uc * abs(a) * 0.044 * size.x * sin(3.14159265 * v);
    // 4. Top/bottom edge bow (~5-7% of height at 2000 px/s) + trailing edge lag
    dp.y += a * size.y * (0.062 + 0.026 * trail) * sin(3.14159265 * u);
    dp.y += a * size.y * 0.032 * (trail - 0.35);
    dp.y -= (v - 0.5) * size.y * abs(a) * 0.015;
    if (uMaxDisp > 0.0) {
      dp = uMaxDisp * tanh(dp / uMaxDisp);
    }
  }
  vec2 pos = uRect.xy + base + dp;
  gl_Position = vec4(pos.x / uRes.x * 2.0 - 1.0, 1.0 - pos.y / uRes.y * 2.0, 0.0, 1.0);
  vUv = aUv;
}`;
  const FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uRadius, uReveal, uZoom, uPar, uBlur, uArc;
uniform vec4 uCrop;
uniform int uTaps;
void main(){
  // Rounded-corner image (~12px radius, no panel, no border)
  vec2 q = abs(vUv - 0.5) * uSize - (0.5 * uSize - vec2(uRadius));
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float aa = max(fwidth(sd), 0.0001);
  float rMask = clamp(0.5 - sd / aa, 0.0, 1.0);
  // Curved bottom-up bloom leading edge
  float edge = (1.0 - uReveal) * 1.02 - 0.015 - uArc * sin(3.14159265 * clamp(vUv.x, 0.0, 1.0)) * sin(3.14159265 * uReveal);
  float bMask = smoothstep(edge, edge + 0.02, vUv.y);
  float mask = rMask * bMask;
  if (mask <= 0.0001) discard;
  vec2 b = vec2(vUv.x, (vUv.y + 0.045 - uPar * 0.0109) / 1.09);
  b = (b - 0.5) / uZoom + 0.5;
  vec2 t = vec2(uCrop.z + b.x * uCrop.x, uCrop.w + b.y * uCrop.y);
  vec3 col;
  if (uBlur > 0.25) {
    int hf = max(uTaps / 2, 1);
    float stepV = (uBlur / (max(uSize.y, 1.0) * 1.09)) * uCrop.y / uZoom / float(hf);
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = -3; i <= 3; i++) {
      if (abs(i) > hf) continue;
      float w = exp(-1.15 * float(i * i) / float(hf * hf));
      acc += texture(uTex, vec2(t.x, t.y + float(i) * stepV)).rgb * w;
      wsum += w;
    }
    col = acc / wsum;
  } else {
    col = texture(uTex, t).rgb;
  }
  outColor = vec4(col * mask, mask);
}`;

  let gl = null, prog = null, vao = null, vbo = null, ibo = null, idxCount = 0, U = {};
  let cards = [], enabled = false, cfg = null, dirty = true, lost = false, drewLast = false;
  let vel = 0, velV = 0, lastScroll = null, restoreTimer = 0, lastStatus = "";
  let slowAcc = 0, slowFrames = 0, tier = 0;
  let vw = document.documentElement.clientWidth || window.innerWidth || 1;
  let vh = window.innerHeight || 1;
  let probeVerified = false;
  const R = {};
  const status = (s) => { if (s !== lastStatus) { lastStatus = s; onStatus && onStatus(s); } };
  const setReady = (c, v) => {
    if (c.ready !== v) {
      c.ready = v;
      c.onReady && c.onReady(v);
    }
  };

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn("[work-gl] shader:", gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const buildMesh = (nx, ny) => {
    const verts = new Float32Array((nx + 1) * (ny + 1) * 2);
    let k = 0;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { verts[k++] = i / nx; verts[k++] = j / ny; }
    const idx = new Uint16Array(nx * ny * 6);
    k = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    idxCount = idx.length;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  };
  const initGL = () => {
    gl = gl || canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return false;
    const vs = compile(gl.VERTEX_SHADER, VS), fs = compile(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) return false;
    prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, "aUv");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("[work-gl] link:", gl.getProgramInfoLog(prog)); return false; }
    U = {};
    ["uRect", "uRes", "uVel", "uCol", "uPhase", "uMaxDisp", "uTex", "uSize", "uRadius", "uReveal", "uZoom", "uPar", "uBlur", "uArc", "uCrop", "uTaps"]
      .forEach((n) => (U[n] = gl.getUniformLocation(prog, n)));
    vao = gl.createVertexArray(); vbo = gl.createBuffer(); ibo = gl.createBuffer();
    buildMesh(cfg.mx, cfg.my);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return gl.getError() === gl.NO_ERROR;
  };

  const computeCrop = (c) => {
    if (!c.aspect || !c.rect || c.rect.w <= 0 || c.rect.h <= 0) return;
    const Ab = c.rect.w / (c.rect.h * 1.09); // .inner is the media box overscanned by 4.5% top and bottom
    let fu = 1, fv = 1;
    if (c.aspect > Ab) fu = Ab / c.aspect; else fv = c.aspect / Ab;
    c.crop = [fu, fv, (1 - fu) * c.pos[0], (1 - fv) * c.pos[1]];
  };
  const measureCard = (c, sy) => {
    const r = c.wrap.getBoundingClientRect();
    c.rect = { l: r.left, t: r.top + sy, w: r.width, h: r.height };
    if (!c._radiusMeasured) {
      c.radius = parseFloat(getComputedStyle(c.wrap).borderRadius) || WORK_GL_CONFIG.defaultRadius;
      c._radiusMeasured = true;
    }
    computeCrop(c);
  };
  const uploadTexture = (c) => {
    const img = c.img;
    if (!(img && img.naturalWidth)) return false;
    try {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (gl.getError() !== gl.NO_ERROR) { gl.deleteTexture(tex); return false; }
      c.tex = tex; c.aspect = img.naturalWidth / img.naturalHeight;
      computeCrop(c);
      return true;
    } catch (e) { console.warn("[work-gl] texture upload failed:", e && e.message); return false; }
  };
  const setCardUniforms = (c, rectX, rectY, w, h, vVel, col, phase, maxDisp, radius, reveal, zoom, par, blur, arc, taps) => {
    gl.uniform4f(U.uRect, rectX, rectY, w, h);
    gl.uniform2f(U.uSize, w, h);
    gl.uniform1f(U.uVel, vVel); gl.uniform1f(U.uCol, col); gl.uniform1f(U.uPhase, phase); gl.uniform1f(U.uMaxDisp, maxDisp);
    gl.uniform1f(U.uRadius, radius);
    gl.uniform1f(U.uReveal, reveal); gl.uniform1f(U.uZoom, zoom);
    gl.uniform1f(U.uPar, par); gl.uniform1f(U.uBlur, blur); gl.uniform1f(U.uArc, arc);
    gl.uniform1i(U.uTaps, taps);
    gl.uniform4f(U.uCrop, c.crop[0], c.crop[1], c.crop[2], c.crop[3]);
  };
  // Render the image once into a tiny offscreen target; only a clean, non-empty result hands the card over from the DOM image.
  const probe = (c) => {
    let ok = false, fbo = null, ft = null;
    try {
      ft = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, ft);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ft, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        gl.viewport(0, 0, 8, 8); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(prog); gl.bindVertexArray(vao);
        gl.uniform2f(U.uRes, 8, 8);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.tex); gl.uniform1i(U.uTex, 0);
        setCardUniforms(c, 0, 0, 8, 8, 0, 0, 0, 0, 0, 1, 1, 0, 0, WORK_GL_CONFIG.bloomArc, 1);
        gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_SHORT, 0);
        const px = new Uint8Array(4);
        gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        ok = gl.getError() === gl.NO_ERROR && px[3] > 200;
      }
    } catch (_e) { ok = false; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    fbo && gl.deleteFramebuffer(fbo); ft && gl.deleteTexture(ft);
    return ok;
  };

  const dropResources = () => { cards.forEach((c) => { c.tex = null; setReady(c, false); }); };
  const failAll = () => {
    enabled = false; dropResources(); vel = 0; velV = 0;
    status("fallback");
  };
  const degrade = () => {
    tier++;
    if (tier === 1) cfg.taps = 3;
    else if (tier === 2) { cfg.blurMax = 0; buildMesh(12, 8); }
    else failAll("sustained slow frames");
  };

  R.setCards = (list) => {
    cards = list.map((c, idx) => {
      const op = (getComputedStyle(c.img).objectPosition || "50% 0%").split(" ");
      const par = (s) => (s && s.indexOf("%") > -1 ? parseFloat(s) / 100 : 0);
      const o = {
        ...c, pos: [par(op[0]), par(op[1])],
        radius: WORK_GL_CONFIG.defaultRadius,
        tex: null, ready: false, failed: false, imgReady: false, _loggedReady: false,
        rect: null, crop: [1, 1, 0, 0], aspect: 0,
      };
      if (idx < 2) {
        c.img.removeAttribute("loading");
        c.img.loading = "eager";
      }
      const onLoaded = () => {
        const done = () => {
          if (c.img.naturalWidth > 0) { o.imgReady = true; dirty = true; }
          else { o.failed = true; }
        };
        if (c.img.decode) c.img.decode().then(done, done); else done();
      };
      if (c.img.complete && c.img.naturalWidth > 0) {
        onLoaded();
      } else {
        c.img.addEventListener("load", onLoaded, { once: true });
        c.img.addEventListener("error", () => {
          o.failed = true;
        }, { once: true });
      }
      return o;
    });
  };
  let workMinTop = 0, workMaxBottom = 1e9;
  R.layout = () => {
    const sy = window.scrollY;
    vw = document.documentElement.clientWidth || window.innerWidth || 1;
    vh = window.innerHeight || 1;
    if (cfg) {
      const d = Math.min(window.devicePixelRatio || 1, cfg.dpr);
      const bw = Math.round(vw * d), bh = Math.round(vh * d);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
    }
    // Batch all DOM reads together before any writes to avoid forced synchronous layout
    const rects = cards.map((c) => c.wrap.getBoundingClientRect());
    let minT = Infinity, maxB = -Infinity;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i], r = rects[i];
      const topDoc = r.top + sy;
      c.rect = { l: r.left, t: topDoc, w: r.width, h: r.height };
      if (r.width > 0 && r.height > 0) {
        if (topDoc < minT) minT = topDoc;
        if (topDoc + r.height > maxB) maxB = topDoc + r.height;
      }
      if (!c._radiusMeasured) {
        c.radius = parseFloat(getComputedStyle(c.wrap).borderRadius) || WORK_GL_CONFIG.defaultRadius;
        c._radiusMeasured = true;
      }
      computeCrop(c);
    }
    if (minT < Infinity) {
      workMinTop = minT;
      workMaxBottom = maxB;
    }
    dirty = true;
  };
  R.markDirty = () => { dirty = true; };
  R.enable = (conf) => {
    cfg = {
      ...conf,
      dpr: IS_LOW_END ? Math.min(conf.dpr || 1, 1.0) : conf.dpr,
      taps: IS_LOW_END ? Math.min(conf.taps || 1, 1) : conf.taps,
    };
    tier = 0; slowAcc = 0; slowFrames = 0;
    if (lost) return false;
    if (!gl || !prog) { if (!initGL()) { failAll("WebGL2 unavailable"); return false; } }
    else buildMesh(cfg.mx, cfg.my);
    enabled = true; vel = 0; velV = 0; lastScroll = null; dirty = true;
    R.layout();
    status("on");
    return true;
  };
  R.disable = () => {
    enabled = false; vel = 0; velV = 0;
    cards.forEach((c) => setReady(c, false));
    if (gl && !lost) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    status("off");
  };

  R.tick = (time, dtMs) => {
    if (!enabled || lost || !gl) return;
    const sy = window.scrollY;
    const nearWork = (sy + vh >= workMinTop - vh * 1.2) && (sy <= workMaxBottom + 240);
    if (!nearWork && !drewLast) {
      if (canvas.style.visibility !== "hidden") canvas.style.visibility = "hidden";
      lastScroll = sy;
      vel = 0;
      velV = 0;
      return;
    }
    if (canvas.style.visibility !== "visible") canvas.style.visibility = "visible";

    const real = Math.min(Math.max((dtMs || 16.7) / 1000, 0.008), 0.1);
    const dt = Math.min(real, 0.05);

    // scroll velocity -> tanh-saturated target in [-1, 1], snaps on with cfg.rise, settles in ~0.5s with slight overshoot via cfg.fall
    if (lastScroll === null) lastScroll = sy;
    const inst = (sy - lastScroll) / real; lastScroll = sy;
    const target = Math.tanh(inst / cfg.vref);
    if (Math.abs(target) > Math.abs(vel) && target * vel >= 0) {
      vel += (target - vel) * (1 - Math.exp(-dt * cfg.rise));
      velV = (target - vel) * cfg.fall * 0.4;
    } else {
      const w = cfg.fall * 1.75; // ~9.1 rad/s for fall=5.2 -> ~0.5s settle with a subtle ~4% elastic overshoot
      const zeta = 0.68;
      const accel = w * w * (target - vel) - 2 * zeta * w * velV;
      velV += accel * dt;
      vel += velV * dt;
    }
    if (Math.abs(vel) < 0.0005 && Math.abs(velV) < 0.005 && Math.abs(target) < 0.0005 && (vel !== 0 || velV !== 0)) {
      vel = 0; velV = 0; dirty = true;
    }
    if (vel !== 0 || velV !== 0 || sy !== R._sy) dirty = true;
    R._sy = sy;

    // Upload newly decoded textures when near #work (at most 1 per frame while scrolling so texture upload never spikes frame time)
    const newlyReadyList = [];
    let uploadsThisTick = 0;
    const maxUploads = Math.abs(vel) > 0.05 ? 1 : 4;
    for (const c of cards) {
      if (c.imgReady && !c.tex && !c.failed) {
        if (c_ok(c, sy)) {
          newlyReadyList.push(c);
          dirty = true;
        }
        if (++uploadsThisTick >= maxUploads) break;
      }
    }

    // frame-time watchdog while the effect is visibly active
    if (Math.abs(vel) > 0.1 && dtMs < 250) {
      slowAcc += dtMs; slowFrames++;
      if (slowFrames >= 45) { if (slowAcc / slowFrames > 45) degrade(); slowAcc = 0; slowFrames = 0; }
    }
    if (!enabled) return;

    if (!dirty) return;
    dirty = false;
    render(sy);
    // Handoff DOM -> WebGL after WebGL has rendered this exact frame (same st.reveal / st.zoom / st.par) so there is zero flash or jump
    for (const nr of newlyReadyList) {
      if (nr.ready && nr.onReady) nr.onReady(true);
    }
  };
  const c_ok = (c, sy) => {
    if (!uploadTexture(c)) {
      c.failed = true; c.tex = null;
      return false;
    }
    // Only run the synchronous gl.readPixels FBO probe once to verify the GPU pipeline works, avoiding repeated GPU pipeline stalls
    if (!probeVerified) {
      if (!probe(c)) {
        gl.deleteTexture(c.tex); c.tex = null; c.failed = true;
        return false;
      }
      probeVerified = true;
    }
    if (!c.rect || c.rect.w <= 0 || c.rect.h <= 0) {
      measureCard(c, sy !== undefined ? sy : window.scrollY);
    }
    c.ready = true;
    if (cards.every((x) => x.failed)) failAll("no card could be rendered");
    return true;
  };
  const render = (sy) => {
    const margin = 160;
    // Use cached document-space rects (updated on resize / ResizeObserver / ScrollTrigger refresh) so scrolling has ZERO forced layout reflows
    const vis = [];
    for (const c of cards) {
      if (!c.ready) continue;
      if (!c.rect || c.rect.w <= 0 || c.rect.h <= 0) {
        measureCard(c, sy);
      }
      if (!c.rect || c.rect.w <= 0 || c.rect.h <= 0) continue;
      const top = c.rect.t - sy;
      const bottom = top + c.rect.h;
      if (top < vh + margin && bottom > -margin) {
        // Compute vertical parallax directly from viewport position (replaces 8 separate per-card ScrollTriggers)
        const parProg = Math.max(0, Math.min(1, (vh - top) / Math.max(1, vh + c.rect.h)));
        c.st.par = -3.5 + 7.0 * parProg;
        vis.push(c);
      }
    }
    if (!vis.length && !drewLast) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    drewLast = vis.length > 0;
    if (!vis.length) return;
    gl.useProgram(prog); gl.bindVertexArray(vao);
    gl.uniform2f(U.uRes, vw, vh);
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(U.uTex, 0);
    const a = Math.abs(vel);
    const blur = cfg.blurMax > 0 && a >= 0.0005 ? Math.pow(Math.min(1, a), 1.15) * cfg.blurMax : 0;
    const arc = cfg.bloomArc !== undefined ? cfg.bloomArc : WORK_GL_CONFIG.bloomArc;
    const hZoom = cfg.hoverZoom !== undefined ? cfg.hoverZoom : WORK_GL_CONFIG.hoverZoom;
    const bScale = cfg.bendScale !== undefined ? cfg.bendScale : WORK_GL_CONFIG.bendScale;
    const maxDisp = cfg.maxDisp !== undefined ? cfg.maxDisp : WORK_GL_CONFIG.maxDisp;
    const vScaled = vel * cfg.amp * bScale;
    for (const c of vis) {
      const y = c.rect.t - sy;
      const phase = Math.max(-1, Math.min(1, (y + c.rect.h / 2 - vh / 2) / (vh / 2)));
      const col = Math.max(-1, Math.min(1, (c.rect.l + c.rect.w / 2 - vw / 2) / (vw * 0.25)));
      const hv = c.hv ? c.hv.v : 0;
      gl.bindTexture(gl.TEXTURE_2D, c.tex);
      setCardUniforms(c, c.rect.l, y, c.rect.w, c.rect.h, vScaled, col, phase, maxDisp, c.radius,
        c.st.reveal, c.st.zoom * (1 + hZoom * hv), c.st.par, blur, arc, cfg.taps);
      gl.drawElements(gl.TRIANGLES, idxCount, gl.UNSIGNED_SHORT, 0);
    }
    if (R._checked !== true) { R._checked = true; if (gl.getError() !== gl.NO_ERROR) failAll("GL error on first render"); }
  };

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault(); lost = true; prog = null; dropResources(); status("lost");
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => { if (lost) { status("fallback"); } }, 4000);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    clearTimeout(restoreTimer); lost = false; prog = null; R._checked = false;
    if (cfg && initGL()) { dirty = true; if (enabled) status("on"); } else failAll("context restore failed");
  });
  R.destroy = () => { clearTimeout(restoreTimer); enabled = false; dropResources(); };
  return R;
}

// Arcade/bingo title reel. Every character is a clipped column holding two REAL letters from the same title:
// a neighbouring letter, then the correct one. The drum rolls upward: blank -> neighbour letter (held, readable)
// -> final letter. At rest (no transform) the final letter is showing, so the title is always readable even if
// script never runs. All columns roll the same direction.
export function buildTitleReels(titleEl, rawTitle) {
  const letters = [...rawTitle].filter((c) => !/\s/.test(c));
  const n = Math.max(letters.length, 1);
  const drums = [];
  let j = 0;
  rawTitle.split(/\s+/).forEach((word) => {
    const wSpan = document.createElement("span");
    wSpan.className = "t-word";
    wSpan.setAttribute("aria-hidden", "true");
    [...word].forEach((ch) => {
      const k = j++;
      const col = document.createElement("span"); col.className = "reel-col";
      const size = document.createElement("span"); size.className = "reel-size"; size.textContent = ch;
      const drum = document.createElement("span"); drum.className = "reel-drum";
      // the letter shown first: the nearest earlier letter of this title that differs from the final one
      let lead = ch;
      for (let b = 1; b <= n; b++) { const c = letters[(k - b + n * 2) % n]; if (c !== ch) { lead = c; break; } }
      [lead, ch].forEach((s, i) => {
        const it = document.createElement("i");
        it.textContent = s;
        if (i === 1) it.className = "final";
        drum.appendChild(it);
      });
      col.append(size, drum);
      wSpan.appendChild(col);
      drums.push({ drum, k });
    });
    titleEl.appendChild(wSpan);
  });
  return { drums, count: n };
}

