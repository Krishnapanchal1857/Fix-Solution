"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

/** Toggles between the saved light/dark choice. System preference is used until a choice is saved. */
type Theme = "dark" | "light";
const listeners = new Set<() => void>();

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  window.addEventListener("storage", callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

function getSnapshot(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function getServerSnapshot(): Theme {
  return "dark";
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function toggle() {
    const next: Theme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("fs-theme", next);
    } catch {
      /* storage may be unavailable in private mode; the toggle still works for this page view */
    }
    for (const callback of listeners) callback();
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="btn btn-sm btn-ghost shrink-0 px-2.5"
      aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
      title="Toggle light / dark theme"
    >
      {theme === "light" ? <Moon aria-hidden size={16} /> : <Sun aria-hidden size={16} />}
      <span className="hidden sm:inline">{theme === "light" ? "Dark" : "Light"}</span>
    </button>
  );
}
