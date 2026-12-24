import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Ferramentas comuns às duas cenas 3D do site. */

export const lerp = THREE.MathUtils.lerp;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };

/* ---------- Texturas geradas em canvas ---------- */

export function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function speckle(g: CanvasRenderingContext2D, size: number, base: number, spread: number, blobs: number, rnd: () => number) {
  g.fillStyle = `rgb(${base},${base},${base})`;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < blobs; i++) {
    const r = 20 + rnd() * 130, v = base + (rnd() - 0.5) * spread * 2;
    // Repete nas bordas para o ladrilho não ter emenda.
    const x = rnd() * size, y = rnd() * size;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const cx = x + ox, cy = y + oy;
      if (cx < -r || cy < -r || cx > size + r || cy > size + r) continue;
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(${v},${v},${v},.35)`);
      grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * spread * 0.5;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

/* ---------- Iluminação por ambiente: galpão com luminárias lineares ---------- */

export function hallEnvironment(renderer: THREE.WebGLRenderer, wall = 0x34383d, ground = 0x4d5053) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 24), new THREE.MeshBasicMaterial({ color: wall, side: THREE.BackSide }));
  room.position.y = 5;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 24), new THREE.MeshBasicMaterial({ color: ground }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.95;
  env.add(room, floor);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 14.4, 15) });
  const side = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3.8, 4.4) });
  for (const z of [-7, -2, 3, 8]) for (const x of [-9, 0, 9]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(6, 0.1, 0.5), lamp);
    m.position.set(x, 9.5, z);
    env.add(m);
  }
  const win = new THREE.Mesh(new THREE.BoxGeometry(24, 2, 0.1), side);
  win.position.set(0, 6.5, 11.8);
  env.add(win);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.02);
  pmrem.dispose();
  env.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  return target;
}

/* ---------- Geometria ---------- */

export const move = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);
export function merged(parts: THREE.BufferGeometry[]) {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  return mergeGeometries(flat)!;
}
