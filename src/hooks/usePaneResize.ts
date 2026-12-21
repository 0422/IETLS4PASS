// 2026-12-20：两页分别测量参考宽度和权重，指针与键盘共用相邻两栏的限幅及释放逻辑。
import { useRef, type Dispatch, type PointerEvent, type SetStateAction } from "react";

export function resizePair(left: number, right: number, delta: number) {
  const minimum = 1.5;
  const next = Math.min(Math.max(left + delta, minimum), left + right - minimum);
  return [next, left + right - next] as const;
}

export function usePaneResize<K extends string>(weights: Record<K, number>, setWeights: Dispatch<SetStateAction<Record<K, number>>>) {
  const drag = useRef<{ left: K; right: K; startX: number; leftWeight: number; rightWeight: number;
    total: number; width: number; pointerId: number }>();

  function beginResize(event: PointerEvent<HTMLDivElement>, left: K, right: K, total: number, width: number) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { left, right, startX: event.clientX, leftWeight: weights[left] ?? 1,
      rightWeight: weights[right] ?? 1, total, width, pointerId: event.pointerId };
  }

  function moveResize(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    const delta = (event.clientX - current.startX) / Math.max(1, current.width) * current.total;
    const [left, right] = resizePair(current.leftWeight, current.rightWeight, delta);
    setWeights((values) => ({ ...values, [current.left]: left, [current.right]: right }));
  }

  function endResize(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function resizeByKeyboard(delta: number, left: K, right: K) {
    setWeights((values) => {
      const [l, r] = resizePair(values[left] ?? 1, values[right] ?? 1, delta);
      return { ...values, [left]: l, [right]: r };
    });
  }

  return { beginResize, moveResize, endResize, resizeByKeyboard };
}
