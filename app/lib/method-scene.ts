import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  BENCH_AT, CYCLE, DURATIONS, facingAt, frameAt, LAPS, placeBefore, positionAt, sum, UNITS_PER_METER,
  type Frame, type Place, type Point,
} from "./method-model";
import { canvasTexture, clamp01, hallEnvironment, lerp, merged, move, seeded, smooth, speckle } from "./scene-kit";

/** 1 unidade da cena = 1 metro. O operador em frente à bancada fica na origem. */
const toWorld = ([x, y]: Point): [number, number] => [(x - 380) / UNITS_PER_METER, (y - 290) / UNITS_PER_METER];

export type MethodScene = {
  show(step: number, t: number): void;
  setVisible(v: boolean): void;
  dispose(): void;
};
/** labels: peças, bancada, ferramentas, saída, escala e, por último, o movimento do operador. */
type Options = { canvas: HTMLCanvasElement; labels: HTMLElement[]; step: number; t: number };

const RED = 0xba1023;

function createMaterials() {
  const rnd = seeded(23);
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  const wood = (base: string, dark: string) => canvasTexture(512, 256, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 240; i++) {
      g.strokeStyle = dark;
      g.globalAlpha = 0.04 + rnd() * 0.12;
      g.lineWidth = 0.5 + rnd() * 1.6;
      const y = rnd() * 256, bend = (rnd() - 0.5) * 10;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(170, y + bend, 340, y - bend, 512, y);
      g.stroke();
    }
    g.globalAlpha = 1;
  });
  const holes = canvasTexture(64, 64, (g) => {
    g.fillStyle = "#c9cdd2";
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = "#6b7078";
    g.beginPath();
    g.arc(32, 32, 9, 0, Math.PI * 2);
    g.fill();
  });
  holes.repeat.set(20, 24);
  return {
    aluminium: std({ color: 0xc3c8cd, roughness: 0.42, metalness: 0.85 }),
    steel: std({ color: 0xd3d7db, roughness: 0.25, metalness: 1 }),
    cast: std({ color: 0xa4a9af, roughness: 0.45, metalness: 0.9 }),
    painted: std({ color: 0x43494f, roughness: 0.55, metalness: 0.3 }),
    rubber: std({ color: 0x1b1d20, roughness: 0.85 }),
    mat: std({ color: 0x2f5570, roughness: 0.8 }),
    top: std({ map: wood("#d9b98a", "#7b5a30"), roughness: 0.55 }),
    pallet: std({ map: wood("#c49a64", "#5f4322"), roughness: 0.85 }),
    board: std({ map: holes, roughness: 0.5, metalness: 0.4 }),
    bin: std({ color: 0x24589b, roughness: 0.45 }),
    binRed: std({ color: 0xa81526, roughness: 0.45 }),
    carton: std({ color: 0xc69d6b, roughness: 0.85 }),
    kraft: std({ color: 0xdec59b, roughness: 0.7 }),
    paper: std({ color: 0xf5f5f1, roughness: 0.8 }),
    tool: std({ color: 0xd9a10d, roughness: 0.42 }),
    brand: std({ color: RED, roughness: 0.45 }),
    tape: std({ color: 0xe6b012, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }),
    ghost: std({ color: 0x7c828a, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, transparent: true }),
    ruler: std({ color: 0x3a3f45, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }),
    screen: std({ color: 0x0a1016, emissive: 0x5d9fd0, emissiveIntensity: 0.5, roughness: 0.2 }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.6, 2.5) }),
    trousers: std({ color: 0x2b313a, roughness: 0.9 }),
    shirt: std({ color: 0x8c96a3, roughness: 0.9 }),
    vest: std({ color: 0xc9dc1e, roughness: 0.75, side: THREE.DoubleSide }),
    band: std({ color: 0xe9ecee, roughness: 0.3, metalness: 0.5, side: THREE.DoubleSide }),
    skin: std({ color: 0xa9724e, roughness: 0.65 }),
    hair: std({ color: 0x1d1612, roughness: 0.9 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: 0xf4f5f5, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
    glove: std({ color: 0x3c4148, roughness: 0.85 }),
    boot: std({ color: 0x17181a, roughness: 0.6 }),
    glass: std({ color: 0x14181c, roughness: 0.1, metalness: 0.4 }),
  };
}
type Materials = ReturnType<typeof createMaterials>;

function part(parent: THREE.Object3D, g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(g, mat);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
}

/** Une as malhas fixas de um grupo por material: menos chamadas de desenho por quadro. */
function bake<T extends THREE.Object3D>(group: T): T {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert(), sets = new Map<string, THREE.Mesh[]>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const key = `${(o.material as THREE.Material).uuid}${o.castShadow}`;
    sets.set(key, [...(sets.get(key) ?? []), o]);
  });
  const joined = [...sets.values()].map((list) => {
    const g = merged(list.map((o) => o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld))));
    const mesh = new THREE.Mesh(g, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = true;
    return mesh;
  });
  group.clear();
  if (joined.length) group.add(...joined);
  return group;
}
const box = (w: number, h: number, d: number, r = 0.008) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
const rod = (r: number, h: number, r2 = r) => new THREE.CylinderGeometry(r2, r, h, 24);
const lathe = (p: [number, number][], n = 36) => new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), n);

/* ---------- Operador ---------- */

const HIP = 0.095, THIGH = 0.43, SHIN = 0.42, ANKLE = 0.085, SHOULDER = 0.186, SHOULDER_UP = 0.47, ARM = 0.28, FOREARM = 0.27;
const DOWN = new THREE.Vector3(0, -1, 0);

/** Membro com pontas arredondadas, da origem até -Y. Os raios intermediários dão o volume do músculo. */
function limb(length: number, radii: number[]) {
  const pts: [number, number][] = [];
  const first = radii[0], last = radii[radii.length - 1];
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push([Math.max(0.0001, last * Math.sin(a)), -length - last * Math.cos(a)]); }
  for (let i = radii.length - 2; i > 0; i--) pts.push([radii[i], (-length * i) / (radii.length - 1)]);
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push([Math.max(0.0001, first * Math.cos(a)), first * Math.sin(a)]); }
  return lathe(pts, 20);
}

type Pose = { lean: number; look: number; nod: number; hands: [THREE.Vector3, THREE.Vector3] };

class Operator {
  root = new THREE.Group();
  /** Objetos levados nas mãos, em coordenadas do corpo. */
  readonly carry = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private legs: { thigh: THREE.Group; shin: THREE.Group; foot: THREE.Group }[] = [];
  private arms: { upper: THREE.Mesh; fore: THREE.Mesh; hand: THREE.Mesh; side: number }[] = [];
  private pose: Pose = { lean: 0, look: 0, nod: 0, hands: [new THREE.Vector3(0.25, 0.85, 0.1), new THREE.Vector3(-0.25, 0.85, 0.1)] };
  private phase = 0;
  private gait = 0;

  constructor(m: Materials) {
    this.root.add(this.hips, this.carry);
    const pelvis = part(this.hips, new THREE.SphereGeometry(0.155, 28, 18), m.trousers, 0, 0.03, 0);
    pelvis.scale.set(1.02, 0.85, 0.68);

    for (const s of [1, -1]) {
      const thigh = new THREE.Group(), shin = new THREE.Group(), foot = new THREE.Group();
      thigh.position.set(s * HIP, 0, 0);
      shin.position.y = -THIGH;
      foot.position.y = -SHIN;
      this.hips.add(thigh);
      thigh.add(shin);
      shin.add(foot);
      part(thigh, limb(THIGH, [0.088, 0.09, 0.078, 0.064]), m.trousers);
      part(shin, limb(SHIN - 0.05, [0.063, 0.066, 0.058, 0.052]), m.trousers);
      part(foot, lathe([[0.048, -0.03], [0.054, 0.02], [0.056, 0.09], [0.05, 0.1]]), m.boot);
      part(foot, box(0.1, 0.075, 0.2, 0.035), m.boot, 0, -0.04, 0.03);
      const toe = part(foot, new THREE.SphereGeometry(0.052, 20, 14), m.boot, 0, -0.042, 0.125);
      toe.scale.set(1, 0.74, 1.05);
      part(foot, box(0.108, 0.02, 0.275, 0.008), m.rubber, 0, -ANKLE + 0.011, 0.045);
      bake(foot);
      this.legs.push({ thigh, shin, foot });
    }

    // Tronco: seção elíptica, com colete sobre a camisa.
    this.hips.add(this.torso);
    const radius = (y: number) => {
      const keys: [number, number][] = [[0, 0.158], [0.12, 0.15], [0.24, 0.162], [0.36, 0.186], [0.44, 0.188], [0.5, 0.142], [0.545, 0.07]];
      const i = Math.max(1, keys.findIndex(([k]) => y <= k));
      const [a, ra] = keys[i - 1], [b, rb] = keys[i];
      return lerp(ra, rb, smooth((y - a) / (b - a)));
    };
    const shell = (from: number, to: number, grow: number, mat: THREE.Material) => {
      const n = 22;
      const g = lathe(Array.from({ length: n + 1 }, (_, i) => { const y = from + ((to - from) * i) / n; return [radius(Math.min(0.545, Math.max(0, y))) + grow, y] as [number, number]; }), 40);
      part(this.torso, g.scale(1, 1, 0.68), mat);
    };
    shell(0, 0.545, 0, m.shirt);
    shell(-0.05, 0.5, 0.012, m.vest);
    shell(0.07, 0.115, 0.0155, m.band);
    shell(0.24, 0.285, 0.0155, m.band);
    for (const s of [1, -1]) for (const z of [1, -1]) {
      const strap = part(this.torso, box(0.042, 0.2, 0.008, 0.003), m.band, s * 0.088, 0.375, z * 0.117);
      strap.rotation.x = z * 0.02;
      strap.rotation.y = s * z * 0.34;
    }
    part(this.torso, rod(0.052, 0.1), m.skin, 0, 0.57, 0);

    // Cabeça com capacete e óculos
    this.head.position.y = 0.61;
    this.torso.add(this.head);
    part(this.head, new THREE.SphereGeometry(0.095, 32, 24).scale(0.86, 1.2, 1), m.skin, 0, 0.075, 0.01);
    part(this.head, new THREE.SphereGeometry(0.094, 28, 20).scale(0.9, 0.95, 0.9), m.hair, 0, 0.095, -0.014);
    part(this.head, new THREE.SphereGeometry(0.018, 14, 10).scale(0.8, 1.2, 1), m.skin, 0, 0.062, 0.106);
    for (const s of [1, -1]) part(this.head, new THREE.SphereGeometry(0.02, 12, 10).scale(0.5, 1.2, 0.9), m.skin, s * 0.084, 0.07, 0);
    part(this.head, new THREE.TorusGeometry(0.083, 0.0125, 8, 28, Math.PI).rotateX(Math.PI / 2).scale(1, 1.5, 1.14), m.glass, 0, 0.086, 0.012);
    part(this.head, lathe([[0.108, 0], [0.112, 0.012], [0.112, 0.045], [0.1, 0.09], [0.072, 0.122], [0.035, 0.137], [0.0001, 0.14]]).scale(0.96, 1, 1.1), m.helmet, 0, 0.108, 0);
    part(this.head, new THREE.CylinderGeometry(0.118, 0.123, 0.009, 40).scale(0.96, 1, 1.12), m.helmet, 0, 0.11, 0.004);
    part(this.head, new THREE.SphereGeometry(0.075, 24, 10).scale(1, 0.1, 0.75), m.helmet, 0, 0.11, 0.108);
    part(this.head, box(0.032, 0.012, 0.2, 0.006), m.helmet, 0, 0.243, 0);
    part(this.head, box(0.05, 0.034, 0.006, 0.003), m.brand, 0, 0.165, 0.113).rotation.x = -0.24;

    bake(this.head);

    for (const side of [1, -1]) {
      const upper = part(this.torso, limb(ARM, [0.06, 0.057, 0.05, 0.045]), m.shirt);
      const fore = part(this.torso, limb(FOREARM - 0.05, [0.045, 0.047, 0.04, 0.034]), m.shirt);
      const hand = part(fore, merged([
        limb(0.055, [0.032, 0.041, 0.036]),
        limb(0.04, [0.014, 0.013]).rotateZ(side * -0.7).translate(side * -0.03, -0.015, 0.012),
      ]).scale(1, 1, 0.72), m.glove, 0, -FOREARM + 0.03, 0);
      this.arms.push({ upper, fore, hand, side });
    }
  }

  /** traveled = metros andados desde o último quadro; k = quanto a pose avança rumo ao alvo (1 = direto). */
  update(at: [number, number], facing: number, traveled: number, dt: number, k: number, target: Pose) {
    this.root.position.set(at[0], 0, at[1]);
    let turn = facing - this.root.rotation.y;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.root.rotation.y += turn * Math.min(1, k * 1.1);

    this.phase += (traveled / 1.45) * Math.PI * 2;
    const speed = dt > 0 ? traveled / dt : 0;
    this.gait = lerp(this.gait, smooth(speed / 1.1), k);
    const g = this.gait;

    let reach = 0;
    this.legs.forEach((leg, i) => {
      const p = this.phase + i * Math.PI;
      const hip = -Math.sin(p) * 0.46 * g - 0.03, knee = 0.06 + g * (0.1 + 0.85 * Math.max(0, Math.cos(p)) ** 1.6);
      leg.thigh.rotation.x = hip - 0.1 * g * Math.max(0, Math.cos(p));
      leg.shin.rotation.x = knee;
      leg.foot.rotation.x = -(leg.thigh.rotation.x + knee) * 0.75;
      reach = Math.max(reach, Math.cos(leg.thigh.rotation.x) * THIGH + Math.cos(leg.thigh.rotation.x + knee) * SHIN);
    });
    // O pé de apoio fica sempre no chão; quem sobe e desce é o quadril.
    const height = reach + ANKLE;
    this.hips.position.y = height;

    const pose = this.pose;
    pose.lean = lerp(pose.lean, target.lean + g * 0.05, k);
    pose.look = lerp(pose.look, target.look, k);
    pose.nod = lerp(pose.nod, target.nod, k);
    this.torso.rotation.x = pose.lean;
    this.torso.rotation.y = Math.sin(this.phase) * 0.09 * g;
    this.head.rotation.set(pose.nod - pose.lean * 0.4, pose.look, 0);

    this.arms.forEach((arm, i) => {
      const goal = pose.hands[i].lerp(target.hands[i], k);
      const hand = goal.clone();
      hand.y -= height;
      hand.applyAxisAngle(X_AXIS, -pose.lean);
      const shoulder = new THREE.Vector3(arm.side * SHOULDER, SHOULDER_UP, 0);
      const line = hand.sub(shoulder), full = ARM + FOREARM;
      const d = Math.min(line.length(), full - 0.004);
      line.normalize();
      const a = (ARM * ARM - FOREARM * FOREARM + d * d) / (2 * d), h = Math.sqrt(Math.max(0, ARM * ARM - a * a));
      const pole = new THREE.Vector3(arm.side * 0.45, -1, -0.55);
      pole.addScaledVector(line, -pole.dot(line)).normalize();
      const elbow = line.clone().multiplyScalar(a).addScaledVector(pole, h);
      arm.upper.position.copy(shoulder);
      arm.upper.quaternion.setFromUnitVectors(DOWN, elbow.clone().normalize());
      arm.fore.position.copy(shoulder).add(elbow);
      arm.fore.quaternion.setFromUnitVectors(DOWN, line.multiplyScalar(d).sub(elbow).normalize());
    });
  }

  /** Balanço natural dos braços ao andar. */
  swing(i: number) {
    const side = i ? -1 : 1;
    return new THREE.Vector3(side * 0.265, 0.86 + 0.04 * this.gait, 0.05 + side * Math.sin(this.phase) * 0.24 * this.gait);
  }
  hand(i: number) { return this.pose.hands[i]; }
}
const X_AXIS = new THREE.Vector3(1, 0, 0);

/* ---------- Móveis e peças ---------- */

function flange() {
  const shape = new THREE.Shape().absarc(0, 0, 0.062, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(0, 0, 0.026, 0, Math.PI * 2, true));
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; shape.holes.push(new THREE.Path().absarc(Math.cos(a) * 0.048, Math.sin(a) * 0.048, 0.006, 0, Math.PI * 2, true)); }
  const plate = new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 2, curveSegments: 28 });
  return merged([plate.rotateX(-Math.PI / 2), lathe([[0.026, 0], [0.036, 0], [0.036, 0.034], [0.026, 0.034], [0.026, 0]])]);
}

function driver(m: Materials) {
  const g = new THREE.Group();
  part(g, rod(0.028, 0.13).rotateX(Math.PI / 2), m.tool, 0, 0.05, 0.02);
  part(g, rod(0.018, 0.05, 0.026).rotateX(-Math.PI / 2), m.rubber, 0, 0.05, 0.105);
  part(g, rod(0.005, 0.07).rotateX(Math.PI / 2), m.steel, 0, 0.05, 0.16);
  part(g, box(0.034, 0.12, 0.042, 0.014), m.rubber, 0, -0.03, -0.005);
  part(g, box(0.056, 0.045, 0.08, 0.01), m.tool, 0, -0.105, 0.004);
  return g;
}

function castors(parent: THREE.Object3D, m: Materials, w: number, d: number) {
  for (const x of [-w, w]) for (const z of [-d, d]) {
    part(parent, rod(0.04, 0.028).rotateZ(Math.PI / 2), m.rubber, x, 0.04, z);
    part(parent, box(0.05, 0.03, 0.05), m.steel, x, 0.088, z);
  }
}

function binGeometry(w: number, h: number, d: number) {
  const t = 0.008;
  return merged([
    move(box(w, t, d, 0.003), 0, t / 2, 0), move(box(t, h, d, 0.003), w / 2 - t / 2, h / 2, 0), move(box(t, h, d, 0.003), -w / 2 + t / 2, h / 2, 0),
    move(box(w, h, t, 0.003), 0, h / 2, -d / 2 + t / 2), move(box(w, h * 0.55, t, 0.003), 0, h * 0.275, d / 2 - t / 2), move(box(w + 0.008, 0.012, 0.014, 0.004), 0, h, -d / 2 + t / 2),
  ]);
}

function partsRack(m: Materials, flangeGeo: THREE.BufferGeometry) {
  const g = new THREE.Group();
  castors(g, m, 0.38, 0.2);
  for (const x of [-0.4, 0.4]) {
    part(g, box(0.035, 1.42, 0.035), m.aluminium, x, 0.81, -0.22);
    part(g, box(0.035, 0.86, 0.035), m.aluminium, x, 0.53, 0.22);
    part(g, box(0.035, 0.035, 0.44), m.aluminium, x, 0.12, 0);
  }
  const bin = binGeometry(0.23, 0.13, 0.3), card = new THREE.PlaneGeometry(0.12, 0.04);
  const rnd = seeded(5);
  [[0.4, 0.02], [0.86, 0], [1.2, -0.1]].forEach(([y, z], row) => {
    const shelf = new THREE.Group();
    shelf.position.set(0, y, z);
    shelf.rotation.x = 0.26;
    g.add(shelf);
    part(shelf, box(0.8, 0.018, row === 2 ? 0.3 : 0.42), m.painted);
    [-0.26, 0, 0.26].forEach((x, col) => {
      part(shelf, bin, (row + col) % 3 === 1 ? m.binRed : m.bin, x, 0.01, 0.02);
      const tag = part(shelf, card, m.paper, x, 0.045, 0.1715);
      tag.castShadow = false;
      for (let i = 0; i < 4; i++) {
        const o = part(shelf, row === 1 ? flangeGeo : i % 2 ? rod(0.026, 0.06) : box(0.07, 0.045, 0.05, 0.01), row === 0 ? m.steel : m.cast, x + (rnd() - 0.5) * 0.08, 0.04 + i * 0.018, 0.02 + (rnd() - 0.5) * 0.14);
        o.rotation.set((rnd() - 0.5) * 0.7, rnd() * 3, (rnd() - 0.5) * 0.7);
      }
    });
  });
  return g;
}

function toolBoard(m: Materials) {
  const g = new THREE.Group();
  castors(g, m, 0.38, 0.17);
  part(g, box(0.86, 0.04, 0.4), m.painted, 0, 0.12, 0);
  for (const x of [-0.4, 0.4]) part(g, box(0.04, 1.6, 0.04), m.aluminium, x, 0.92, -0.06);
  part(g, box(0.78, 0.92, 0.018), m.board, 0, 1.22, -0.05);
  part(g, box(0.78, 0.14, 0.2, 0.01), m.brand, 0, 0.6, 0);
  part(g, box(0.78, 0.14, 0.2, 0.01), m.painted, 0, 0.44, 0);
  for (const y of [0.6, 0.44]) part(g, box(0.2, 0.014, 0.018, 0.005), m.steel, 0, y + 0.02, 0.11);
  const z = -0.024;
  // Chaves combinadas em tamanhos decrescentes
  for (let i = 0; i < 5; i++) {
    const l = 0.3 - i * 0.035, x = -0.32 + i * 0.062, r = 0.021 - i * 0.002;
    part(g, box(r * 0.75, l, 0.007, 0.003), m.steel, x, 1.45 - l / 2, z);
    part(g, new THREE.TorusGeometry(r, r * 0.36, 8, 20), m.steel, x, 1.45, z);
    part(g, new THREE.TorusGeometry(r, r * 0.4, 8, 20, 4.4).rotateZ(-0.6), m.steel, x, 1.45 - l - r, z);
  }
  for (let i = 0; i < 4; i++) {
    part(g, lathe([[0.0001, 0], [0.014, 0.004], [0.017, 0.05], [0.012, 0.09], [0.006, 0.1]]), i % 2 ? m.brand : m.tool, 0.08 + i * 0.06, 1.41, z + 0.012);
    part(g, rod(0.0035, 0.13 - i * 0.015), m.steel, 0.08 + i * 0.06, 1.35 + i * 0.008, z + 0.012);
  }
  part(g, box(0.024, 0.26, 0.02, 0.008), m.pallet, -0.28, 0.94, z + 0.008);
  part(g, box(0.11, 0.036, 0.036, 0.008), m.steel, -0.28, 1.07, z + 0.012);
  bake(g);
  const tool = bake(driver(m));
  tool.position.set(0, 1.12, 0.03);
  tool.rotation.y = Math.PI / 2;
  g.add(tool);
  return { group: g, tool };
}

function bench(m: Materials) {
  const g = new THREE.Group();
  for (const x of [-0.62, 0.62]) {
    for (const z of [-0.28, 0.28]) { part(g, box(0.05, 0.86, 0.05), m.aluminium, x, 0.45, z); part(g, rod(0.035, 0.02), m.rubber, x, 0.01, z); }
    part(g, box(0.045, 1.25, 0.045), m.aluminium, x, 1.5, -0.29);
    part(g, box(0.04, 0.04, 0.5), m.aluminium, x, 0.2, 0);
  }
  part(g, box(1.24, 0.025, 0.46), m.painted, 0, 0.23, 0);
  part(g, box(1.36, 0.04, 0.68, 0.008), m.top, 0, 0.9, 0);
  part(g, box(0.86, 0.006, 0.44, 0.003), m.mat, 0, 0.923, 0.08);
  part(g, box(1.28, 0.045, 0.045), m.aluminium, 0, 2.1, -0.29);
  part(g, box(1.28, 0.04, 0.03), m.aluminium, 0, 1.18, -0.29);
  // Luminária
  for (const x of [-0.4, 0.4]) part(g, box(0.025, 0.02, 0.3), m.aluminium, x, 2.08, -0.15);
  part(g, box(1.0, 0.035, 0.1, 0.012), m.painted, 0, 2.06, 0);
  part(g, box(0.94, 0.008, 0.06, 0.003), m.lamp, 0, 2.04, 0).castShadow = false;
  // Instrução de trabalho no monitor
  part(g, box(0.4, 0.25, 0.022, 0.008), m.rubber, 0.3, 1.42, -0.25);
  part(g, new THREE.PlaneGeometry(0.375, 0.225), m.screen, 0.3, 1.42, -0.2385).castShadow = false;
  part(g, box(0.03, 0.16, 0.03), m.painted, 0.3, 1.25, -0.28);
  // Contentores pequenos no trilho
  const small = binGeometry(0.11, 0.08, 0.14);
  [-0.52, -0.39, -0.26, -0.13].forEach((x, i) => { part(g, small, i % 2 ? m.binRed : m.bin, x, 1.13, -0.2); part(g, box(0.07, 0.03, 0.09, 0.012), m.steel, x, 1.155, -0.2); });
  part(g, box(0.16, 0.2, 0.2, 0.006), m.carton, -0.42, 0.345, 0);
  part(g, box(0.3, 0.14, 0.3, 0.006), m.bin, 0.3, 0.315, 0);
  // Dispositivo de fixação
  part(g, box(0.26, 0.024, 0.2, 0.006), m.steel, 0, 0.937, 0.15);
  for (const x of [-0.11, 0.11]) { part(g, box(0.024, 0.05, 0.09, 0.006), m.painted, x, 0.973, 0.15); part(g, rod(0.008, 0.05), m.brand, x, 1.01, 0.15); }
  return g;
}

function exitPallet(m: Materials) {
  const g = new THREE.Group();
  for (const z of [-0.24, 0, 0.24]) for (const x of [-0.3, 0, 0.3]) part(g, box(0.1, 0.075, 0.09, 0.004), m.pallet, x, 0.06, z);
  for (const z of [-0.24, 0, 0.24]) part(g, box(0.74, 0.02, 0.09, 0.004), m.pallet, 0, 0.012, z);
  for (let i = 0; i < 6; i++) part(g, box(0.105, 0.02, 0.58, 0.004), m.pallet, -0.315 + i * 0.126, 0.108, 0);
  const carton = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    part(g, box(w, h, d, 0.005), m.carton, x, y + h / 2, z);
    part(g, box(w + 0.002, 0.002, 0.05, 0.001), m.kraft, x, y + h, z);
    part(g, box(0.05, 0.04, 0.002, 0.001), m.paper, x + 0.06, y + h * 0.55, z + d / 2 + 0.001);
  };
  carton(0.18, 0.118, -0.14, 0.34, 0.26, 0.27);
  carton(0.18, 0.378, -0.14, 0.34, 0.26, 0.27);
  carton(0.18, 0.118, 0.14, 0.34, 0.26, 0.27);
  carton(-0.18, 0.118, 0, 0.34, 0.26, 0.5);
  // Caixa aberta onde o produto é depositado
  part(g, binGeometry(0.34, 0.16, 0.42).rotateY(-Math.PI / 2), m.bin, -0.15, 0.378, 0.02);
  return g;
}

/* ---------- Faixa do percurso no piso ---------- */

const RIBBON_STEPS = 900;
function ribbon(durations: number[], improved: boolean, jitter: number) {
  const total = sum(durations), pos: number[] = [], index: number[] = [];
  let nx = 0, nz = 1;
  for (let i = 0; i <= RIBBON_STEPS; i++) {
    const t = (i / RIBBON_STEPS) * total * 0.9999;
    const [x, z] = toWorld(positionAt(t, durations, improved, jitter));
    const [x2, z2] = toWorld(positionAt(Math.min(total * 0.9999, t + 0.03), durations, improved, jitter));
    const d = Math.hypot(x2 - x, z2 - z);
    if (d > 1e-4 && d < 0.3) { nx = -(z2 - z) / d; nz = (x2 - x) / d; }
    pos.push(x + nx * 0.021, 0, z + nz * 0.021, x - nx * 0.021, 0, z - nz * 0.021);
    if (i) { const b = i * 2; index.push(b - 2, b, b - 1, b - 1, b, b + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  return g;
}

/* ---------- Cena ---------- */

/** Enquadramento de cada etapa: alvo, meia largura visível, giro e inclinação. */
const VIEWS = [
  { at: [0, 0.62, -0.45], half: 3.4, theta: -0.1, phi: 0.88 },
  { at: [0.1, 0.5, -0.45], half: 3.6, theta: 0.42, phi: 1.06 },
  { at: [0, 0.62, -0.45], half: 3.4, theta: -0.1, phi: 0.88 },
  { at: [0.45, 0.85, -0.35], half: 2.75, theta: -0.45, phi: 1.08 },
] as const;

export function createMethodScene({ canvas, labels, step, t }: Options): MethodScene {
  const light = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, light ? 1.75 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfe2e5);
  scene.fog = new THREE.Fog(0xdfe2e5, 17, 34);
  const env = hallEnvironment(renderer, 0x9aa0a6, 0x8d9195);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.5;
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.5);
  sun.position.set(-3.2, 6.5, 3.4);
  sun.target.position.set(0, 0, -0.5);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(light ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -4.6, right: 4.6, top: 3.8, bottom: -3.8, near: 1, far: 14 });
  sun.shadow.normalBias = 0.015;
  sun.shadow.radius = 5;
  scene.add(sun, sun.target);

  const m = createMaterials();

  /* Piso de epóxi com juntas a cada metro */
  const rnd = seeded(31);
  const floorMap = canvasTexture(1024, 1024, (g) => {
    speckle(g, 1024, 186, 7, 90, rnd);
    g.strokeStyle = "rgba(110,116,122,.55)";
    g.lineWidth = 2.5;
    for (let i = 0; i < 4; i++) { const p = i * 256 + 1; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 1024); g.moveTo(0, p); g.lineTo(1024, p); g.stroke(); }
  });
  floorMap.repeat.set(10, 10);
  const floor = part(scene, new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ map: floorMap, roughness: 0.5 }));
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;

  /* Fundo do galpão */
  const hall = new THREE.Group();
  scene.add(hall);
  part(hall, new THREE.PlaneGeometry(40, 8), new THREE.MeshStandardMaterial({ color: 0xc9cdd1, roughness: 0.8 }), 0, 4, -5.2).castShadow = false;
  part(hall, new THREE.BoxGeometry(40, 0.9, 0.04), new THREE.MeshStandardMaterial({ color: 0x8b929a, roughness: 0.7 }), 0, 0.45, -5.18).castShadow = false;
  for (const x of [-6.6, -2.2, 2.2, 6.6]) part(hall, box(0.24, 6, 0.24, 0.02), m.aluminium, x, 3, -5);
  for (const x0 of [-5.6, 3.1]) {
    for (const x of [0, 2.4]) for (const z of [-4.8, -4.1]) part(hall, box(0.08, 3, 0.08), m.bin, x0 + x, 1.5, z);
    for (const y of [0.9, 1.95]) {
      for (const z of [-4.8, -4.1]) part(hall, box(2.4, 0.1, 0.05), m.tool, x0 + 1.2, y, z);
      part(hall, box(2.36, 0.02, 0.7), m.pallet, x0 + 1.2, y + 0.06, -4.45);
    }
    for (const y of [0, 0.97, 2.02]) for (let i = 0; i < 4; i++) {
      if (rnd() < 0.2) continue;
      const h = 0.35 + rnd() * 0.3;
      part(hall, box(0.46, h, 0.5, 0.01), i % 3 === 2 ? m.bin : m.carton, x0 + 0.38 + i * 0.55, y + h / 2, -4.4 + (rnd() - 0.5) * 0.1);
    }
  }
  bake(hall);

  /* Posto de trabalho */
  const flangeGeo = flange();
  const table = bake(bench(m));
  const [bx, bz] = toWorld(BENCH_AT);
  table.position.set(bx, 0, bz);
  const rack = bake(partsRack(m, flangeGeo)), board = toolBoard(m), pallet = bake(exitPallet(m));
  const furniture: Record<Place, THREE.Group> = { pecas: rack, ferramentas: board.group, saida: pallet };
  scene.add(table, rack, board.group, pallet);

  /** Carcaça do redutor montada no posto; a flange é a peça que o operador busca. */
  const product = () => {
    const g = new THREE.Group();
    part(g, box(0.15, 0.085, 0.13, 0.02), m.cast, 0, 0.0425, 0);
    part(g, rod(0.03, 0.18).rotateZ(Math.PI / 2), m.steel, 0, 0.045, 0);
    part(g, rod(0.058, 0.02), m.cast, 0, 0.092, 0);
    const top = part(g, flangeGeo, m.steel, 0, 0.102, 0);
    g.scale.setScalar(1.15);
    return { g, top };
  };
  const onBench = product(), inHand = product(), delivered = product();
  onBench.g.position.set(bx, 0.95, bz + 0.15);
  scene.add(onBench.g);
  delivered.g.position.set(-0.15, 0.39, 0.02);
  pallet.add(delivered.g);
  const operator = new Operator(m);
  scene.add(operator.root);
  const loosePart = part(operator.carry, flangeGeo, m.steel);
  const heldTool = bake(driver(m)), restingTool = bake(driver(m));
  operator.carry.add(inHand.g, heldTool);
  restingTool.position.set(bx + 0.3, 0.955, bz + 0.12);
  restingTool.rotation.set(0, 0.7, Math.PI / 2);
  scene.add(restingTool);

  /* Marcas no piso */
  const paint = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide });
  const flat = (g: THREE.BufferGeometry, mat: THREE.Material, y: number, order: number) => {
    const o = part(scene, g, mat, 0, y, 0);
    o.castShadow = false;
    o.renderOrder = order;
    return o;
  };
  const oldPaths = LAPS.map((l, i) => flat(ribbon(DURATIONS.walk, false, l.jitter), paint(RED), 0.003 + i * 0.0008, 1 + i));
  const newPath = flat(ribbon(DURATIONS.walkAfter, true, 0), paint(RED), 0.008, 8);
  const strip = (w: number, d: number, mat: THREE.Material, parent: THREE.Object3D) => {
    const o = part(parent, new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat, 0, 0.004, 0);
    o.castShadow = false;
    return o;
  };
  const SIZE: Record<Place, [number, number]> = { pecas: [1.0, 0.72], ferramentas: [1.0, 0.72], saida: [0.94, 0.78] };
  const tapes = (Object.keys(SIZE) as Place[]).map((p) => {
    const [w, d] = SIZE[p], g = new THREE.Group();
    scene.add(g);
    // Quatro lados, aplicados em sequência a partir de um canto.
    const sides = [[w, 0.055, 0, d / 2], [0.055, d, w / 2, 0], [w, 0.055, 0, -d / 2], [0.055, d, -w / 2, 0]].map(([sw, sd, x, z], i) => ({ o: strip(sw, sd, m.tape, g), x, z, sw, sd, i }));
    return { p, g, sides };
  });
  const ghosts = new THREE.Group();
  scene.add(ghosts);
  for (const p of ["pecas", "ferramentas"] as const) {
    const [x, z] = toWorld(placeBefore(p)), w = 0.86, d = 0.52;
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) strip(0.07, 0.018, m.ghost, ghosts).position.set(x - w / 2 + 0.035 + (i * (w - 0.07)) / 6, 0.004, z + (s * d) / 2);
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) strip(0.018, 0.07, m.ghost, ghosts).position.set(x + (s * w) / 2, 0.004, z - d / 2 + 0.08 + (i * (d - 0.16)) / 3);
  }
  const RULER: [number, number] = [-2.75, 0.85];
  strip(1, 0.022, m.ruler, scene).position.set(RULER[0] + 0.5, 0.004, RULER[1]);
  for (const x of [0, 1]) strip(0.022, 0.12, m.ruler, scene).position.set(RULER[0] + x, 0.004, RULER[1]);

  /* ---------- Pose do operador ---------- */
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  function poseFor(f: Frame): Pose {
    const { index, u } = f.element, e = CYCLE[index];
    const still = f.clock <= 0 || f.clock >= sum(f.durations);
    const rest: Pose = { lean: 0, look: 0, nod: 0.05, hands: [operator.swing(0), operator.swing(1)] };
    if (still) return { ...rest, hands: [V(0.2, 0.97, 0.36), V(-0.2, 0.97, 0.36)], nod: 0.25 };
    const wave = Math.sin(f.clock * 2.6);
    switch (index) {
      case 1: return { lean: 0.1, look: wave * 0.45, nod: 0.3, hands: [V(0.16 + wave * 0.12, 1.02, 0.42), V(-0.12 + wave * 0.16, 1.06 + Math.cos(f.clock * 2.6) * 0.05, 0.5)] };
      case 2: return { lean: 0.16, look: 0, nod: 0.35, hands: [V(0.16, 1.0, 0.4), u < 0.6 ? V(-0.04, 0.99, 0.56) : V(-0.08, 1.12, 0.38)] };
      case 3: return { ...rest, hands: [V(0.05, 1.08, 0.33), V(-0.07, 1.08, 0.33)] };
      case 4: case 8: return { lean: 0.17, look: 0, nod: 0.45, hands: [V(0.09, 1.07, 0.5), V(-0.08, index === 8 ? 1.24 : 1.13, 0.47)] };
      case 6: return { lean: 0.08, look: 0, nod: 0, hands: [V(0.24, 0.9, 0.2), u < 0.6 ? V(-0.02, 1.14, 0.55) : V(-0.14, 1.12, 0.34)] };
      case 7: return { ...rest, hands: [rest.hands[0], V(-0.17, 1.08, 0.3)] };
      case 9: {
        // Aperta os seis parafusos em volta da flange.
        const screw = Math.floor(u * 6), a = (screw / 6) * Math.PI * 2, press = Math.sin(clamp01(u * 6 - screw) * Math.PI);
        return { lean: 0.2, look: 0, nod: 0.5, hands: [V(0.1, 1.05, 0.5), V(-0.03 + Math.cos(a) * 0.05, 1.33 - press * 0.05, 0.5 + Math.sin(a) * 0.05)] };
      }
      case 10: return { ...rest, hands: [V(0.11, 1.02, 0.34), V(-0.11, 1.02, 0.34)] };
      case 11: { const low = smooth(u * 2.4) * smooth((1 - u) * 2.4 + 0.1); return { lean: 0.62 * low, look: 0, nod: 0.3, hands: [V(0.11, lerp(1.0, 0.54, low), lerp(0.36, 0.55, low)), V(-0.11, lerp(1.0, 0.54, low), lerp(0.36, 0.55, low))] }; }
      default: return e.kind === "andar" ? rest : { ...rest, nod: 0.3 };
    }
  }

  function placeItems(f: Frame) {
    const { index, u } = f.element, done = f.clock >= sum(f.durations);
    const holdingPart = (index === 2 && u > 0.55) || index === 3 || (index === 4 && u < 0.7);
    const holdingTool = (index === 6 && u > 0.55) || (index > 6 && index < 10);
    const holdingProduct = index === 10 || (index === 11 && u < 0.5);
    const l = operator.hand(0), r = operator.hand(1);
    loosePart.visible = holdingPart;
    loosePart.position.set(index === 3 ? 0 : r.x, r.y - 0.03, r.z + 0.05);
    heldTool.visible = holdingTool;
    heldTool.position.set(r.x, r.y + 0.0, r.z + 0.03);
    heldTool.rotation.x = index === 9 || index === 8 ? Math.PI / 2 : 0.5;
    board.tool.visible = index < 6 || (index === 6 && u <= 0.55);
    restingTool.visible = index >= 10;
    inHand.g.visible = holdingProduct;
    inHand.g.position.set((l.x + r.x) / 2, (l.y + r.y) / 2 - 0.05, (l.z + r.z) / 2 + 0.05);
    onBench.g.visible = index < 10;
    onBench.top.visible = index > 4 || (index === 4 && u >= 0.7);
    delivered.g.visible = index > 11 || (index === 11 && u >= 0.5) || done;
  }

  /* ---------- Câmera ---------- */
  const camera = new THREE.PerspectiveCamera(20, 1, 0.5, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = controls.enablePan = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.42;
  controls.minAzimuthAngle = -1.2;
  controls.maxAzimuthAngle = 1.2;
  canvas.style.touchAction = "pan-y"; // arrastar na vertical continua rolando a página
  let touched = false, width = 0, height = 0;
  controls.addEventListener("start", () => { touched = true; });
  const orbit = new THREE.Spherical(12, VIEWS[step].phi, VIEWS[step].theta), goal = new THREE.Vector3();
  const distance = (half: number) => half / Math.tan(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(camera.aspect, 1.9)));

  function updateCamera(dt: number, snap: boolean) {
    const v = VIEWS[current.step], k = snap ? 1 : 1 - Math.exp(-dt * 2.6);
    const now = new THREE.Spherical().setFromVector3(goal.copy(camera.position).sub(controls.target));
    controls.target.lerp(goal.set(v.at[0], v.at[1], v.at[2]), k);
    orbit.radius = lerp(orbit.radius, distance(v.half), k);
    if (touched) { orbit.theta = now.theta; orbit.phi = now.phi; }
    else { orbit.theta = lerp(orbit.theta, v.theta, k); orbit.phi = lerp(orbit.phi, v.phi, k); }
    camera.position.setFromSpherical(orbit).add(controls.target);
    controls.update();
  }

  const v3 = new THREE.Vector3();
  function placeLabels(f: Frame) {
    const spots: [number, number, number][] = [
      [rack.position.x, 1.62, rack.position.z - 0.2], [bx, 2.22, bz - 0.29], [board.group.position.x, 1.8, board.group.position.z],
      [pallet.position.x, 0.78, pallet.position.z], [RULER[0] + 0.5, 0, RULER[1] + 0.1], [operator.root.position.x, 1.98, operator.root.position.z],
    ];
    labels.forEach((el, i) => {
      v3.set(...spots[i]).project(camera);
      const half = el.offsetWidth / 2 + 6;
      const x = Math.min(Math.max((v3.x * 0.5 + 0.5) * width, half), width - half), y = (-v3.y * 0.5 + 0.5) * height;
      el.style.transform = `translate(${x.toFixed(1)}px, ${Math.max(y, i === 4 ? 0 : el.offsetHeight + 4).toFixed(1)}px) translate(-50%, ${i === 4 ? "2px" : "-100%"})`;
    });
    labels[5].style.opacity = f.working ? "1" : "0";
  }

  /* ---------- Quadro ---------- */
  const current = { step, t };
  let visible = true, raf = 0, last = 0, awake = 1, drawn = "";
  let previous: [number, number] | null = null;

  function draw(dt: number, snap = false) {
    const f = frameAt(current.step, current.t);
    for (const p of Object.keys(furniture) as Place[]) { const [x, z] = toWorld(f.places[p]); furniture[p].position.set(x, 0, z); }

    const at = toWorld(positionAt(f.clock, f.durations, f.improved, f.jitter));
    const facing = Math.PI / 2 - THREE.MathUtils.degToRad(facingAt(f.clock, f.durations, f.improved, f.jitter));
    const jump = previous ? Math.hypot(at[0] - previous[0], at[1] - previous[1]) : 9;
    const cut = snap || jump > 0.7; // troca de etapa: sem passo falso entre as duas posições
    operator.update(at, facing, cut ? 0 : jump, dt, cut ? 1 : 1 - Math.exp(-dt * 13), poseFor(f));
    previous = at;
    placeItems(f);

    oldPaths.forEach((o, i) => {
      o.geometry.setDrawRange(0, Math.floor(f.laps[i] * RIBBON_STEPS) * 6);
      (o.material as THREE.MeshStandardMaterial).opacity = lerp(i === 0 && current.step < 2 ? 1 : 0.62, 0.1, f.faded);
    });
    newPath.geometry.setDrawRange(0, Math.floor(f.fresh * RIBBON_STEPS) * 6);
    ghosts.visible = current.step === 2;
    m.ghost.opacity = f.layout.pecas;
    tapes.forEach(({ p, g, sides }) => {
      g.visible = f.tape > 0;
      g.position.set(furniture[p].position.x, 0, furniture[p].position.z);
      sides.forEach(({ o, x, z, sw, sd, i }) => {
        const u = Math.max(0.0001, clamp01(f.tape * 4 - i)), along = sw > sd, dir = i === 0 || i === 3 ? 1 : -1;
        o.scale.set(along ? u : 1, 1, along ? 1 : u);
        o.position.set(x - (along ? (dir * (1 - u) * sw) / 2 : 0), 0.004, z + (along ? 0 : ((i === 1 ? 1 : -1) * (1 - u) * sd) / 2));
      });
    });

    updateCamera(dt, snap);
    renderer.render(scene, camera);
    placeLabels(f);
  }

  function resize() {
    const b = canvas.parentElement!.getBoundingClientRect();
    if (!b.width || !b.height) return;
    width = b.width;
    height = b.height;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw(0, true);
  }
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    // Parado e sem ninguém arrastando, a cena não gasta GPU.
    const p = camera.position, state = `${current.step}|${current.t}|${p.x.toFixed(4)}|${p.y.toFixed(4)}|${p.z.toFixed(4)}`;
    if (state !== drawn) { drawn = state; awake = 0.6; }
    if (awake > 0) { awake -= dt; draw(dt); } else if (touched) controls.update();
  }
  function run() {
    cancelAnimationFrame(raf);
    last = 0;
    if (visible && !document.hidden) raf = requestAnimationFrame(loop);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement!);
  document.addEventListener("visibilitychange", run);
  resize();
  run();

  return {
    show(nextStep, nextT) {
      if (nextStep !== current.step) touched = false;
      current.step = nextStep;
      current.t = nextT;
    },
    setVisible(v) { if (v !== visible) { visible = v; run(); } },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", run);
      controls.dispose();
      const used = new Set<THREE.Material>(Object.values(m));
      scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); used.add(o.material as THREE.Material); } });
      for (const mat of used) {
        for (const val of Object.values(mat)) if (val instanceof THREE.Texture) val.dispose();
        mat.dispose();
      }
      env.dispose();
      renderer.dispose();
    },
  };
}
