"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/components/auth-provider";

interface ScrollSnapshot {
  container: number;
  window: number;
}

function getSnapshot(): ScrollSnapshot {
  return {
    container: document.querySelector<HTMLElement>("[data-app-scroll-container]")?.scrollTop ?? 0,
    window: window.scrollY,
  };
}

export function AppStatePersistence() {
  const { user, loading } = useAuth();
  const restoredRef = useRef(false);

  useEffect(() => {
    if (loading) return;

    const userId = user?.id ?? "guest";
    const getKey = () =>
      `kadsamis:scroll:${userId}:${window.location.pathname}${window.location.search}`;
    let saveTimer: number | undefined;
    const saveNow = () => {
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      try {
        window.sessionStorage.setItem(getKey(), JSON.stringify(getSnapshot()));
      } catch (error) {
        console.warn("Unable to preserve page scroll position", error);
      }
    };
    const saveSoon = () => {
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(saveNow, 120);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") saveNow();
    };

    document.addEventListener("scroll", saveSoon, true);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", saveNow);

    let restoreTimer: number | undefined;
    let stopRestore = () => {};
    let restorationInProgress = false;
    if (!restoredRef.current) {
      restoredRef.current = true;
      try {
        const saved = window.sessionStorage.getItem(getKey());
        if (saved) {
          const snapshot = JSON.parse(saved) as ScrollSnapshot;
          let attempts = 0;
          let userMoved = false;
          restorationInProgress = true;
          stopRestore = () => {
            if (restoreTimer !== undefined) window.clearTimeout(restoreTimer);
            window.removeEventListener("wheel", markUserMoved);
            window.removeEventListener("touchstart", markUserMoved);
            window.removeEventListener("keydown", markUserMoved);
            restorationInProgress = false;
          };
          const markUserMoved = () => {
            userMoved = true;
            stopRestore();
          };
          const restore = () => {
            if (userMoved || attempts >= 20) {
              stopRestore();
              return;
            }
            const container = document.querySelector<HTMLElement>("[data-app-scroll-container]");
            if (container) container.scrollTop = snapshot.container;
            window.scrollTo(0, snapshot.window);
            attempts += 1;
            if (attempts < 20) restoreTimer = window.setTimeout(restore, 250);
            else stopRestore();
          };

          window.addEventListener("wheel", markUserMoved, { passive: true });
          window.addEventListener("touchstart", markUserMoved, { passive: true });
          window.addEventListener("keydown", markUserMoved);
          restore();
        }
      } catch (error) {
        console.warn("Unable to restore page scroll position", error);
      }
    }

    return () => {
      saveNow();
      const restoreInterrupted = restorationInProgress;
      stopRestore();
      if (restoreInterrupted) restoredRef.current = false;
      document.removeEventListener("scroll", saveSoon, true);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", saveNow);
    };
  }, [loading, user?.id]);

  return null;
}
