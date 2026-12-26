// What every dithered drawing needs: frames while something moves, and where the
// pointer is.

export type Spot = { x: number; y: number };
export type Pointer = Spot & { on: boolean };

// Runs step for every frame while something moves, and for a few seconds after
// the last wake, then not at all: a page left open must cost nothing. The clock
// it passes on slows down before it stops. Something alive never quite stops: it
// goes on at a few frames a second for as long as it can be seen.
export function frames(
  field: HTMLElement,
  signal: AbortSignal,
  { calm = false, alive = false },
  step: (dt: number, clock: number) => boolean,
): () => void {
  let raf = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    last = 0,
    until = 0,
    clock = 0,
    speed = 0,
    seen = true;
  const request = () => {
    raf = requestAnimationFrame(frame);
  };
  function frame(now: number): void {
    // 60 a second is plenty, also on a faster screen.
    if (now - last < 11) return request();
    raf = 0;
    const dt = Math.min(0.08, (now - last) / 1000);
    last = now;
    const awake = now < until;
    speed += ((awake || alive ? 1 : 0) - speed) * (1 - Math.exp(-dt * 1.6));
    clock += dt * speed;
    const busy = step(dt, clock) || awake;
    if (calm || !(busy || speed > 0.02)) return busy ? request() : undefined;
    if (busy || !alive) request();
    else if (seen && !document.hidden) timer = setTimeout(request, 40);
  }
  function wake(): void {
    if (!calm) until = performance.now() + 5000;
    if (raf || !seen || document.hidden || signal.aborted) return;
    clearTimeout(timer);
    request();
  }
  const watcher = new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    if (seen) wake();
  });
  watcher.observe(field);
  document.addEventListener("visibilitychange", wake, { signal });
  signal.addEventListener("abort", () => {
    watcher.disconnect();
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  });
  return wake;
}

// Follows the pointer across a field.
export function follow(
  field: HTMLElement,
  signal: AbortSignal,
  moved: () => void,
): Pointer & { place(e: MouseEvent): Spot } {
  const place = (e: MouseEvent) => {
    const f = field.getBoundingClientRect();
    return { x: e.clientX - f.left, y: e.clientY - f.top };
  };
  const ptr = { x: 0, y: 0, on: false, place };
  const away = () => {
    ptr.on = false;
    moved();
  };
  field.addEventListener(
    "pointermove",
    (e) => {
      Object.assign(ptr, place(e));
      ptr.on = e.pointerType !== "touch" || e.pressure > 0;
      moved();
    },
    { signal },
  );
  field.addEventListener("pointerleave", away, { signal });
  field.addEventListener("pointercancel", away, { signal });
  addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType === "touch") away();
    },
    { signal },
  );
  return ptr;
}
