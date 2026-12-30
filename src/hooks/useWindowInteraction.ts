import { useCallback, useEffect, useMemo, useRef } from "react";
import type React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime, weatherIpc } from "@/services/ipc";
import { useWeatherStore } from "@/stores/useWeatherStore";

const INTERACTIVE_SELECTOR =
  "button, a, input, select, textarea, [data-no-drag]";

const DEFAULT_DRAG_THRESHOLD_PX = 5;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target) return false;
  if (target instanceof Element) {
    return target.closest(INTERACTIVE_SELECTOR) !== null;
  }
  if (target instanceof Node && target.parentElement) {
    return target.parentElement.closest(INTERACTIVE_SELECTOR) !== null;
  }
  return false;
}

export type WindowResizeDirection =
  | "SouthEast"
  | "East"
  | "South"
  | "West"
  | "North";

export interface UseWindowDragOrClickOptions {
  locked: boolean;
  onBodyClick?: () => void;
  thresholdPx?: number;
}

export interface WindowDragOrClickHandlers {
  onMouseDown: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseMove: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseUp: (e: React.MouseEvent<HTMLElement>) => void;
}

interface PointerTrackingState {
  active: boolean;
  dragged: boolean;
  startX: number;
  startY: number;
}

/**
 * Zero-conflict drag-or-click hook for desktop widget surfaces.
 * - Ignores interactive elements (`button, a, input, select, textarea, [data-no-drag]`).
 * - Moves the Tauri window via `startDragging()` once pointer travel exceeds 5px (unless locked).
 * - Fires `onBodyClick` only on clean left-button clicks within the threshold.
 */
export function useWindowDragOrClick({
  locked,
  onBodyClick,
  thresholdPx = DEFAULT_DRAG_THRESHOLD_PX,
}: UseWindowDragOrClickOptions): WindowDragOrClickHandlers {
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  const onBodyClickRef = useRef(onBodyClick);
  onBodyClickRef.current = onBodyClick;

  const thresholdRef = useRef(thresholdPx);
  thresholdRef.current = thresholdPx;

  const pointerRef = useRef<PointerTrackingState>({
    active: false,
    dragged: false,
    startX: 0,
    startY: 0,
  });

  useEffect(() => {
    const resetPointer = () => {
      pointerRef.current.active = false;
      pointerRef.current.dragged = false;
    };
    window.addEventListener("blur", resetPointer);
    return () => {
      window.removeEventListener("blur", resetPointer);
    };
  }, []);

  const onMouseDown = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) {
      return;
    }
    if (isInteractiveTarget(e.target)) {
      pointerRef.current.active = false;
      pointerRef.current.dragged = false;
      return;
    }

    pointerRef.current = {
      active: true,
      dragged: false,
      startX: e.clientX,
      startY: e.clientY,
    };
  }, []);

  const onMouseMove = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const state = pointerRef.current;
    if (!state.active || state.dragged) {
      return;
    }

    // Left button was released outside the element or window
    if ((e.buttons & 1) === 0) {
      state.active = false;
      state.dragged = false;
      return;
    }

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (Math.hypot(dx, dy) > thresholdRef.current) {
      state.dragged = true;
      state.active = false;

      if (!lockedRef.current && isTauriRuntime()) {
        void getCurrentWindow()
          .startDragging()
          .catch(() => {
            // Best-effort drag initiation in desktop shell
          });
      }
    }
  }, []);

  const onMouseUp = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) {
      return;
    }

    const state = pointerRef.current;
    const wasActive = state.active;
    const wasDragged = state.dragged;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    state.active = false;
    state.dragged = false;

    if (!wasActive || wasDragged) {
      return;
    }
    if (isInteractiveTarget(e.target)) {
      return;
    }
    if (Math.hypot(dx, dy) <= thresholdRef.current) {
      onBodyClickRef.current?.();
    }
  }, []);

  return useMemo(
    () => ({ onMouseDown, onMouseMove, onMouseUp }),
    [onMouseDown, onMouseMove, onMouseUp]
  );
}

/**
 * Direct drag handle hook for explicit window header bars.
 * Starts window dragging immediately on primary mouse down if unlocked
 * and target is not an interactive control.
 */
export function useDirectDragHandle(locked: boolean): {
  onMouseDown: (e: React.MouseEvent<HTMLElement>) => void;
} {
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  const onMouseDown = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) {
      return;
    }
    if (lockedRef.current) {
      return;
    }
    if (isInteractiveTarget(e.target)) {
      return;
    }
    if (!isTauriRuntime()) {
      return;
    }

    e.preventDefault();
    void getCurrentWindow()
      .startDragging()
      .catch(() => {
        // Ignore if native window drag cannot start
      });
  }, []);

  return useMemo(() => ({ onMouseDown }), [onMouseDown]);
}

/**
 * Initiates a Tauri native resize drag safely when running in desktop mode
 * and window position/bounds are not locked.
 */
export async function startWindowResize(
  direction: WindowResizeDirection,
  lockedOverride?: boolean
): Promise<void> {
  const isLocked =
    lockedOverride !== undefined
      ? lockedOverride
      : useWeatherStore.getState().settings.positionLocked;

  if (isLocked || !isTauriRuntime()) {
    return;
  }

  try {
    await getCurrentWindow().startResizeDragging(direction);
  } catch {
    // Ignore native resize errors when window cannot be resized
  }
}

export interface UseWindowLifecycleOptions {
  isContextMenuOpen?: boolean;
  onCloseContextMenu?: () => void;
}

/**
 * Manages global window focus/visibility state, periodic weather auto-refresh
 * (pausing when hidden or disabled), debounced window bounds persistence,
 * and global Escape key navigation (context menu -> detail -> expanded -> compact).
 */
export function useAutoRefreshAndWindowLifecycle(
  options?: UseWindowLifecycleOptions
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const autoRefreshMinutes = useWeatherStore(
    (s) => s.settings.autoRefreshMinutes
  );
  const windowVisible = useWeatherStore((s) => s.windowVisible);
  const activeCityId = useWeatherStore((s) => s.activeCityId);
  const isTauri = useWeatherStore((s) => s.isTauri);

  // 1. Track window focus/blur and document visibility state
  useEffect(() => {
    const syncFocusState = () => {
      const visible = document.visibilityState === "visible";
      const focused = visible ? document.hasFocus() : false;
      useWeatherStore.getState().setWindowFocusState(focused, visible);
    };

    const handleFocus = () => {
      useWeatherStore
        .getState()
        .setWindowFocusState(true, document.visibilityState === "visible");
    };

    const handleBlur = () => {
      useWeatherStore
        .getState()
        .setWindowFocusState(false, document.visibilityState === "visible");
    };

    syncFocusState();
    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", syncFocusState);

    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", syncFocusState);
    };
  }, []);

  // 2. Persist Tauri window bounds (debounced) when moved or resized
  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let disposed = false;
    let saveTimer: number | null = null;
    const unlisteners: Array<() => void> = [];

    const scheduleSave = () => {
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
      }
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void weatherIpc.saveWindowBounds().catch(() => {
          // Non-critical persistence error
        });
      }, 450);
    };

    const win = getCurrentWindow();
    void Promise.all([
      win.onMoved(() => scheduleSave()),
      win.onResized(() => scheduleSave()),
    ])
      .then((fns) => {
        if (disposed) {
          fns.forEach((fn) => fn());
        } else {
          unlisteners.push(...fns);
        }
      })
      .catch(() => {
        // Ignore if native event listeners are unavailable
      });

    return () => {
      disposed = true;
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
      }
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  // 3. Auto-refresh weather interval (pauses when minutes === 0 or window is hidden)
  useEffect(() => {
    if (
      !isTauri ||
      !windowVisible ||
      activeCityId === null ||
      !Number.isFinite(autoRefreshMinutes) ||
      autoRefreshMinutes <= 0
    ) {
      return;
    }

    const intervalMs = Math.max(1, autoRefreshMinutes) * 60_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        return;
      }
      void useWeatherStore.getState().refreshActiveCity();
    }, intervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [isTauri, windowVisible, activeCityId, autoRefreshMinutes]);

  // 4. Global Escape key handling: close context menu first, otherwise detail -> expanded -> compact
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) {
        return;
      }

      const opts = optionsRef.current;
      if (opts?.isContextMenuOpen) {
        e.preventDefault();
        opts.onCloseContextMenu?.();
        return;
      }

      // If a ContextMenu is mounted in the DOM without explicit options wiring,
      // allow its own Escape listener to close it without changing window mode.
      if (document.querySelector('[data-weather-context-menu="true"]')) {
        return;
      }

      const { windowMode, setWindowMode } = useWeatherStore.getState();
      if (windowMode === "detail") {
        e.preventDefault();
        void setWindowMode("expanded");
      } else if (windowMode === "expanded") {
        e.preventDefault();
        void setWindowMode("compact");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);
}
