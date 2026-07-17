import { useCallback, useEffect, useRef, useState } from "react";

interface Options {
  count: number;
  /** Altura supuesta para una fila que aún no se ha medido. */
  estimate: number;
  overscan?: number;
}

export interface Virtual {
  scrollRef: (el: HTMLElement | null) => void;
  measureRef: (index: number) => (el: HTMLElement | null) => void;
  /** Rango a renderizar, [start, end). */
  start: number;
  end: number;
  /** Alto total del contenido con las filas ya medidas. */
  totalHeight: number;
  /** Desplazamiento del primer elemento renderizado. */
  offsetTop: number;
}

/**
 * Virtualización con altura variable medida.
 *
 * La altura fija no sirve: una fila de 2 sellos ocupa una línea de iconos y la
 * de 30 (Kekkaimon Gofūjutsu) ocupa cuatro, así que hay más del triple de
 * diferencia entre filas reales.
 */
export function useVirtualList({ count, estimate, overscan = 6 }: Options): Virtual {
  const scrollEl = useRef<HTMLElement | null>(null);
  const heights = useRef<number[]>([]);
  const [, bump] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);

  if (heights.current.length !== count) {
    const next = new Array<number>(count).fill(estimate);
    for (let i = 0; i < Math.min(heights.current.length, count); i++) next[i] = heights.current[i];
    heights.current = next;
  }

  // Los listeners se enganchan en el propio callback de la ref, no en un efecto:
  // así no dependen de que la ref ya esté asignada cuando el efecto corre.
  const detach = useRef<(() => void) | null>(null);
  const scrollRef = useCallback((el: HTMLElement | null) => {
    detach.current?.();
    detach.current = null;
    scrollEl.current = el;
    if (!el) return;

    setViewport(el.clientHeight);
    setScrollTop(el.scrollTop);

    const onScroll = () => setScrollTop(el.scrollTop);
    const ro = new ResizeObserver(() => setViewport(el.clientHeight));
    el.addEventListener("scroll", onScroll, { passive: true });
    ro.observe(el);

    detach.current = () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, []);

  useEffect(() => () => detach.current?.(), []);

  const measureRef = useCallback(
    (index: number) => (el: HTMLElement | null) => {
      if (!el) return;
      const h = el.getBoundingClientRect().height;
      if (h > 0 && Math.abs(heights.current[index] - h) > 0.5) {
        heights.current[index] = h;
        bump((n) => n + 1);
      }
    },
    [],
  );

  // Sumas de prefijos. Con ~366 filas recalcular cada scroll es trivial y evita
  // mantener una estructura incremental que habría que invalidar al re-medir.
  const prefix = new Array<number>(count + 1);
  prefix[0] = 0;
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + heights.current[i];

  const firstVisible = (() => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (prefix[mid + 1] <= scrollTop) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  })();

  const lastVisible = (() => {
    const bottom = scrollTop + viewport;
    let i = firstVisible;
    while (i < count && prefix[i] < bottom) i++;
    return i;
  })();

  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(count, lastVisible + overscan);

  return { scrollRef, measureRef, start, end, totalHeight: prefix[count], offsetTop: prefix[start] };
}
