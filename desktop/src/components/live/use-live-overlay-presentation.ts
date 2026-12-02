import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import {
  collapseGraceMs,
  modelFromLiveView,
  overlaySurface,
  previewOverlayFrame,
  successVisibleMs,
} from "@/components/live/live-overlay-state";
import { createNativeSurfaceSync } from "@/components/live/native-surface-sync";
import type { LiveOverlayView } from "@/lib/live-session";

const setNativeOverlaySurface = createNativeSurfaceSync(async ({ surface }) => {
  if (!isTauri()) return;
  await invoke("set_live_overlay_surface", { surface });
});

export function useLiveOverlayPresentation(view: LiveOverlayView) {
  const model = modelFromLiveView(view);
  const [expanded, setExpanded] = useState(false);
  const [successVisible, setSuccessVisible] = useState(false);
  const previousStatusRef = useRef(view.status);
  const collapseTimerRef = useRef<number | undefined>(undefined);
  const successTimerRef = useRef<number | undefined>(undefined);
  const native = isTauri();
  const hasCopyableFinal = model.hasFinalText;
  const surface = overlaySurface(model, expanded, successVisible && hasCopyableFinal);
  const hiddenIdle = view.visibility === "hidden" && model.phase === "idle";
  const [previewPointerWithin, setPreviewPointerWithin] = useState(false);
  // Native reveal is part of the first session snapshot even if the pointer
  // or the first-run hold revealed the island before this webview mounted.
  const revealed =
    (native ? view.revealed : previewPointerWithin) || model.phase !== "idle" || successVisible;
  const rootFrameStyle: CSSProperties | undefined = native
    ? undefined
    : previewOverlayFrame(surface, model);

  const clearSuccessTimer = useCallback(() => {
    if (successTimerRef.current === undefined) return;
    window.clearTimeout(successTimerRef.current);
    successTimerRef.current = undefined;
  }, []);

  const cancelCollapse = useCallback(() => {
    if (collapseTimerRef.current === undefined) return;
    window.clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = undefined;
  }, []);

  const openIdleIsland = useCallback(() => {
    cancelCollapse();
    setExpanded(true);
  }, [cancelCollapse]);

  const scheduleIdleCollapse = useCallback(() => {
    cancelCollapse();
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = undefined;
      setExpanded(false);
    }, collapseGraceMs);
  }, [cancelCollapse]);

  useEffect(() => {
    if (model.phase === "idle") return;
    cancelCollapse();
    setExpanded(false);
  }, [cancelCollapse, model.phase]);

  // Native hit testing uses the last requested frame even after the pill
  // retracts. Retire the larger controls when native withdraws idle reveal.
  const retireIdleExpansion = hiddenIdle || (native && !revealed);
  useLayoutEffect(() => {
    if (!retireIdleExpansion) return;
    cancelCollapse();
    setExpanded(false);
  }, [cancelCollapse, retireIdleExpansion]);

  useEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = view.status;
    if (view.status !== "idle") {
      clearSuccessTimer();
      setSuccessVisible(false);
    } else if (previousStatus !== "idle" && hasCopyableFinal) {
      clearSuccessTimer();
      setSuccessVisible(true);
      successTimerRef.current = window.setTimeout(() => {
        successTimerRef.current = undefined;
        setSuccessVisible(false);
      }, successVisibleMs);
    }
  }, [clearSuccessTimer, hasCopyableFinal, view.status]);

  useEffect(() => {
    if (hiddenIdle) return;
    setNativeOverlaySurface({ surface });
  }, [hiddenIdle, surface]);

  useEffect(() => {
    return () => {
      cancelCollapse();
      clearSuccessTimer();
    };
  }, [cancelCollapse, clearSuccessTimer]);

  return {
    hiddenIdle,
    model,
    native,
    openIdleIsland,
    revealed,
    rootFrameStyle,
    setPreviewPointerWithin: (within: boolean) => {
      if (!native) setPreviewPointerWithin(within);
    },
    scheduleIdleCollapse,
    surface,
  };
}
