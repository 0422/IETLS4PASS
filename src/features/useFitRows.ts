// 2026-12-01：按列表可用高度决定每页条数，表头和行高都从实际渲染测量。
import { useEffect, useState } from "react";

export function useFitRows(container: { current: HTMLElement | null }, minimum = 8, maximum = 80) {
  const [count, setCount] = useState(minimum);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const update = () => {
      const header = element.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const row = element.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
      if (!row) return;
      // 列表顶部到窗口底部的距离就是可用高度，页面不滚动，翻页后位置不变。
      const available = window.innerHeight - element.getBoundingClientRect().top - 20;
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
  }, [container, minimum, maximum]);
  return count;
}
