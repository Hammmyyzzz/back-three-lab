import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A table box that scrolls sideways when the table is wider than the page. When columns are hidden off the
 * right edge it says so above the table (where it is seen before a long table), at every screen width.
 */
export function Scroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);   // the table is wider than its box
  const [more, setMore] = useState(false);   // and there is still some of it off to the right
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      setWide(el.scrollWidth - el.clientWidth > 2);
      setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", check, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", check); };
  }, []);
  return (
    <>
      {wide && <p className="scroll-hint" aria-hidden="true" style={{ visibility: more ? "visible" : "hidden" }}>More columns to the right: scroll or swipe the table sideways →</p>}
      <div className={`scroll${more ? " more" : ""}`} ref={ref}>{children}</div>
    </>
  );
}
