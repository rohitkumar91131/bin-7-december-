/**
 * Ambient canvas atmosphere for seasonal themes that include sky/particle effects.
 * Currently powers New Year's Eve ("The Last Night of the Year"):
 *  - Softly glowing golden particles drifting in the midnight navy sky
 *  - Warm golden & firework-amber bursts blooming gently in the background
 *  - Slowly falling golden/amber/ivory confetti ribbons with subtle 3D flutter
 * Respects prefers-reduced-motion and pauses automatically when the tab is hidden.
 */

const CANVAS_ID = "occasionAtmosphereCanvas";

const NYE_PALETTE = {
  gold: "#FFC65C",
  amber: "#FF943D",
  ivory: "#F8E6C4",
  brown: "#654733",
};

export function shouldRunAtmosphere(occasion, reducedMotion = false) {
  return occasion === "new-years-eve" && !reducedMotion;
}

function createNyeAtmosphere(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { stop() {} };

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let stopped = false;
  let lastTime = 0;
  let nextFireworkAt = 0.6;
  let elapsed = 0;

  const dust = [];
  const confetti = [];
  const fireworks = [];

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function resize() {
    width = Math.max(1, window.innerWidth || 1280);
    height = Math.max(1, window.innerHeight || 720);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function seed() {
    dust.length = 0;
    confetti.length = 0;
    const isNarrow = width < 640;
    const dustCount = isNarrow ? 26 : 44;
    const confettiCount = isNarrow ? 16 : 28;

    for (let i = 0; i < dustCount; i += 1) {
      dust.push({
        x: rand(0, width),
        y: rand(0, height),
        r: rand(1.0, 2.8),
        vy: rand(-10, -3.5),
        vx: rand(-3, 3),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.9, 2.1),
        color: Math.random() < 0.7 ? NYE_PALETTE.gold : NYE_PALETTE.ivory,
      });
    }

    const confettiColors = [NYE_PALETTE.gold, NYE_PALETTE.amber, NYE_PALETTE.ivory, NYE_PALETTE.gold];
    for (let i = 0; i < confettiCount; i += 1) {
      confetti.push({
        x: rand(0, width),
        y: rand(-height * 0.2, height),
        w: rand(5.5, 9.5),
        h: rand(2.6, 4.4),
        vy: rand(16, 32),
        swayAmp: rand(14, 34),
        swayFreq: rand(0.7, 1.5),
        rot: rand(0, Math.PI * 2),
        vRot: rand(-1.6, 1.6),
        flipPhase: rand(0, Math.PI * 2),
        flipSpeed: rand(1.8, 3.6),
        alpha: rand(0.32, 0.68),
        color: pick(confettiColors),
      });
    }
  }

  function spawnFirework() {
    const cx = rand(width * 0.12, width * 0.88);
    const cy = rand(height * 0.10, height * 0.44);
    const sparkCount = width < 640 ? 22 : 32;
    const primary = pick([NYE_PALETTE.gold, NYE_PALETTE.amber, NYE_PALETTE.ivory]);
    const secondary = primary === NYE_PALETTE.gold ? NYE_PALETTE.amber : NYE_PALETTE.gold;
    const sparks = [];
    for (let i = 0; i < sparkCount; i += 1) {
      const angle = (Math.PI * 2 * i) / sparkCount + rand(-0.08, 0.08);
      const speed = rand(46, 118);
      sparks.push({
        x: cx,
        y: cy,
        px: cx,
        py: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(1.2, 2.5),
        color: i % 3 === 0 ? secondary : primary,
      });
    }
    fireworks.push({
      cx,
      cy,
      age: 0,
      life: rand(1.8, 2.7),
      primary,
      sparks,
    });
    if (fireworks.length > 4) fireworks.shift();
  }

  function step(dt) {
    elapsed += dt;
    ctx.clearRect(0, 0, width, height);

    // 1. Softly glowing golden particles drifting gently upward
    for (const p of dust) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y < -8) { p.y = height + 8; p.x = rand(0, width); }
      if (p.x < -8) p.x = width + 8;
      if (p.x > width + 8) p.x = -8;
      const glow = 0.22 + 0.56 * (0.5 + 0.5 * Math.sin(elapsed * p.speed + p.phase));
      ctx.save();
      ctx.globalAlpha = glow;
      ctx.fillStyle = p.color;
      ctx.shadowColor = NYE_PALETTE.gold;
      ctx.shadowBlur = p.r * 5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2. Background golden & amber fireworks
    if (elapsed >= nextFireworkAt) {
      spawnFirework();
      nextFireworkAt = elapsed + rand(2.2, 4.4);
    }

    for (let i = fireworks.length - 1; i >= 0; i -= 1) {
      const fw = fireworks[i];
      fw.age += dt;
      if (fw.age >= fw.life) {
        fireworks.splice(i, 1);
        continue;
      }
      const progress = fw.age / fw.life;
      const fade = Math.max(0, 1 - progress * progress);

      // Initial soft radial flash
      if (progress < 0.32) {
        const flashAlpha = (1 - progress / 0.32) * 0.24;
        const grad = ctx.createRadialGradient(fw.cx, fw.cy, 0, fw.cx, fw.cy, 88 * (0.4 + progress * 2));
        grad.addColorStop(0, `rgba(255, 224, 152, ${flashAlpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(255, 148, 61, ${(flashAlpha * 0.45).toFixed(3)})`);
        grad.addColorStop(1, "rgba(11, 16, 32, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fw.cx, fw.cy, 120, 0, Math.PI * 2);
        ctx.fill();
      }

      const drag = Math.pow(0.28, dt);
      for (const s of fw.sparks) {
        s.px = s.x;
        s.py = s.y;
        s.vx *= drag;
        s.vy = s.vy * drag + 28 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;

        ctx.save();
        ctx.globalAlpha = fade * 0.72;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size * 0.85;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(s.px, s.py);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();

        ctx.fillStyle = NYE_PALETTE.ivory;
        ctx.globalAlpha = fade * 0.85;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 3. Slowly falling golden confetti ribbons
    for (const c of confetti) {
      c.y += c.vy * dt;
      c.rot += c.vRot * dt;
      if (c.y > height + 16) {
        c.y = -16;
        c.x = rand(0, width);
      }
      const x = c.x + Math.sin(elapsed * c.swayFreq + c.flipPhase) * c.swayAmp;
      const scaleY = 0.25 + 0.75 * Math.abs(Math.cos(elapsed * c.flipSpeed + c.flipPhase));
      ctx.save();
      ctx.translate(x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, scaleY);
      ctx.globalAlpha = c.alpha;
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
  }

  function frame(now) {
    if (stopped) return;
    if (document.hidden) {
      lastTime = 0;
      rafId = 0;
      return;
    }
    const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;
    step(dt);
    rafId = window.requestAnimationFrame(frame);
  }

  function start() {
    if (stopped || rafId || document.hidden) return;
    lastTime = 0;
    rafId = window.requestAnimationFrame(frame);
  }

  function onResize() {
    resize();
    seed();
  }

  function onVisibility() {
    if (document.hidden) {
      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
      lastTime = 0;
    } else {
      start();
    }
  }

  resize();
  seed();
  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  start();

  return {
    stop() {
      stopped = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  let active = null;
  const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)") || null;

  function syncAtmosphere() {
    const occasion = document.documentElement?.dataset?.occasion || "";
    const reduced = Boolean(motionQuery?.matches);
    const shouldRun = shouldRunAtmosphere(occasion, reduced);

    if (!shouldRun) {
      active?.stop();
      active = null;
      document.getElementById(CANVAS_ID)?.remove();
      return;
    }

    if (active) return;
    if (!document.body) return;
    let canvas = document.getElementById(CANVAS_ID);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.id = CANVAS_ID;
      canvas.className = "occasion-atmosphere-canvas";
      canvas.setAttribute("aria-hidden", "true");
      document.body.prepend(canvas);
    }
    active = createNyeAtmosphere(canvas);
  }

  window.addEventListener("bean-occasion", syncAtmosphere);
  motionQuery?.addEventListener?.("change", syncAtmosphere);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncAtmosphere, { once: true });
  } else {
    syncAtmosphere();
  }
}
