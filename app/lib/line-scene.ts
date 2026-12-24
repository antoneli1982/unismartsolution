import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { LINE_END, LINE_START, LineSim, STATION_X, type Scenario, type Status } from "./line-model";

export type View = "geral" | "gargalo";
export type Snapshot = { statuses: Status[]; queue: number; finished: number; seconds: number };
export type LineScene = {
  setScenario(s: Scenario): void;
  setPaused(p: boolean): void;
  setVisible(v: boolean): void;
  setView(v: View): void;
  dispose(): void;
};
type Options = {
  canvas: HTMLCanvasElement;
  labels: HTMLElement[];
  scenario: Scenario;
  reducedMotion: boolean;
  onUpdate(s: Snapshot): void;
};

const BELT_Y = 0.86;
const TOTE = { w: 0.58, d: 0.42, h: 0.26 };
const ROBOT_Z = -1.45;
const lerp = THREE.MathUtils.lerp;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };

/* ---------- Texturas geradas em canvas ---------- */

function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) {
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

function speckle(g: CanvasRenderingContext2D, size: number, base: number, spread: number, blobs: number, rnd: () => number) {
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

function hallEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 24), new THREE.MeshBasicMaterial({ color: 0x34383d, side: THREE.BackSide }));
  room.position.y = 5;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 24), new THREE.MeshBasicMaterial({ color: 0x4d5053 }));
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

/* ---------- Peças ---------- */

const move = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);
function merged(parts: THREE.BufferGeometry[]) {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  return mergeGeometries(flat)!;
}

function toteGeometry() {
  const { w, d, h } = TOTE, t = 0.018;
  const parts: THREE.BufferGeometry[] = [
    move(new THREE.BoxGeometry(w - 0.03, t, d - 0.03), 0, t / 2, 0),
    move(new THREE.BoxGeometry(w - 0.02, h, t), 0, h / 2, d / 2 - 0.02),
    move(new THREE.BoxGeometry(w - 0.02, h, t), 0, h / 2, -d / 2 + 0.02),
    move(new THREE.BoxGeometry(t, h, d - 0.03), w / 2 - 0.02, h / 2, 0),
    move(new THREE.BoxGeometry(t, h, d - 0.03), -w / 2 + 0.02, h / 2, 0),
  ];
  // Borda superior e nervuras, como nas caixas KLT.
  for (const y of [h - 0.016, h * 0.68, 0.03]) {
    for (const s of [-1, 1]) {
      parts.push(move(new RoundedBoxGeometry(w, 0.024, 0.026, 1, 0.006), 0, y, s * (d / 2 - 0.012)));
      parts.push(move(new RoundedBoxGeometry(0.026, 0.024, d, 1, 0.006), s * (w / 2 - 0.012), y, 0));
    }
  }
  for (let i = -3; i <= 3; i++) for (const s of [-1, 1]) {
    if (Math.abs(i) < 2 && s === 1) continue;
    parts.push(move(new THREE.BoxGeometry(0.012, h * 0.62, 0.022), i * 0.085, h * 0.35, s * (d / 2 - 0.012)));
  }
  for (const s of [-1, 1]) for (const z of [-0.13, 0, 0.13]) parts.push(move(new THREE.BoxGeometry(0.022, h * 0.62, 0.012), s * (w / 2 - 0.012), h * 0.35, z));
  return merged(parts);
}

function flangeGeometry() {
  const shape = new THREE.Shape().absarc(0, 0, 0.105, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(0, 0, 0.05, 0, Math.PI * 2, true));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    shape.holes.push(new THREE.Path().absarc(Math.cos(a) * 0.084, Math.sin(a) * 0.084, 0.009, 0, Math.PI * 2, true));
  }
  const plate = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 2, curveSegments: 32 });
  plate.rotateX(-Math.PI / 2);
  const hub = new THREE.LatheGeometry([[0.05, 0], [0.066, 0], [0.066, 0.06], [0.062, 0.066], [0.05, 0.066], [0.05, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 40);
  return merged([plate, hub]);
}

function pulleyGeometry() {
  const p: [number, number][] = [[0.012, 0], [0.074, 0], [0.078, 0.004]];
  for (let i = 0; i < 5; i++) p.push([0.078, 0.008 + i * 0.008], [0.071, 0.012 + i * 0.008]);
  p.push([0.078, 0.05], [0.074, 0.054], [0.06, 0.054], [0.054, 0.036], [0.03, 0.036], [0.026, 0.06], [0.012, 0.06], [0.012, 0]);
  return new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 48);
}

function lidGeometry() {
  return merged([
    move(new RoundedBoxGeometry(TOTE.w + 0.015, 0.024, TOTE.d + 0.015, 2, 0.008), 0, 0.012, 0),
    move(new RoundedBoxGeometry(TOTE.w - 0.12, 0.012, TOTE.d - 0.12, 2, 0.005), 0, 0.028, 0),
  ]);
}

type Materials = ReturnType<typeof createMaterials>;
function createMaterials() {
  const rnd = seeded(77);
  const brushed = canvasTexture(256, 256, (g) => {
    g.fillStyle = "#8c8c8c";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const v = 90 + rnd() * 110;
      g.fillStyle = `rgba(${v},${v},${v},.25)`;
      g.fillRect(0, rnd() * 256, 256, 1);
    }
  }, false);
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: 0xb0101f, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.18 }),
    joint: std({ color: 0x1d1f22, roughness: 0.5, metalness: 0.25 }),
    rubber: std({ color: 0x0d0e10, roughness: 0.85 }),
    aluminium: std({ color: 0xb9bec4, roughness: 0.75, roughnessMap: brushed, metalness: 0.95 }),
    steel: std({ color: 0xd3d7db, roughness: 0.24, metalness: 1 }),
    cast: std({ color: 0x9da2a8, roughness: 0.44, metalness: 0.95 }),
    black: std({ color: 0x17191b, roughness: 0.38, metalness: 0.55 }),
    painted: std({ color: 0x3a3f45, roughness: 0.55, metalness: 0.35 }),
    tote: std({ color: 0x1d4f91, roughness: 0.48 }),
    lid: std({ color: 0x2a3036, roughness: 0.52 }),
    yellow: std({ color: 0xe0a80c, roughness: 0.5 }),
    label: std({ map: labelTexture(), roughness: 0.7 }),
  };
}

function labelTexture() {
  const rnd = seeded(9);
  return canvasTexture(256, 160, (g) => {
    g.fillStyle = "#f4f4f1";
    g.fillRect(0, 0, 256, 160);
    g.fillStyle = "#ba1023";
    g.fillRect(0, 0, 256, 34);
    g.fillStyle = "#fff";
    g.font = "bold 24px Arial";
    g.fillText("UNI", 12, 26);
    g.fillStyle = "#15171a";
    g.font = "bold 22px Arial";
    g.fillText("KIT DEMO 01", 12, 64);
    for (let x = 12; x < 240;) {
      const w = 1 + Math.floor(rnd() * 4);
      g.fillRect(x, 80, w, 62);
      x += w + 1 + Math.floor(rnd() * 4);
    }
  });
}

/* ---------- Robô de 6 eixos com cinemática inversa ---------- */

const UPPER = 1.0, FORE = 0.98, SHOULDER_Y = 1.12, SHOULDER_R = 0.16, TOOL = 0.42;

function link(length: number, r0: number, r1: number, depth: number) {
  // Perfil cônico com pontas arredondadas, extrudado e chanfrado.
  const s = new THREE.Shape();
  const lean = Math.asin((r0 - r1) / length);
  s.absarc(0, 0, r0, Math.PI - lean, Math.PI * 2 + lean, false);
  s.absarc(0, length, r1, lean, Math.PI - lean, false);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.022, bevelThickness: 0.022, bevelSegments: 4, curveSegments: 24 });
  return g.translate(0, 0, -depth / 2);
}

class Robot {
  root = new THREE.Group();
  private turret = new THREE.Group();
  private upper = new THREE.Group();
  private fore = new THREE.Group();
  private wrist = new THREE.Group();
  readonly grip = new THREE.Group();

  constructor(m: Materials) {
    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const pin = (parent: THREE.Object3D, r: number, len: number, mat: THREE.Material, y = 0) => {
      const g = new THREE.CylinderGeometry(r, r, len, 40);
      g.rotateX(Math.PI / 2);
      return add(parent, g, mat, 0, y, 0);
    };

    // Pedestal e base
    add(this.root, new RoundedBoxGeometry(0.74, 0.04, 0.74, 2, 0.01), m.painted, 0, 0.02);
    add(this.root, new THREE.CylinderGeometry(0.25, 0.29, 0.5, 40), m.painted, 0, 0.29);
    add(this.root, new THREE.CylinderGeometry(0.31, 0.31, 0.05, 40), m.joint, 0, 0.56);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      add(this.root, new THREE.CylinderGeometry(0.018, 0.018, 0.03, 6), m.steel, Math.cos(a) * 0.33, 0.05, Math.sin(a) * 0.33);
    }

    // Torre: gira em torno de Y. O plano do braço é XY local, com +X para a frente.
    this.root.add(this.turret);
    add(this.turret, new THREE.LatheGeometry([[0, 0.58], [0.29, 0.58], [0.3, 0.62], [0.28, 0.8], [0.2, 0.92], [0, 0.94]].map(([x, y]) => new THREE.Vector2(x, y)), 48), m.paint);
    for (const s of [-1, 1]) {
      const cheek = link(0.3, 0.2, 0.17, 0.05);
      add(this.turret, cheek, m.paint, SHOULDER_R, SHOULDER_Y - 0.3, s * 0.185);
    }
    const motor = new THREE.CylinderGeometry(0.1, 0.1, 0.26, 32);
    add(this.turret, motor, m.joint, -0.12, 1.0, 0);
    add(this.turret, new THREE.CylinderGeometry(0.105, 0.105, 0.03, 32), m.steel, -0.12, 1.12, 0);

    // Braço
    this.upper.position.set(SHOULDER_R, SHOULDER_Y, 0);
    this.turret.add(this.upper);
    pin(this.upper, 0.135, 0.52, m.joint);
    pin(this.upper, 0.06, 0.55, m.steel);
    add(this.upper, link(UPPER, 0.165, 0.125, 0.17), m.paint);

    // Antebraço
    this.fore.position.y = UPPER;
    this.upper.add(this.fore);
    pin(this.fore, 0.115, 0.36, m.joint);
    pin(this.fore, 0.05, 0.39, m.steel);
    add(this.fore, link(0.3, 0.15, 0.115, 0.12), m.paint);
    add(this.fore, new THREE.CylinderGeometry(0.078, 0.108, FORE - 0.38, 32), m.paint, 0, 0.29 + (FORE - 0.38) / 2);
    add(this.fore, new THREE.CylinderGeometry(0.084, 0.084, 0.05, 32), m.joint, 0, FORE - 0.1);
    const elbowMotor = new THREE.CylinderGeometry(0.075, 0.075, 0.2, 28);
    elbowMotor.rotateZ(Math.PI / 2);
    add(this.fore, elbowMotor, m.joint, -0.17, 0.05);

    // Mangueira de energia ao longo do braço
    const hose = (pts: [number, number, number][]) =>
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 40, 0.021, 10);
    add(this.upper, hose([[-0.1, -0.05, 0.16], [-0.17, 0.25, 0.14], [-0.15, 0.7, 0.14], [-0.17, 0.98, 0.12]]), m.rubber);
    add(this.fore, hose([[-0.2, -0.02, 0.1], [-0.16, 0.2, 0.12], [-0.12, 0.5, 0.08], [-0.1, FORE - 0.14, 0.04]]), m.rubber);

    // Punho e garra a vácuo
    this.wrist.position.y = FORE;
    this.fore.add(this.wrist);
    pin(this.wrist, 0.07, 0.19, m.paint);
    pin(this.wrist, 0.045, 0.21, m.steel);
    add(this.wrist, new THREE.CylinderGeometry(0.056, 0.064, 0.12, 28), m.joint, 0, -0.1);
    add(this.wrist, new THREE.CylinderGeometry(0.06, 0.06, 0.018, 28), m.steel, 0, -0.17);
    add(this.wrist, new RoundedBoxGeometry(0.2, 0.035, 0.12, 2, 0.008), m.aluminium, 0, -0.2);
    for (const x of [-0.075, 0.075]) for (const z of [-0.035, 0.035]) {
      add(this.wrist, new THREE.CylinderGeometry(0.009, 0.009, 0.14, 12), m.steel, x, -0.28, z);
      add(this.wrist, new THREE.CylinderGeometry(0.012, 0.024, 0.05, 16), m.rubber, x, -TOOL + 0.045, z);
    }
    this.grip.position.y = -TOOL + 0.02;
    this.wrist.add(this.grip);
  }

  /** Ponta da garra em coordenadas cilíndricas em torno da base (ângulo 0 = +Z). */
  reach(angle: number, radius: number, y: number) {
    this.turret.rotation.y = angle - Math.PI / 2;
    const dx = radius - SHOULDER_R, dy = y + TOOL - SHOULDER_Y;
    const dist = Math.min(Math.hypot(dx, dy), UPPER + FORE - 0.01);
    const a = Math.acos((UPPER * UPPER + dist * dist - FORE * FORE) / (2 * UPPER * dist));
    const b = Math.acos((UPPER * UPPER + FORE * FORE - dist * dist) / (2 * UPPER * FORE));
    const up = Math.atan2(dy, dx) + a - Math.PI / 2;
    const elbow = -(Math.PI - b);
    this.upper.rotation.z = up;
    this.fore.rotation.z = elbow;
    this.wrist.rotation.z = -(up + elbow);
  }
}

/* ---------- Cena ---------- */

type ToteView = { group: THREE.Group; flanges: THREE.Mesh[]; pulleys: THREE.Mesh[]; lid: THREE.Mesh };

export function createLineScene({ canvas, labels, scenario, reducedMotion, onUpdate }: Options): LineScene {
  const light = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  let ratio = Math.min(window.devicePixelRatio || 1, light ? 1.5 : 2);
  renderer.setPixelRatio(ratio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x23272b);
  scene.fog = new THREE.Fog(0x23272b, 15, 34);
  const env = hallEnvironment(renderer);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.62;

  const sun = new THREE.DirectionalLight(0xfff3e2, 2.5);
  sun.position.set(-4.5, 9, 5.5);
  sun.target.position.set(0, 0, -0.8);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(light ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -9.5, right: 9.5, top: 6, bottom: -6, near: 1, far: 22 });
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  const rim = new THREE.DirectionalLight(0xbfd4ff, 0.7);
  rim.position.set(6, 5, -7);
  scene.add(sun, sun.target, rim);

  const m = createMaterials();
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, cast = true) => {
    const o = new THREE.Mesh(g, mat);
    o.position.set(x, y, z);
    o.castShadow = cast;
    o.receiveShadow = true;
    scene.add(o);
    return o;
  };
  const instances = (g: THREE.BufferGeometry, mat: THREE.Material, at: [number, number, number][], cast = true) => {
    const o = new THREE.InstancedMesh(g, mat, at.length);
    const q = new THREE.Matrix4();
    at.forEach((p, i) => o.setMatrixAt(i, q.makeTranslation(...p)));
    o.castShadow = cast;
    o.receiveShadow = true;
    scene.add(o);
    return o;
  };

  /* Piso */
  const rnd = seeded(41);
  const floorColor = canvasTexture(1024, 1024, (g) => speckle(g, 1024, 128, 13, 130, rnd));
  const floorRough = canvasTexture(512, 512, (g) => speckle(g, 512, 120, 46, 90, rnd), false);
  floorColor.repeat.set(7, 5);
  floorRough.repeat.set(5, 4);
  const floor = mesh(new THREE.PlaneGeometry(46, 30), new THREE.MeshStandardMaterial({ map: floorColor, roughnessMap: floorRough, roughness: 0.85, transparent: !light, opacity: light ? 1 : 0.86 }), 0, 0, 0, false);
  floor.rotation.x = -Math.PI / 2;
  let mirror: Reflector | null = null;
  if (!light) {
    mirror = new Reflector(new THREE.PlaneGeometry(46, 30), { textureWidth: 1024, textureHeight: 576, color: 0x9a9a9a, clipBias: 0.002 });
    mirror.rotation.x = -Math.PI / 2;
    mirror.position.y = -0.004;
    scene.add(mirror);
  }
  const stripes = new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  const stripe = (w: number, d: number, x: number, z: number) => {
    const s = mesh(new THREE.PlaneGeometry(w, d), stripes, x, 0.003, z, false);
    s.rotation.x = -Math.PI / 2;
  };
  stripe(17, 0.09, 0, 1.25);
  stripe(17, 0.09, 0, 3.4);

  /* Galpão */
  const cladding = canvasTexture(256, 8, (g) => {
    for (let x = 0; x < 256; x++) {
      const v = 128 + 120 * Math.max(-1, Math.min(1, 2.4 * Math.sin((x / 256) * Math.PI * 8)));
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1, 8);
    }
  }, false);
  cladding.repeat.set(26, 1);
  mesh(new THREE.PlaneGeometry(46, 10), new THREE.MeshStandardMaterial({ color: 0x8b9299, roughness: 0.6, metalness: 0.3, bumpMap: cladding, bumpScale: 5 }), 0, 5, -9.5, false);
  mesh(new THREE.BoxGeometry(46, 1.1, 0.06), new THREE.MeshStandardMaterial({ color: 0x8e1020, roughness: 0.55 }), 0, 4.9, -9.42, false);
  const beam = merged([
    new THREE.BoxGeometry(0.34, 9, 0.035).translate(0, 4.5, 0.16),
    new THREE.BoxGeometry(0.34, 9, 0.035).translate(0, 4.5, -0.16),
    new THREE.BoxGeometry(0.03, 9, 0.3).translate(0, 4.5, 0),
  ]);
  instances(beam, m.painted, [-15, -9, -3, 3, 9, 15].map((x) => [x, 0, -9.1]), false);
  const tube = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.3, 3.4), fog: false });
  const lamps: [number, number, number][] = [];
  for (const z of [-7.4, -4.2]) for (const x of [-10, -5, 0, 5, 10]) lamps.push([x, 5.9, z]);
  instances(new THREE.BoxGeometry(2.6, 0.05, 0.14), tube, lamps, false);
  instances(new THREE.BoxGeometry(2.7, 0.08, 0.26), m.painted, lamps.map(([x, y, z]) => [x, y + 0.06, z]), false);

  /* Porta-paletes ao fundo */
  const rackX = [-12, -9.3, -6.6, -3.9, -1.2, 1.5, 4.2, 6.9, 9.6, 12.3];
  const rackZ = -6.9;
  const post = new THREE.BoxGeometry(0.09, 4.6, 0.09);
  instances(post, new THREE.MeshStandardMaterial({ color: 0x24508c, roughness: 0.5, metalness: 0.3 }), rackX.flatMap((x) => [[x, 2.3, rackZ + 0.5], [x, 2.3, rackZ - 0.5]] as [number, number, number][]), false);
  const levels = [0.12, 1.65, 3.15];
  instances(new THREE.BoxGeometry(2.62, 0.11, 0.05), new THREE.MeshStandardMaterial({ color: 0xcf6a16, roughness: 0.5, metalness: 0.2 }), rackX.slice(0, -1).flatMap((x) => levels.slice(1).map((y) => [x + 1.35, y, rackZ + 0.5] as [number, number, number])), false);
  const wood = new THREE.MeshStandardMaterial({ color: 0xa9804f, roughness: 0.85 });
  const cartonMap = canvasTexture(256, 256, (g) => {
    speckle(g, 256, 200, 10, 30, rnd);
    g.globalCompositeOperation = "multiply";
    g.fillStyle = "#c79a68";
    g.fillRect(0, 0, 256, 256);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(226,205,170,.75)";
    g.fillRect(112, 0, 32, 256);
    g.fillStyle = "#efeee9";
    g.fillRect(160, 150, 70, 48);
    g.fillStyle = "#333";
    for (let i = 0; i < 14; i++) g.fillRect(167 + i * 4, 172, 1 + (i % 3), 18);
  });
  const pallets: [number, number, number][] = [], cartons: [number, number, number][] = [];
  rackX.slice(0, -1).forEach((x) => levels.forEach((y) => [0.72, 1.98].forEach((o) => {
    if (rnd() < 0.14) return;
    pallets.push([x + o, y + 0.13, rackZ]);
    const rows = 1 + Math.floor(rnd() * 2.6);
    for (let r = 0; r < Math.min(rows, 3); r++) for (const cx of [-0.28, 0.28]) cartons.push([x + o + cx, y + 0.4 + r * 0.38, rackZ + 0.12 + (rnd() - 0.5) * 0.04]);
  })));
  instances(merged([new THREE.BoxGeometry(1.12, 0.03, 0.95).translate(0, 0.05, 0), ...[-0.5, 0, 0.5].map((x) => new THREE.BoxGeometry(0.1, 0.09, 0.95).translate(x, -0.01, 0))]), wood, pallets, false);
  const cartonMesh = instances(new RoundedBoxGeometry(0.54, 0.37, 0.7, 1, 0.012), new THREE.MeshStandardMaterial({ map: cartonMap, roughness: 0.82 }), cartons, false);
  const tint = new THREE.Color();
  cartons.forEach((_, i) => cartonMesh.setColorAt(i, tint.setHSL(0.08, 0.12, 0.72 + rnd() * 0.25)));

  /* Grade de segurança */
  const wire = canvasTexture(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64);
    g.strokeStyle = "#fff";
    g.lineWidth = 5;
    g.strokeRect(0, 0, 64, 64);
  }, false);
  wire.repeat.set(17 * 9, 1.75 * 9);
  const fence = mesh(new THREE.PlaneGeometry(17, 1.75), new THREE.MeshStandardMaterial({ color: 0x0e0f11, alphaMap: wire, transparent: true, side: THREE.DoubleSide, roughness: 0.6, depthWrite: false }), 0, 1.05, -3.7, false);
  fence.receiveShadow = false;
  const fenceX = Array.from({ length: 9 }, (_, i) => -8.5 + i * 2.125);
  instances(new THREE.BoxGeometry(0.07, 2.05, 0.07), m.yellow, fenceX.map((x) => [x, 1.025, -3.7]));
  mesh(new THREE.BoxGeometry(17, 0.045, 0.045), m.yellow, 0, 1.94, -3.7);
  mesh(new THREE.BoxGeometry(17, 0.045, 0.045), m.yellow, 0, 0.17, -3.7);

  /* Transportador de roletes */
  const len = LINE_END - LINE_START + 0.6;
  const roller = new THREE.CylinderGeometry(0.032, 0.032, 0.56, 16);
  roller.rotateX(Math.PI / 2);
  const rollers = Math.floor(len / 0.095);
  instances(roller, m.steel, Array.from({ length: rollers }, (_, i) => [-len / 2 + i * 0.095, BELT_Y - 0.033, 0] as [number, number, number]));
  for (const z of [-0.32, 0.32]) {
    mesh(new RoundedBoxGeometry(len, 0.15, 0.05, 2, 0.01), m.aluminium, 0, BELT_Y - 0.055, z);
    mesh(new THREE.BoxGeometry(len, 0.016, 0.004), m.rubber, 0, BELT_Y - 0.055, z + Math.sign(z) * 0.026, false);
    mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 12).rotateZ(Math.PI / 2), m.steel, 0, BELT_Y + 0.1, z * 1.02);
  }
  const legX = Array.from({ length: 8 }, (_, i) => -7.3 + i * 2.085);
  instances(new RoundedBoxGeometry(0.06, 0.76, 0.06, 1, 0.006), m.aluminium, legX.flatMap((x) => [[x, 0.39, -0.32], [x, 0.39, 0.32]] as [number, number, number][]));
  instances(new THREE.BoxGeometry(0.045, 0.045, 0.6), m.aluminium, legX.map((x) => [x, 0.26, 0]));
  instances(new THREE.CylinderGeometry(0.055, 0.06, 0.025, 20), m.rubber, legX.flatMap((x) => [[x, 0.012, -0.32], [x, 0.012, 0.32]] as [number, number, number][]));
  instances(new THREE.BoxGeometry(0.03, 0.12, 0.03), m.aluminium, legX.flatMap((x) => [[x, BELT_Y + 0.05, -0.34], [x, BELT_Y + 0.05, 0.34]] as [number, number, number][]));

  /* Túneis de entrada e saída */
  for (const x of [LINE_START, LINE_END]) {
    const s = Math.sign(x);
    mesh(new RoundedBoxGeometry(1.3, 0.07, 1.0, 2, 0.02), m.painted, x + s * 0.2, 1.72, 0);
    for (const z of [-0.47, 0.47]) mesh(new RoundedBoxGeometry(1.3, 1.7, 0.06, 2, 0.02), m.painted, x + s * 0.2, 0.86, z);
    mesh(new THREE.BoxGeometry(0.02, 0.8, 0.88), m.rubber, x + s * 0.82, 1.3, 0);
    for (let i = 0; i < 8; i++) mesh(new THREE.BoxGeometry(0.008, 0.52, 0.105), m.rubber, x - s * 0.4, 1.42, -0.385 + i * 0.11);
    mesh(new THREE.BoxGeometry(0.02, 0.1, 1.0), m.yellow, x - s * 0.455, 1.72, 0, false);
  }

  /* Peças soltas compartilhadas */
  const geo = { tote: toteGeometry(), flange: flangeGeometry(), pulley: pulleyGeometry(), lid: lidGeometry() };
  const label = new THREE.PlaneGeometry(0.17, 0.106);
  const kinds = [
    { g: geo.flange, mat: m.cast, h: 0.066, picks: 2 },
    { g: geo.pulley, mat: m.black, h: 0.06, picks: 2 },
    { g: geo.lid, mat: m.lid, h: 0.034, picks: 1 },
  ];

  /* Postos: robô, bandeja de peças e sinaleiro */
  const andonColors: Record<Status, number> = { produzindo: 0, bloqueado: 1, aguardando: 2 };
  const stations = STATION_X.map((x, i) => {
    const robot = new Robot(m);
    robot.root.position.set(x, 0, ROBOT_Z);
    scene.add(robot.root);

    const held = new THREE.Mesh(kinds[i].g, kinds[i].mat);
    held.position.y = -kinds[i].h;
    held.castShadow = true;
    robot.grip.add(held);

    const cart = new THREE.Group();
    const part = (g: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number) => {
      const o = new THREE.Mesh(g, mat);
      o.position.set(px, py, pz);
      o.castShadow = o.receiveShadow = true;
      cart.add(o);
    };
    part(new RoundedBoxGeometry(0.72, 0.04, 0.56, 2, 0.01), m.aluminium, 0, 0.74, 0);
    for (const lx of [-0.32, 0.32]) for (const lz of [-0.24, 0.24]) {
      part(new THREE.BoxGeometry(0.04, 0.66, 0.04), m.painted, lx, 0.4, lz);
      part(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 20).rotateX(Math.PI / 2), m.rubber, lx, 0.045, lz);
    }
    part(new THREE.BoxGeometry(0.66, 0.025, 0.5), m.painted, 0, 0.26, 0);
    if (i < 2) {
      for (const px of [-0.23, 0, 0.23]) for (const pz of [-0.13, 0.13]) {
        part(kinds[i].g, kinds[i].mat, px, 0.76, pz);
        if (px) part(kinds[i].g, kinds[i].mat, px, 0.76 + kinds[i].h, pz);
      }
    } else for (let k = 0; k < 7; k++) part(geo.lid, m.lid, 0, 0.76 + k * 0.036, 0);
    scene.add(cart);

    // Sinaleiro de três cores
    const px = x - 0.95, pz = -0.75;
    mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.9, 16), m.aluminium, px, 0.95, pz);
    mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 24), m.painted, px, 0.01, pz);
    mesh(new RoundedBoxGeometry(0.3, 0.22, 0.05, 2, 0.012), m.joint, px, 1.32, pz + 0.05);
    const screen = mesh(new THREE.PlaneGeometry(0.25, 0.165), new THREE.MeshStandardMaterial({ color: 0x05070a, emissive: 0x2f6fae, emissiveIntensity: 0.55, roughness: 0.2 }), px, 1.32, pz + 0.077, false);
    screen.receiveShadow = false;
    const lights = [0x19b35a, 0xffa20a, 0xe5202e].map((c, k) => {
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(c).multiplyScalar(0.28), emissive: c, emissiveIntensity: 0, roughness: 0.25 });
      mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.095, 28), mat, px, 1.95 + k * 0.1, pz);
      return mat;
    });
    mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.02, 28), m.joint, px, 2.25, pz);
    return { robot, held, cart, lights, x, near: i === 1 ? 0 : 1, angle: 0, radius: 1, y: 1.5 };
  });

  /* Caixas em circulação */
  const pool: ToteView[] = [];
  const views = new Map<number, ToteView>();
  function takeTote(): ToteView {
    const free = pool.pop();
    if (free) { free.group.visible = true; return free; }
    const group = new THREE.Group();
    const add = (g: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const o = new THREE.Mesh(g, mat);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      group.add(o);
      return o;
    };
    add(geo.tote, m.tote, 0, 0, 0);
    add(label, m.label, 0, TOTE.h * 0.38, TOTE.d / 2 + 0.0015).castShadow = false;
    const view = {
      group,
      flanges: SLOTS.map((x) => add(geo.flange, m.cast, x, 0.05, 0)),
      pulleys: SLOTS.map((x) => add(geo.pulley, m.black, x, 0.116, 0)),
      lid: add(geo.lid, m.lid, 0, TOTE.h - 0.002, 0),
    };
    scene.add(group);
    return view;
  }

  const sim = new LineSim(scenario);
  for (let i = 0; i < 60 * 45; i++) sim.step(1 / 60); // já começa em regime
  sim.finished = 0;
  sim.seconds = 0;

  /* ---------- Movimento dos robôs ---------- */
  type Pose = [angle: number, radius: number, y: number];
  function animateStation(i: number, dt: number, snap: boolean) {
    const st = stations[i], s = sim.stations[i], kind = kinds[i];
    const wantNear = i === 1 && sim.scenario.longReach ? 0 : 1;
    st.near = snap ? wantNear : lerp(st.near, wantNear, 1 - Math.exp(-dt * 2.2));
    const cx = lerp(1.3, 0.98, st.near), cz = lerp(-0.95, 0.42, st.near); // relativo ao robô
    st.cart.position.set(st.x + cx, 0, ROBOT_Z + cz);
    st.cart.rotation.y = lerp(0.5, 0, st.near);

    const pickAngle = Math.atan2(cx, cz), pickR = Math.hypot(cx, cz);
    const topY = (i === 2 ? 0.76 + 7 * 0.036 : 0.76 + 2 * kind.h) + 0.01;
    const n = Math.min(kind.picks - 1, Math.floor(s.progress * kind.picks));
    const slot = kind.picks === 1 ? 0 : SLOTS[n];
    const placeAngle = Math.atan2(slot, -ROBOT_Z), placeR = Math.hypot(slot, ROBOT_Z);
    const placeY = BELT_Y + (i === 0 ? 0.05 : i === 1 ? 0.116 : TOTE.h) + kind.h;
    const SAFE = 1.5;
    const home: Pose = [pickAngle * 0.55, 1.0, 1.62];

    let pose = home, u = -1;
    if (s.tote && s.progress < 1) {
      u = s.progress * kind.picks - n;
      const from: Pose = [placeAngle, placeR, SAFE];
      const keys: [number, Pose][] = [
        [0, from], [0.26, [pickAngle, pickR, SAFE - 0.25]], [0.36, [pickAngle, pickR, topY]], [0.42, [pickAngle, pickR, topY]],
        [0.5, [pickAngle, pickR, SAFE - 0.2]], [0.74, [placeAngle, placeR, SAFE]], [0.86, [placeAngle, placeR, placeY]], [0.91, [placeAngle, placeR, placeY]], [1, from],
      ];
      const k = Math.max(1, keys.findIndex(([t]) => u <= t));
      const [t0, a] = keys[k - 1], [t1, b] = keys[k], f = smooth((u - t0) / (t1 - t0));
      pose = [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    }
    // Filtro curto: evita saltos ao entrar e sair do repouso.
    const k = snap ? 1 : 1 - Math.exp(-dt * (u < 0 ? 5 : 26));
    st.angle = lerp(st.angle, pose[0], k);
    st.radius = lerp(st.radius, pose[1], k);
    st.y = lerp(st.y, pose[2], k);
    st.robot.reach(st.angle, st.radius, st.y);
    st.held.visible = u > 0.4 && u < 0.89;
    st.held.rotation.y = -st.angle;

    const on = andonColors[s.status];
    st.lights.forEach((l, j) => (l.emissiveIntensity = j === on ? 1.25 : 0));
  }

  function syncTotes() {
    const alive = new Set<number>();
    for (const t of sim.totes) {
      alive.add(t.id);
      let v = views.get(t.id);
      if (!v) views.set(t.id, (v = takeTote()));
      v.group.position.set(t.x, BELT_Y, 0);
      const at = sim.stations.findIndex((s) => s.tote === t);
      const placed = (i: number) => (t.next > i ? 9 : at === i ? Math.floor(sim.stations[i].progress * kinds[i].picks + 0.11) : 0);
      v.flanges.forEach((f, k) => (f.visible = placed(0) > k));
      v.pulleys.forEach((f, k) => (f.visible = placed(1) > k));
      v.lid.visible = placed(2) > 0;
    }
    for (const [id, v] of views) if (!alive.has(id)) { v.group.visible = false; pool.push(v); views.delete(id); }
  }

  /* ---------- Câmera ---------- */
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.9;
  controls.maxPolarAngle = 1.5;
  controls.minAzimuthAngle = -0.95;
  controls.maxAzimuthAngle = 0.95;
  canvas.style.touchAction = "pan-y"; // arrastar na vertical continua rolando a página
  let view: View = "geral", touched = false, sway = 0;
  const goal = { target: new THREE.Vector3(), dist: 10 };
  const orbit = new THREE.Spherical(10, 1.24, 0.3);
  const offset = new THREE.Vector3();
  controls.addEventListener("start", () => { touched = true; });

  function frameView(snap = false) {
    const wide = camera.aspect > 1.25;
    const half = view === "gargalo" ? (wide ? 2.9 : 1.75) : wide ? 5.5 : 2.9;
    const hfov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
    goal.dist = Math.max(view === "gargalo" ? 5.4 : 7.6, half / Math.tan(hfov));
    goal.target.set(view === "gargalo" ? -0.75 : wide ? 0 : -1.1, view === "gargalo" ? 1.55 : wide ? 1.42 : 1.2, -0.5);
    if (snap) { controls.target.copy(goal.target); orbit.radius = goal.dist; }
  }
  function updateCamera(dt: number) {
    const k = 1 - Math.exp(-dt * 3);
    offset.copy(camera.position).sub(controls.target);
    const now = new THREE.Spherical().setFromVector3(offset);
    controls.target.lerp(goal.target, k);
    orbit.radius = lerp(orbit.radius, goal.dist, k);
    if (!touched) {
      if (!reducedMotion && !paused) sway += dt;
      orbit.theta = 0.3 + Math.sin(sway * 0.16) * 0.2;
      orbit.phi = lerp(orbit.phi, view === "gargalo" ? 1.16 : 1.25, k);
    } else { orbit.theta = now.theta; orbit.phi = now.phi; }
    camera.position.setFromSpherical(orbit).add(controls.target);
    controls.update();
  }

  const v3 = new THREE.Vector3();
  function placeLabels(w: number, h: number) {
    labels.forEach((el, i) => {
      v3.set(STATION_X[i], 2.62, ROBOT_Z + 0.2).project(camera);
      const x = (v3.x * 0.5 + 0.5) * w, y = (-v3.y * 0.5 + 0.5) * h;
      const half = el.offsetWidth / 2 + 6;
      el.style.visibility = x < 0 || x > w ? "hidden" : "visible";
      el.style.transform = `translate(${Math.min(Math.max(x, half), w - half)}px, ${Math.max(y, el.offsetHeight + 8)}px) translate(-50%, -100%)`;
    });
  }

  /* ---------- Laço principal ---------- */
  let paused = reducedMotion, visible = true, raf = 0, last = 0, clock = 0, width = 0, height = 0;
  let slow = 0, frames = 0;

  function resize() {
    const box = canvas.parentElement!.getBoundingClientRect();
    if (!box.width || !box.height) return;
    width = box.width;
    height = box.height;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    frameView(true);
    draw(0, true);
  }
  function draw(dt: number, snap = false) {
    if (!paused) for (let left = dt; left > 1e-4; left -= 1 / 60) sim.step(Math.min(left, 1 / 60));
    stations.forEach((_, i) => animateStation(i, paused ? 0 : dt, snap));
    syncTotes();
    updateCamera(dt);
    renderer.render(scene, camera);
    placeLabels(width, height);
  }
  function report() {
    onUpdate({ statuses: sim.stations.map((s) => s.status), queue: sim.queue, finished: sim.finished, seconds: sim.seconds });
  }
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    const raw = last ? (now - last) / 1000 : 0;
    last = now;
    const dt = Math.min(raw, 0.1);
    draw(dt);
    clock += dt;
    if (clock > 0.25) { clock = 0; report(); }
    // Aparelho lento: reduz custo em duas etapas, sem parar a cena.
    if (++frames > 20 && raw < 0.5) slow = raw > 0.04 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 45) {
      slow = 0;
      frames = 0;
      if (mirror) {
        scene.remove(mirror);
        mirror.geometry.dispose();
        mirror.dispose();
        mirror = null;
        (floor.material as THREE.MeshStandardMaterial).opacity = 1;
      } else if (ratio > 1) { ratio = 1; renderer.setPixelRatio(1); renderer.setSize(width, height, false); }
    }
  }
  function run() {
    cancelAnimationFrame(raf);
    last = 0;
    frames = 0;
    if (visible && !document.hidden) raf = requestAnimationFrame(loop);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement!);
  document.addEventListener("visibilitychange", run);
  resize();
  report();
  run();

  return {
    setScenario(s) { sim.scenario = s; sim.finished = 0; sim.seconds = 0; if (paused) stations.forEach((_, i) => animateStation(i, 0, true)); },
    setPaused(p) { paused = p; },
    setVisible(v) { if (v !== visible) { visible = v; run(); } },
    setView(v) { view = v; frameView(); },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", run);
      controls.dispose();
      mirror?.dispose();
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        for (const mat of [o.material].flat() as THREE.Material[]) {
          for (const val of Object.values(mat)) if (val instanceof THREE.Texture) val.dispose();
          mat.dispose();
        }
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
      env.dispose();
      renderer.dispose();
    },
  };
}

const SLOTS = [-0.13, 0.13];
