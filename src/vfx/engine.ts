import type { VfxPreset } from "./presets.ts";

/**
 * Motor de partículas en Canvas 2D con blending aditivo. Sin dependencias.
 *
 * Presupuesto: pool preasignado de 600 partículas y cero allocs en el loop —
 * compite por GPU con el HandLandmarker y no puede permitirse GC hiccups.
 */
const MAX_PARTICLES = 600;
/** Los tamaños de preset están calibrados a esta altura de canvas. */
const REF_HEIGHT = 800;

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageMs: number;
  lifeMs: number;
  size: number;
  color: string;
  flicker: number;
  drag: number;
  gravity: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class VfxEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pool: Particle[] = [];
  private raf = 0;
  private last = 0;
  private flashColor = "";
  private flashLeftMs = 0;
  private flashTotalMs = 1;
  private readonly reduced: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({
        active: false, x: 0, y: 0, vx: 0, vy: 0, ageMs: 0, lifeMs: 1,
        size: 1, color: "#fff", flicker: 0, drag: 0, gravity: 0,
      });
    }
    this.reduced =
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.raf = requestAnimationFrame(this.tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
  }

  /**
   * Dispara un preset en (x, y) en coordenadas 0..1 del canvas — el mismo
   * espacio que los landmarks, porque el canvas se espeja por CSS igual que el
   * vídeo.
   */
  fire(p: VfxPreset, x: number, y: number): void {
    const count = this.reduced ? p.count >> 2 : p.count;
    let spawned = 0;
    for (const part of this.pool) {
      if (spawned >= count) break;
      if (part.active) continue;
      this.spawn(part, p, x, y);
      spawned++;
    }
    // Variante sobria con prefers-reduced-motion: sin flash.
    if (p.flash && !this.reduced) {
      this.flashColor = p.flash.color;
      this.flashLeftMs = p.flash.ms;
      this.flashTotalMs = p.flash.ms;
    }
  }

  private spawn(part: Particle, p: VfxPreset, x: number, y: number): void {
    const r = Math.random;
    let angle: number;
    let speed = lerp(p.speed[0], p.speed[1], r());

    switch (p.emitter) {
      case "jet":
        angle = -Math.PI / 2 + (r() - 0.5) * 0.9;
        break;
      case "ring":
        angle = r() * Math.PI * 2;
        speed = lerp(p.speed[1] * 0.85, p.speed[1], r()); // banda estrecha ⇒ anillo
        break;
      case "arc":
        angle = r() * Math.PI * 2;
        break;
      case "rise":
        angle = -Math.PI / 2 + (r() - 0.5) * 0.5;
        break;
      default:
        angle = r() * Math.PI * 2;
    }

    part.active = true;
    part.x = x;
    part.y = y;
    part.vx = Math.cos(angle) * speed * (p.emitter === "arc" ? 1.6 : 1);
    part.vy = Math.sin(angle) * speed;
    part.ageMs = 0;
    part.lifeMs = lerp(p.lifeMs[0], p.lifeMs[1], r());
    part.size = lerp(p.size[0], p.size[1], r());
    part.color = p.palette[(r() * p.palette.length) | 0];
    part.flicker = p.flicker;
    part.drag = p.drag;
    part.gravity = p.gravity;
  }

  private tick = (t: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = this.last ? Math.min(50, t - this.last) : 16;
    this.last = t;
    const dtS = dt / 1000;

    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";

    const sizeScale = h / REF_HEIGHT;
    for (const p of this.pool) {
      if (!p.active) continue;
      p.ageMs += dt;
      if (p.ageMs >= p.lifeMs) {
        p.active = false;
        continue;
      }
      const dragK = Math.exp(-p.drag * dtS);
      p.vx *= dragK;
      p.vy = p.vy * dragK + p.gravity * dtS;
      p.x += p.vx * dtS * (h / w); // velocidad en alturas/s → normalizada a x
      p.y += p.vy * dtS;

      const lifeT = 1 - p.ageMs / p.lifeMs;
      let alpha = lifeT;
      if (p.flicker > 0) alpha *= 1 - p.flicker * Math.random();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.size * sizeScale * (0.5 + lifeT * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.flashLeftMs > 0) {
      this.flashLeftMs -= dt;
      ctx.globalAlpha = Math.max(0, this.flashLeftMs / this.flashTotalMs) * 0.35;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  };
}
