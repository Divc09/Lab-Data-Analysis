// Springs for everything that moves on a canvas: each number runs to its target and can be redirected at any moment.
import { motionOff, fontNow } from './layout.js';
import { S } from './state.js';

export class Spring {
  constructor(value, stiffness = 170, damping = 22) { this.c = value; this.t = value; this.v = 0; this.k = stiffness; this.d = damping; }
  step(dt) {
    const f = S.ui?.motion === 'calm' ? 2.2 : 1; // calm: the same way, quicker and without overshoot
    this.v += ((this.t - this.c) * this.k * f - this.v * this.d * f * (f > 1 ? 1.3 : 1)) * dt; this.c += this.v * dt;
    const near = 1e-4 * Math.max(1e-9, Math.abs(this.t), Math.abs(this.c));
    if (Math.abs(this.t - this.c) <= near && Math.abs(this.v) <= near * 20) { this.c = this.t; this.v = 0; return false; }
    return true;
  }
}
const moving = new Set();
let last = 0, running = false;
function tick(now) {
  const dt = Math.min(0.032, (now - last) / 1000 || 0.016); last = now;
  for (const p of moving) if (!p.host.isConnected || !p.step(dt / 2) & !p.step(dt / 2)) moving.delete(p);
  if (moving.size) requestAnimationFrame(tick); else running = false;
}
// `picture` needs host and step(dt) -> still moving?
export function run(picture) { moving.add(picture); if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); } }

// A canvas that keeps its springs between redraws, so new data slide over from the old.
export class Picture {
  constructor(paint) {
    this.springs = {}; this.paint = paint;
    this.canvas = document.createElement('canvas'); this.g = this.canvas.getContext('2d');
    this.host = document.createElement('div'); this.host.className = 'pic'; this.host.append(this.canvas);
    new ResizeObserver(() => {
      const w = this.host.clientWidth, h = this.host.clientHeight, q = devicePixelRatio;
      if (w < 20 || h < 20 || (w === this.w && h === this.h && q === this.q)) return;
      Object.assign(this, { w, h, q }); this.canvas.width = Math.round(w * q); this.canvas.height = Math.round(h * q);
      this.draw(); run(this);
    }).observe(this.host);
  }
  s(key, target, from) {
    if (!Number.isFinite(target)) return target;
    const q = this.springs[key] ??= new Spring(from ?? target);
    if (motionOff() || !Number.isFinite(q.c)) { q.c = target; q.v = 0; }
    q.t = target;
    return q.c;
  }
  step(dt) { let on = false; for (const k in this.springs) if (this.springs[k].step(dt)) on = true; this.draw(); return on; }
  draw() {
    if (!this.w) return;
    const g = this.g; g.setTransform(this.q, 0, 0, this.q, 0, 0); g.clearRect(0, 0, this.w, this.h);
    g.globalAlpha = 1; g.lineWidth = 1; g.setLineDash([]); g.textBaseline = 'alphabetic'; g.font = `12px ${fontNow()}`;
    this.paint(this, g, this.w, this.h);
  }
}
const themeListeners = new Set();
let palette = null, probe = null;
// Stands where a plot would, to ask the page which colours plots have now.
export function plotProbe() {
  if (!probe?.isConnected) { probe = document.createElement('i'); probe.className = 'plots'; probe.hidden = true; document.body.append(probe); }
  return probe;
}
// Everything drawn on a canvas looks its colours up again.
export function recolour() { palette = null; themeListeners.forEach((fn) => fn()); }
export const onColours = (fn) => { themeListeners.add(fn); return () => themeListeners.delete(fn); };
export function colours() {
  if (palette) return palette;
  const css = getComputedStyle(plotProbe()), v = (n) => css.getPropertyValue(n).trim();
  return (palette = { ink: v('--ink'), mut: v('--mute'), grid: v('--rule'), soft: v('--soft'), d1: v('--d1'), d2: v('--d2'), d3: v('--d3'), fit: v('--dfit'), note: v('--care'), acc: v('--key') });
}
