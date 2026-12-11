"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type ThemeAttribute = "class" | `data-${string}`;

export interface ThemeProviderProps {
  children: ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
  attribute?: ThemeAttribute;
  enableSystem?: boolean;
  disableTransitionOnChange?: boolean;
}

export interface UseThemeResult {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme | ((prev: Theme) => Theme)) => void;
}

const MEDIA_QUERY = "(prefers-color-scheme: dark)";

const DEFAULT_CONTEXT_VALUE: UseThemeResult = {
  theme: "dark",
  resolvedTheme: "dark",
  setTheme: () => {},
};

const ThemeContext = createContext<UseThemeResult | null>(null);

function isValidTheme(value: string | null, enableSystem: boolean): value is Theme {
  if (value === "light" || value === "dark") return true;
  if (value === "system" && enableSystem) return true;
  return false;
}

function readStoredTheme(storageKey: string, enableSystem: boolean): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    return isValidTheme(raw, enableSystem) ? raw : null;
  } catch {
    return null;
  }
}

function subscribeSystemTheme(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const media = window.matchMedia(MEDIA_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getSystemThemeSnapshot(): ResolvedTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia(MEDIA_QUERY).matches ? "dark" : "light";
}

function getSystemThemeServerSnapshot(): ResolvedTheme {
  return "dark";
}

function disableTransitions(): () => void {
  const css = document.createElement("style");
  css.appendChild(
    document.createTextNode(
      "*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}",
    ),
  );
  document.head.appendChild(css);

  return () => {
    window.getComputedStyle(document.body);
    setTimeout(() => {
      css.remove();
    }, 1);
  };
}

function applyThemeToDocument(
  resolved: ResolvedTheme,
  attribute: ThemeAttribute,
  disableTransitionOnChange: boolean,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;

  const isAlreadyApplied =
    attribute === "class"
      ? root.classList.contains(resolved) &&
        !root.classList.contains(resolved === "dark" ? "light" : "dark")
      : root.getAttribute(attribute) === resolved;

  if (isAlreadyApplied && root.style.colorScheme === resolved) {
    return;
  }

  const restoreTransitions = disableTransitionOnChange ? disableTransitions() : undefined;

  if (attribute === "class") {
    root.classList.remove("light", "dark");
    root.classList.add(resolved);
  } else {
    root.setAttribute(attribute, resolved);
  }
  root.style.colorScheme = resolved;

  restoreTransitions?.();
}

export function ThemeProvider({
  children,
  defaultTheme = "dark",
  storageKey = "theme",
  attribute = "class",
  enableSystem = true,
  disableTransitionOnChange = false,
}: ThemeProviderProps) {
  const listenersRef = useRef(new Set<() => void>());
  const memoryThemeRef = useRef<Theme | null>(null);

  const subscribeTheme = useCallback(
    (listener: () => void) => {
      listenersRef.current.add(listener);
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === storageKey) {
          listener();
        }
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listenersRef.current.delete(listener);
        window.removeEventListener("storage", onStorage);
      };
    },
    [storageKey],
  );

  const getThemeSnapshot = useCallback((): Theme => {
    return readStoredTheme(storageKey, enableSystem) ?? memoryThemeRef.current ?? defaultTheme;
  }, [storageKey, enableSystem, defaultTheme]);

  const getThemeServerSnapshot = useCallback((): Theme => {
    return defaultTheme;
  }, [defaultTheme]);

  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeServerSnapshot);
  const systemTheme = useSyncExternalStore(
    subscribeSystemTheme,
    getSystemThemeSnapshot,
    getSystemThemeServerSnapshot,
  );

  const resolvedTheme: ResolvedTheme =
    theme === "system"
      ? enableSystem
        ? systemTheme
        : defaultTheme === "light"
          ? "light"
          : "dark"
      : theme;

  useEffect(() => {
    applyThemeToDocument(resolvedTheme, attribute, disableTransitionOnChange);
  }, [resolvedTheme, attribute, disableTransitionOnChange]);

  const setTheme = useCallback(
    (value: Theme | ((prev: Theme) => Theme)) => {
      const current = getThemeSnapshot();
      const next = typeof value === "function" ? value(current) : value;
      const normalized: Theme = next === "system" && !enableSystem ? defaultTheme : next;

      memoryThemeRef.current = normalized;
      try {
        window.localStorage.setItem(storageKey, normalized);
      } catch {
        // Ignore storage errors in restricted environments
      }
      for (const listener of listenersRef.current) {
        listener();
      }
    },
    [defaultTheme, enableSystem, getThemeSnapshot, storageKey],
  );

  const contextValue = useMemo<UseThemeResult>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
    }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext.Provider value={contextValue}>{children}</ThemeContext.Provider>;
}

export function useTheme(): UseThemeResult {
  const ctx = useContext(ThemeContext);
  return ctx ?? DEFAULT_CONTEXT_VALUE;
}
