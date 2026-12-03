"use client";

// =============================================================
// InfoMode — the ONE "page help" toggle for the whole /admin back end.
//
// The founder's rule (29 Nov 2026): the back end stays CLEAN. All the
// explanatory blurb — the "this is how this page works" paragraphs, the
// little tips under fields, the page descriptions — is HIDDEN by default.
// A single ⓘ button sits in the top-right corner of every admin page; tap
// it and every blurb on the page reappears, tap it again and they all go.
//
// How to use it when building a page:
//   • Wrap any explanatory blurb in <Hint> … </Hint>. It renders nothing
//     until the ⓘ is on, and keeps your own markup/styling untouched.
//   • AdminPageHeader's `description` is already wired to this — a page
//     description shows only when the ⓘ is on, no extra work needed.
//
// The choice is remembered per browser (localStorage), so a staff member
// who likes the help on keeps it on. Default is OFF — clean.
// =============================================================

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Info } from "lucide-react";

const KEY = "nd_admin_info_v1";

const InfoCtx = createContext<{ on: boolean; toggle: () => void }>({
  on: false,
  toggle: () => {},
});

export function InfoModeProvider({ children }: { children: ReactNode }) {
  // Default OFF. We only flip it on after reading localStorage so the first
  // server-rendered paint matches (blurbs hidden), avoiding a flash.
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      setOn(localStorage.getItem(KEY) === "1");
    } catch {
      /* private mode / blocked storage — stay off */
    }
  }, []);
  const toggle = () =>
    setOn((v) => {
      const next = !v;
      try {
        localStorage.setItem(KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  return <InfoCtx.Provider value={{ on, toggle }}>{children}</InfoCtx.Provider>;
}

export function useInfoMode() {
  return useContext(InfoCtx);
}

/**
 * Wrap explanatory blurb so it only shows when the ⓘ is on. Renders your
 * children exactly as given (no wrapper element), so existing styling is
 * untouched; renders nothing when help is off.
 */
export function Hint({ children }: { children: ReactNode }) {
  const { on } = useInfoMode();
  if (!on) return null;
  return <>{children}</>;
}

/**
 * The ⓘ button — fixed in the top-right corner of the viewport, on every
 * admin page. Teal when help is on, quiet when off.
 */
export function InfoToggle() {
  const { on, toggle } = useInfoMode();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      aria-label={on ? "Hide page help" : "Show page help"}
      title={on ? "Hide page help" : "Show page help"}
      className={`fixed right-4 top-4 z-50 flex h-9 w-9 items-center justify-center rounded-full border shadow-lg transition ${
        on
          ? "border-plonkTeal bg-plonkTeal text-ink"
          : "border-cream/25 bg-ink/80 text-cream/60 backdrop-blur hover:border-cream/50 hover:text-cream"
      }`}
    >
      <Info className="h-[18px] w-[18px]" strokeWidth={2.4} />
    </button>
  );
}
