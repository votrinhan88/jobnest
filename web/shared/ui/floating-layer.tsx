import { useLayoutEffect, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";

export function FloatingLayer({
  anchor, layer, above = false, children,
}: {
  anchor: RefObject<HTMLElement | null>;
  layer: RefObject<HTMLElement | null>;
  above?: boolean;
  children: ReactElement;
}) {
  useLayoutEffect(() => {
    function position() {
      const element = layer.current;
      const rect = anchor.current?.getBoundingClientRect();
      if (!element || !rect) return;
      const margin = 8;
      const gap = above ? 6 : 4;
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = document.documentElement.clientHeight || window.innerHeight;
      const { width: layerWidth, height: layerHeight } = element.getBoundingClientRect();
      const upper = rect.top - gap - layerHeight;
      const lower = rect.bottom + gap;
      const preferUpper = above
        ? upper >= margin || lower + layerHeight > height - margin
        : lower + layerHeight > height - margin && rect.top > height - rect.bottom;
      const left = above ? rect.left + (rect.width - layerWidth) / 2 : rect.left;
      element.style.setProperty("left", `${Math.max(margin, Math.min(left, width - layerWidth - margin))}px`);
      element.style.setProperty("top", `${Math.max(margin, Math.min(preferUpper ? upper : lower, height - layerHeight - margin))}px`);
    }

    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor, layer, above]);

  return createPortal(children, document.body);
}
