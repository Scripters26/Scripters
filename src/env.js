/* Shared environment flags, audio feedback, Lenis smooth scroll, and modal/viewport helpers. */

export const IS_MOBILE = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
export const IS_LOW_END =
  IS_MOBILE ||
  (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
  (navigator.deviceMemory && navigator.deviceMemory <= 4);
export const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Ignore mobile browser address-bar height-only resize jitter while scrolling. */
export function isMobileAddressBarJitter(prevW, prevH, nextW = window.innerWidth, nextH = window.innerHeight) {
  return (
    IS_MOBILE &&
    prevW > 0 &&
    Math.abs(nextW - prevW) < 2 &&
    Math.abs(nextH - prevH) < 160
  );
}

/* ---------- subtle synthesized click audio feedback ---------- */
let sharedAudioCtx = null;
let lastClickSoundAt = -1e9;

export function playClickSound() {
  const now = performance.now();
  if (now - lastClickSoundAt < 45) return;
  lastClickSoundAt = now;
  try {
    if (!sharedAudioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx && sharedAudioCtx.state === "suspended") sharedAudioCtx.resume();
    if (sharedAudioCtx) {
      const t = sharedAudioCtx.currentTime;
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(260, t + 0.03);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.014, t + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.032);
    }
  } catch {
    // Ignore audio context errors on restricted browsers.
  }
}

document.addEventListener(
  "click",
  (e) => {
    if (!e.isTrusted) return;
    const target = e.target;
    if (!target || typeof target.closest !== "function") return;
    if (target.closest(".logo")) return;
    const btn = target.closest(
      'button, [role="button"], header.nav nav a, .cta, .proj-inspect-btn, .link-btn, .modal-btn, .proj-hit, .proj .cap h3 a.t, footer#contact a'
    );
    if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
    playClickSound();
  },
  true
);

/* ---------- smooth scroll (Lenis) ---------- */
export const lenis = new window.Lenis({
  smoothWheel: true,
  syncTouch: false,
  duration: 1.05,
  wheelMultiplier: 1.0,
  touchMultiplier: 1.0,
});
lenis.stop();
lenis.on("scroll", window.ScrollTrigger.update);
window.gsap.ticker.add((t) => lenis.raf(t * 1000));
window.gsap.ticker.lagSmoothing(0);

let navScrollActive = false;
let navScrollTimer = null;
let navScrollToken = 0;

export const isNavScrollActive = () => navScrollActive;
export const setNavScrollActive = (val) => {
  navScrollActive = Boolean(val);
};

document.querySelectorAll('a[href^="#"]').forEach((a) =>
  a.addEventListener("click", (e) => {
    const id = a.getAttribute("href");
    if (id.length < 2) return;
    const el = document.querySelector(id);
    if (!el) return;
    e.preventDefault();
    const token = ++navScrollToken;
    navScrollActive = true;
    clearTimeout(navScrollTimer);
    navScrollTimer = setTimeout(() => {
      if (token === navScrollToken) navScrollActive = false;
    }, 1100);
    lenis.scrollTo(el, {
      duration: 0.9,
      onComplete: () => {
        if (token === navScrollToken) {
          clearTimeout(navScrollTimer);
          navScrollActive = false;
        }
      },
    });
  })
);

/* ---------- shared accessible modal controller ---------- */
function getModalFocusable(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden");
}

function trapModalTab(container, e) {
  if (e.key !== "Tab") return;
  const focusables = getModalFocusable(container);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Manage modal open/close state, body scroll lock, Escape handling, Tab focus trap, and focus restoration.
 */
export function createModalController({ modal, closeSelector, focusSelector, siblingModals = [], onClose }) {
  if (!modal) return null;
  let lastFocused = null;

  const open = () => {
    if (!modal.classList.contains("is-open")) {
      lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    siblingModals.forEach((other) => {
      if (other && other.classList.contains("is-open")) {
        other.classList.remove("is-open");
        other.setAttribute("aria-hidden", "true");
      }
    });
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("has-modal-open");
    document.body.style.overflow = "hidden";
    lenis.stop();
    const target = focusSelector ? modal.querySelector(focusSelector) : null;
    if (target) requestAnimationFrame(() => target.focus());
  };

  const close = () => {
    playClickSound();
    if (onClose) onClose();
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    const anyOtherOpen = siblingModals.some((other) => other && other.classList.contains("is-open"));
    if (!anyOtherOpen) {
      document.body.classList.remove("has-modal-open");
    }
    document.body.style.overflow = "";
    lenis.start();
    if (lastFocused && document.contains(lastFocused)) {
      lastFocused.focus();
      lastFocused = null;
    }
  };

  modal.querySelectorAll(closeSelector).forEach((el) => {
    el.addEventListener("click", close);
  });

  window.addEventListener("keydown", (e) => {
    if (!modal.classList.contains("is-open")) return;
    if (e.key === "Escape") {
      close();
    } else {
      trapModalTab(modal, e);
    }
  });

  return { open, close };
}
