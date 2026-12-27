import gsap from "gsap";
import { pushBackOverlay, removeBackOverlay } from "./back-stack.js";

function reducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

export function isOverlayOpen(el) {
  return Boolean(el) && !el.classList.contains("hidden") && el.dataset.motionClosing !== "1";
}

export function openMenu(menu, { origin = "top right", y = -8, onBack, backDismissible = true } = {}) {
  if (!menu) return;
  if (backDismissible) {
    pushBackOverlay(menu, onBack || (() => closeMenu(menu, { origin, y })));
  }
  const hostCard = menu.closest?.(".card");
  if (hostCard) {
    gsap.killTweensOf(hostCard);
    gsap.set(hostCard, { clearProps: "transform,opacity" });
  }
  gsap.killTweensOf(menu);
  delete menu.dataset.motionClosing;
  menu.style.pointerEvents = "";
  menu.classList.remove("hidden");
  if (reducedMotion()) {
    gsap.set(menu, { clearProps: "transform,opacity,transformOrigin" });
    return;
  }
  gsap.fromTo(
    menu,
    { opacity: 0, scale: 0.94, y, transformOrigin: origin },
    {
      opacity: 1,
      scale: 1,
      y: 0,
      duration: 0.22,
      ease: "power3.out",
      overwrite: true,
      clearProps: "transform,opacity",
    },
  );
}

export function closeMenu(menu, { origin = "top right", y = -6, immediate = false } = {}) {
  if (!menu) return;
  removeBackOverlay(menu);
  if (menu.classList.contains("hidden")) return;
  if (immediate || reducedMotion()) {
    gsap.killTweensOf(menu);
    delete menu.dataset.motionClosing;
    menu.classList.add("hidden");
    gsap.set(menu, { clearProps: "transform,opacity,pointerEvents,transformOrigin" });
    return;
  }
  if (menu.dataset.motionClosing === "1") return;
  menu.dataset.motionClosing = "1";
  menu.style.pointerEvents = "none";
  gsap.killTweensOf(menu);
  gsap.to(menu, {
    opacity: 0,
    scale: 0.95,
    y,
    transformOrigin: origin,
    duration: 0.14,
    ease: "power2.in",
    overwrite: true,
    onComplete() {
      if (menu.dataset.motionClosing !== "1") return;
      delete menu.dataset.motionClosing;
      menu.classList.add("hidden");
      gsap.set(menu, { clearProps: "transform,opacity,pointerEvents,transformOrigin" });
    },
  });
}

export function openModal(veil, { onBack, backDismissible = true } = {}) {
  if (!veil) return;
  if (backDismissible) {
    pushBackOverlay(veil, onBack || (() => closeModal(veil)));
  }
  const box = veil.querySelector(".modalbox, .login");
  gsap.killTweensOf(veil);
  if (box) gsap.killTweensOf(box);
  delete veil.dataset.motionClosing;
  veil.style.pointerEvents = "";
  veil.classList.remove("hidden");
  if (reducedMotion()) {
    gsap.set(veil, { clearProps: "opacity" });
    if (box) gsap.set(box, { clearProps: "transform,opacity" });
    return;
  }
  gsap.fromTo(
    veil,
    { opacity: 0 },
    { opacity: 1, duration: 0.22, ease: "power2.out", overwrite: true, clearProps: "opacity" },
  );
  if (box) {
    gsap.fromTo(
      box,
      { opacity: 0, y: 20, scale: 0.965 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.3,
        ease: "power3.out",
        overwrite: true,
        clearProps: "transform,opacity",
      },
    );
  }
}

export function closeModal(veil, onClosed, { immediate = false } = {}) {
  if (veil) removeBackOverlay(veil);
  if (!veil || veil.classList.contains("hidden")) {
    onClosed?.();
    return;
  }
  const box = veil.querySelector(".modalbox, .login");
  if (immediate || reducedMotion()) {
    gsap.killTweensOf(veil);
    if (box) gsap.killTweensOf(box);
    delete veil.dataset.motionClosing;
    veil.classList.add("hidden");
    gsap.set(veil, { clearProps: "opacity,pointerEvents" });
    if (box) gsap.set(box, { clearProps: "transform,opacity" });
    onClosed?.();
    return;
  }
  if (veil.dataset.motionClosing === "1") return;
  veil.dataset.motionClosing = "1";
  veil.style.pointerEvents = "none";
  gsap.killTweensOf(veil);
  if (box) {
    gsap.killTweensOf(box);
    gsap.to(box, {
      opacity: 0,
      y: 12,
      scale: 0.975,
      duration: 0.16,
      ease: "power2.in",
      overwrite: true,
    });
  }
  gsap.to(veil, {
    opacity: 0,
    duration: 0.18,
    ease: "power2.in",
    overwrite: true,
    onComplete() {
      if (veil.dataset.motionClosing !== "1") return;
      delete veil.dataset.motionClosing;
      veil.classList.add("hidden");
      gsap.set(veil, { clearProps: "opacity,pointerEvents" });
      if (box) gsap.set(box, { clearProps: "transform,opacity" });
      onClosed?.();
    },
  });
}

export function showToast(toast) {
  if (!toast) return;
  gsap.killTweensOf(toast);
  delete toast.dataset.motionClosing;
  toast.classList.remove("hidden");
  if (reducedMotion()) {
    gsap.set(toast, { clearProps: "transform,opacity" });
    return;
  }
  gsap.fromTo(
    toast,
    { xPercent: -50, y: 18, scale: 0.95, opacity: 0 },
    { xPercent: -50, y: 0, scale: 1, opacity: 1, duration: 0.28, ease: "power3.out", overwrite: true },
  );
}

export function hideToast(toast) {
  if (!toast || toast.classList.contains("hidden") || toast.dataset.motionClosing === "1") return;
  if (reducedMotion()) {
    gsap.killTweensOf(toast);
    toast.classList.add("hidden");
    gsap.set(toast, { clearProps: "transform,opacity" });
    return;
  }
  toast.dataset.motionClosing = "1";
  gsap.killTweensOf(toast);
  gsap.to(toast, {
    xPercent: -50,
    y: 14,
    scale: 0.96,
    opacity: 0,
    duration: 0.18,
    ease: "power2.in",
    overwrite: true,
    onComplete() {
      if (toast.dataset.motionClosing !== "1") return;
      delete toast.dataset.motionClosing;
      toast.classList.add("hidden");
      gsap.set(toast, { clearProps: "transform,opacity" });
    },
  });
}

export function animateCardsEnter(cards) {
  if (reducedMotion() || !cards?.length) return;
  const targets = cards.slice(0, 20).filter((card) => card && !card.querySelector('[data-media-menu][aria-expanded="true"]'));
  if (!targets.length) return;
  gsap.killTweensOf(targets);
  gsap.fromTo(
    targets,
    { opacity: 0, y: 16, scale: 0.985 },
    {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.34,
      stagger: { each: 0.022, amount: 0.22 },
      ease: "power3.out",
      overwrite: "auto",
      clearProps: "transform,opacity",
    },
  );
}

export function animateFoldersEnter(container) {
  if (reducedMotion() || !container) return;
  const items = Array.from(container.querySelectorAll(".folder-card"));
  if (!items.length) return;
  gsap.killTweensOf(items);
  gsap.fromTo(
    items,
    { opacity: 0, y: 10, scale: 0.97 },
    {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.26,
      stagger: { each: 0.02, amount: 0.16 },
      ease: "power3.out",
      overwrite: "auto",
      clearProps: "transform,opacity",
    },
  );
}

export function animateThumbReveal(el) {
  if (reducedMotion() || !el) return;
  gsap.killTweensOf(el);
  gsap.fromTo(
    el,
    { opacity: 0, scale: 1.03 },
    { opacity: 1, scale: 1, duration: 0.28, ease: "power2.out", overwrite: "auto", clearProps: "transform,opacity" },
  );
}

export function animateMediaReveal(el) {
  if (reducedMotion() || !el) return;
  gsap.killTweensOf(el);
  gsap.fromTo(
    el,
    { opacity: 0, scale: 0.98 },
    { opacity: 1, scale: 1, duration: 0.26, ease: "power2.out", overwrite: "auto", clearProps: "transform,opacity" },
  );
}

export function animateLikePop(button, liked) {
  if (reducedMotion() || !button) return;
  gsap.killTweensOf(button);
  gsap.to(button, {
    keyframes: [
      { scale: liked ? 1.34 : 0.82, duration: 0.12, ease: "power2.out" },
      { scale: 1, duration: 0.28, ease: liked ? "elastic.out(1.15, 0.45)" : "back.out(2)" },
    ],
    overwrite: true,
    clearProps: "transform",
  });
}

export function animateToggleIcon(icon, open) {
  if (reducedMotion() || !icon) return;
  gsap.killTweensOf(icon);
  gsap.fromTo(
    icon,
    { scale: 0.86, rotation: open ? -18 : 18 },
    { scale: 1, rotation: 0, duration: 0.28, ease: "back.out(2)", overwrite: true, clearProps: "transform" },
  );
}

export function animateCompactSlot(el) {
  if (reducedMotion() || !el || el.classList.contains("hidden")) return;
  gsap.killTweensOf(el);
  gsap.fromTo(
    el,
    { scale: 0.72, opacity: 0 },
    { scale: 1, opacity: 1, duration: 0.24, ease: "back.out(1.7)", overwrite: true, clearProps: "transform,opacity" },
  );
}

export function animateBannerIn(el) {
  if (!el) return;
  gsap.killTweensOf(el);
  delete el.dataset.motionClosing;
  el.classList.remove("hidden");
  if (reducedMotion()) {
    gsap.set(el, { clearProps: "transform,opacity" });
    return;
  }
  gsap.fromTo(
    el,
    { opacity: 0, y: -10, scale: 0.985 },
    { opacity: 1, y: 0, scale: 1, duration: 0.26, ease: "power3.out", overwrite: true, clearProps: "transform,opacity" },
  );
}

export function animateBannerOut(el) {
  if (!el || el.classList.contains("hidden") || el.dataset.motionClosing === "1") return;
  if (reducedMotion()) {
    gsap.killTweensOf(el);
    el.classList.add("hidden");
    gsap.set(el, { clearProps: "transform,opacity" });
    return;
  }
  el.dataset.motionClosing = "1";
  gsap.killTweensOf(el);
  gsap.to(el, {
    opacity: 0,
    y: -8,
    scale: 0.985,
    duration: 0.16,
    ease: "power2.in",
    overwrite: true,
    onComplete() {
      if (el.dataset.motionClosing !== "1") return;
      delete el.dataset.motionClosing;
      el.classList.add("hidden");
      gsap.set(el, { clearProps: "transform,opacity" });
    },
  });
}

let pressMotionInstalled = false;
export function installPressMotion() {
  if (pressMotionInstalled || typeof document === "undefined") return;
  pressMotionInstalled = true;
  const pressSelector = [
    ".view-tab",
    "#sync",
    ".settings-toggle",
    ".media-menu-toggle",
    ".folder-item",
    ".folder-controls button",
    ".open",
    ".card-hide",
    ".share-file",
    ".like-toggle",
  ].join(",");

  let activeButton = null;
  const release = () => {
    if (!activeButton) return;
    const button = activeButton;
    activeButton = null;
    if (reducedMotion()) return;
    gsap.to(button, { scale: 1, duration: 0.22, ease: "back.out(2)", overwrite: "auto", clearProps: "transform" });
  };

  document.addEventListener("pointerdown", (event) => {
    if (event.button > 0 || reducedMotion()) return;
    const button = event.target.closest?.(pressSelector);
    if (!button || button.disabled) return;
    activeButton = button;
    gsap.to(button, { scale: 0.94, duration: 0.1, ease: "power2.out", overwrite: "auto" });
  }, { passive: true });

  document.addEventListener("pointerup", release, { passive: true });
  document.addEventListener("pointercancel", release, { passive: true });
  document.addEventListener("pointerleave", release, { passive: true });
}
