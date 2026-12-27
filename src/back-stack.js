/**
 * Manages a LIFO stack of open UI overlays (modals, menus, popovers, dialogs)
 * synchronized with browser History (`pushState` / `popstate`) so pressing the
 * mobile/browser Back button closes the topmost open overlay instead of leaving
 * the app.
 */
export function createBackStack(win = typeof window !== "undefined" ? window : null) {
  const sessionId = `bean-back-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const stack = [];
  let committedDepth = 0;
  let pendingShrink = false;
  let shrinkTimer = null;
  let shrinkSafetyTimer = null;

  const hasHistory = Boolean(
    win
    && win.history
    && typeof win.history.pushState === "function"
    && typeof win.history.go === "function"
    && typeof win.addEventListener === "function",
  );

  function depthFromState(state) {
    if (state && state.beanBack === sessionId && Number.isInteger(state.depth) && state.depth > 0) {
      return state.depth;
    }
    return 0;
  }

  function clearShrinkTimer() {
    if (shrinkTimer !== null) {
      clearTimeout(shrinkTimer);
      shrinkTimer = null;
    }
  }

  function clearShrinkSafetyTimer() {
    if (shrinkSafetyTimer !== null) {
      clearTimeout(shrinkSafetyTimer);
      shrinkSafetyTimer = null;
    }
  }

  function pushStatesToMatchStack() {
    if (!hasHistory || pendingShrink) return;
    while (committedDepth < stack.length) {
      committedDepth += 1;
      try {
        win.history.pushState({ beanBack: sessionId, depth: committedDepth }, "");
      } catch {
        committedDepth -= 1;
        break;
      }
    }
  }

  function flushShrink() {
    if (!hasHistory || pendingShrink) return;
    if (stack.length >= committedDepth) return;
    const delta = stack.length - committedDepth;
    pendingShrink = true;
    clearShrinkSafetyTimer();
    shrinkSafetyTimer = setTimeout(() => {
      shrinkSafetyTimer = null;
      pendingShrink = false;
      committedDepth = stack.length;
      pushStatesToMatchStack();
    }, 300);
    try {
      win.history.go(delta);
    } catch {
      clearShrinkSafetyTimer();
      pendingShrink = false;
      committedDepth = stack.length;
    }
  }

  function scheduleShrink() {
    if (!hasHistory || shrinkTimer !== null) return;
    shrinkTimer = setTimeout(() => {
      shrinkTimer = null;
      flushShrink();
    }, 0);
  }

  function onPopState(event) {
    const newDepth = depthFromState(event?.state ?? win?.history?.state);
    if (pendingShrink) {
      clearShrinkSafetyTimer();
      pendingShrink = false;
      committedDepth = newDepth;
      if (stack.length > committedDepth) {
        pushStatesToMatchStack();
      } else if (stack.length < committedDepth) {
        scheduleShrink();
      }
      return;
    }

    clearShrinkTimer();
    committedDepth = newDepth;

    if (stack.length > newDepth) {
      while (stack.length > newDepth) {
        const entry = stack.pop();
        if (!entry) break;
        try {
          entry.onBack();
        } catch (error) {
          console.error("Error closing overlay on back navigation:", error);
        }
      }
      if (stack.length < committedDepth) {
        scheduleShrink();
      }
    } else if (newDepth > stack.length) {
      // Forward navigation into an already-closed overlay depth: step back cleanly.
      scheduleShrink();
    }
  }

  if (hasHistory) {
    win.addEventListener("popstate", onPopState);
  }

  function push(key, onBack) {
    if (!key || typeof onBack !== "function") return;
    const existing = stack.findIndex((item) => item.key === key);
    if (existing !== -1) stack.splice(existing, 1);
    stack.push({ key, onBack });
    clearShrinkTimer();
    pushStatesToMatchStack();
  }

  function remove(key) {
    if (!key) return;
    const index = stack.findIndex((item) => item.key === key);
    if (index === -1) return;
    stack.splice(index, 1);
    if (stack.length < committedDepth) {
      scheduleShrink();
    }
  }

  function destroy() {
    clearShrinkTimer();
    clearShrinkSafetyTimer();
    if (hasHistory && typeof win.removeEventListener === "function") {
      win.removeEventListener("popstate", onPopState);
    }
    stack.length = 0;
  }

  return {
    push,
    remove,
    destroy,
    size: () => stack.length,
    depth: () => committedDepth,
  };
}

const defaultBackStack = createBackStack();

export function pushBackOverlay(key, onBack) {
  defaultBackStack.push(key, onBack);
}

export function removeBackOverlay(key) {
  defaultBackStack.remove(key);
}
