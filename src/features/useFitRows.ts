// 2026-12-01：按列表可用高度决定每页条数，表头和行高都从实际渲染测量。
// 2026-12-02：用回调 ref 拿到列表节点，节点晚于首次渲染出现时也会重新测量。
import { useCallback, useEffect, useState } from "react";

export function useFitRows(minimum = 8, maximum = 80, source: "viewport" | "container" = "viewport") {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(minimum);
  const ref = useCallback((node: HTMLElement | null) => setElement(node), []);

  useEffect(() => {
    if (!element) return;
    const update = () => {
      const header = element.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const row = element.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
      if (!row) return;
      const available = source === "container"
        ? element.clientHeight
        : window.innerHeight - element.getBoundingClientRect().top - 20;
      const next = Math.floor((available - header) / row);
      setCount(Math.max(minimum, Math.min(maximum, Number.isFinite(next) ? next : minimum)));
    };
    update();
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [element, minimum, maximum, source]);

  return { ref, count };
}
