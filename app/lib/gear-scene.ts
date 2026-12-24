import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { clamp01, lerp, merged, move, smooth } from "./scene-kit";

/**
 * Redutor planetário da abertura: aberto (entender), escaneado (medir) e girando (evoluir).
 * Solar 16 dentes, quatro satélites de 16 e coroa fixa de 48, o que dá relação 4:1.
 */
export const SUN = 16, PLANET = 16, RING = 48, RATIO = 1 + RING / SUN;
export const GEAR_SECONDS = [5.5, 6, 8.5];
const COUNT = 4, MODULE = 0.1, DEPTH = 0.62, ORBIT = ((SUN + PLANET) * MODULE) / 2;
const TAU = Math.PI * 2;

/** Contorno de dentes em evolvente. `grow` engorda o dente, para abrir a folga da coroa. */
function toothedPath(teeth: number, tip: number, root: number, grow: number) {
  const pressure = THREE.MathUtils.degToRad(22), inv = (a: number) => Math.tan(a) - a;
  const pitch = (teeth * MODULE) / 2, base = pitch * Math.cos(pressure);
  const half = (r: number) => {
    const a = r <= base ? 0 : Math.acos(base / r);
    return Math.PI / (2 * teeth) + grow / pitch + inv(pressure) - inv(a);
  };
  const low = pitch - root * MODULE, high = pitch + tip * MODULE, radii = [low, ...[0, 0.25, 0.5, 0.75, 1].map((u) => lerp(Math.max(low, base), high, u))];
  const points: THREE.Vector2[] = [];
  for (let i = 0; i < teeth; i++) {
    const c = (i / teeth) * TAU, at = (r: number, a: number) => points.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    radii.forEach((r) => at(r, c - half(r)));
    [...radii].reverse().forEach((r) => at(r, c + half(r)));
  }
  return points;
}

const circle = (r: number, x = 0, y = 0) => new THREE.Path().absarc(x, y, r, 0, TAU, true);
function extrude(shape: THREE.Shape, depth: number, bevel = 0.018, curveSegments = 40) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments });
  return g.translate(0, 0, -depth / 2 + bevel);
}
const gear = (teeth: number, bore: number) => {
  const s = new THREE.Shape(toothedPath(teeth, 0.95, 1.2, -0.004));
  s.holes.push(circle(bore));
  return extrude(s, DEPTH, 0.014, 24);
};
const rod = (r: number, h: number, z = 0, seg = 40) => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2).translate(0, 0, z);
const tube = (outer: number, inner: number, depth: number, z = 0) => {
  const s = new THREE.Shape().absarc(0, 0, outer, 0, TAU, false);
  s.holes.push(circle(inner));
  return extrude(s, depth, 0.012, 64).translate(0, 0, z);
};
/** Estrela de quatro braços que segura os satélites. */
function spider() {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < 160; i++) {
    const a = (i / 160) * TAU, r = 0.66 + 1.36 * Math.pow(0.5 + 0.5 * Math.cos(a * COUNT), 2.2);
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  const s = new THREE.Shape(pts);
  s.holes.push(circle(0.5));
  for (let i = 0; i < COUNT; i++) s.holes.push(circle(0.2, Math.cos((i / COUNT) * TAU) * ORBIT, Math.sin((i / COUNT) * TAU) * ORBIT));
  return extrude(s, 0.2, 0.03, 32);
}
const around = (n: number, r: number, make: () => THREE.BufferGeometry, turn = 0) =>
  Array.from({ length: n }, (_, i) => move(make(), Math.cos((i / n) * TAU + turn) * r, Math.sin((i / n) * TAU + turn) * r, 0));

/** Estúdio escuro com painéis de luz: é o que aparece refletido no metal. */
function studio(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  const add = (g: THREE.BufferGeometry, tone: [number, number, number], at: [number, number, number], side: THREE.Side = THREE.DoubleSide) => {
    const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(...tone), side }));
    o.position.set(...at);
    o.lookAt(0, 0, 0);
    room.add(o);
  };
  add(new THREE.SphereGeometry(20, 24, 16), [0.09, 0.095, 0.105], [0, 0, 0.001], THREE.BackSide);
  add(new THREE.PlaneGeometry(9, 7), [3.0, 3.05, 3.15], [2, 5.5, 12]);
  add(new THREE.PlaneGeometry(4, 13), [3.4, 3.4, 3.5], [-11, 2, 6]);
  add(new THREE.PlaneGeometry(4, 12), [2.4, 2.5, 2.7], [13, 1, 3]);
  add(new THREE.PlaneGeometry(14, 5), [4.5, 4.5, 4.5], [0, 13, -1]);
  add(new THREE.PlaneGeometry(5, 9), [1.5, 1.53, 1.6], [-6.5, -2, 10.5]);
  add(new THREE.PlaneGeometry(8, 3), [1.3, 1.3, 1.4], [5, -4, 11]);
  add(new THREE.PlaneGeometry(5, 9), [2.6, 0.2, 0.32], [-9, 0, -9]);
  const pmrem = new THREE.PMREMGenerator(renderer), target = pmrem.fromScene(room, 0.03);
  pmrem.dispose();
  room.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  return target;
}

export type GearScene = {
  show: (step: number, t: number, fresh: boolean) => void;
  setVisible: (v: boolean) => void;
  dispose: () => void;
};
type Options = { canvas: HTMLCanvasElement; labels: HTMLElement[]; brand: HTMLImageElement; step: number; t: number };

export function createGearScene({ canvas, labels, brand, step, t }: Options): GearScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const env = studio(renderer);
  scene.environment = env.texture;
  scene.environmentIntensity = 1.05;
  const key = new THREE.DirectionalLight(0xfff3e6, 2.6);
  key.position.set(3.5, 6, 6);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(1024);
  Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4, bottom: -4, near: 1, far: 18 });
  key.shadow.normalBias = 0.02;
  const rim = new THREE.DirectionalLight(0xff4a5a, 2.2);
  rim.position.set(-6, 1.5, -4);
  scene.add(key, rim);

  const metal = (color: number, roughness: number, metalness = 1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const steel = metal(0xd3d7dc, 0.3), bright = metal(0xe4e7ea, 0.16), dark = metal(0x7a808a, 0.4, 0.9), red = metal(0xc4122a, 0.36, 0.4), black = metal(0x33363c, 0.45, 0.6);
  const logo = new THREE.Texture(brand);
  logo.colorSpace = THREE.SRGBColorSpace;
  logo.anisotropy = 8;
  logo.needsUpdate = true;
  const plate = new THREE.MeshStandardMaterial({ map: logo, roughness: 0.55, metalness: 0.1 });

  /* ---------- Peças, do fundo para a frente ---------- */
  const rig = new THREE.Group();
  scene.add(rig);
  const glow: { lines: THREE.LineSegments; material: THREE.LineBasicMaterial }[] = [];
  /** `home` é a posição montada no eixo; `apart`, a da vista explodida. */
  const layer = (home: number, apart: number) => {
    const group = new THREE.Group(), material = new THREE.LineBasicMaterial({ color: 0xff5a68, transparent: true, opacity: 0, depthWrite: false });
    rig.add(group);
    return { group, home, apart, material };
  };
  type Layer = ReturnType<typeof layer>;
  const part = (l: Layer, parent: THREE.Object3D, g: THREE.BufferGeometry, mat: THREE.Material, traced = false) => {
    const o = new THREE.Mesh(g, mat);
    o.castShadow = o.receiveShadow = true;
    parent.add(o);
    if (traced) {
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(g, 35), l.material);
      o.add(lines);
      glow.push({ lines, material: l.material });
    }
    return o;
  };

  const cover = layer(-0.62, -3.1), ringLayer = layer(0, -1.55), back = layer(-0.44, -0.35), planetLayer = layer(0, 0.75), sunLayer = layer(0, 1.95), front = layer(0.44, 3.0);
  const layers = [cover, ringLayer, back, planetLayer, sunLayer, front];

  part(cover, cover.group, tube(2.86, 0.62, 0.3), dark, true);
  part(cover, cover.group, tube(1.0, 0.44, 0.42, -0.24), black);
  part(cover, cover.group, merged(around(12, 2.63, () => rod(0.085, 0.1, 0.18, 6), TAU / 24)), bright);

  const ringShape = new THREE.Shape().absarc(0, 0, 2.86, 0, TAU, false);
  ringShape.holes.push(new THREE.Path(toothedPath(RING, 1.2, 0.95, 0.004).reverse()));
  for (let i = 0; i < 12; i++) ringShape.holes.push(circle(0.07, Math.cos((i / 12) * TAU + TAU / 24) * 2.63, Math.sin((i / 12) * TAU + TAU / 24) * 2.63));
  const ring = part(ringLayer, ringLayer.group, extrude(ringShape, DEPTH + 0.2, 0.02, 96), dark, true);
  ring.rotation.z = -Math.PI / RING; // alinha os vãos da coroa aos dentes dos satélites
  part(ringLayer, ringLayer.group, tube(2.93, 2.84, 0.16), red);
  part(ringLayer, ringLayer.group, move(new RoundedBoxGeometry(2.5, 0.78, 0.94, 3, 0.05), 0, -3.12, 0), dark);
  part(ringLayer, ringLayer.group, move(new RoundedBoxGeometry(3.7, 0.2, 1.2, 3, 0.05), 0, -3.5, 0), black);
  part(ringLayer, ringLayer.group, move(new THREE.PlaneGeometry(1.34, 0.643), 0, -3.07, 0.476), plate).castShadow = false;

  const carriers = [back, front].map((l, i) => {
    const g = new THREE.Group();
    l.group.add(g);
    part(l, g, spider(), red, true);
    part(l, g, tube(0.62, 0.42, 0.3), bright);
    part(l, g, merged(around(COUNT, ORBIT, () => rod(0.17, i ? 0.26 : 0.24, 0))), bright);
    return g;
  });

  const planetGeometry = gear(PLANET, 0.36);
  const planets = Array.from({ length: COUNT }, () => {
    const g = new THREE.Group();
    planetLayer.group.add(g);
    part(planetLayer, g, planetGeometry, steel, true);
    part(planetLayer, g, tube(0.365, 0.27, DEPTH + 0.05), bright);
    part(planetLayer, g, merged(around(9, 0.222, () => rod(0.045, DEPTH + 0.02, 0, 12))), dark);
    part(planetLayer, g, rod(0.172, DEPTH + 0.14), bright);
    return g;
  });

  const sun = new THREE.Group();
  sunLayer.group.add(sun);
  part(sunLayer, sun, gear(SUN, 0.3), steel, true);
  part(sunLayer, sun, rod(0.32, 1.7, 0.42), bright);
  part(sunLayer, sun, tube(0.42, 0.3, 0.1, 0.38), dark);
  part(sunLayer, sun, new THREE.BoxGeometry(0.1, 0.1, 0.42).translate(0, 0.32, 1.02), black);

  /* ---------- Varredura da medição ---------- */
  const scan = new THREE.Group();
  const beam = new THREE.MeshBasicMaterial({ color: 0xff3b4e, transparent: true, opacity: 0, depthWrite: false });
  const veil = new THREE.MeshBasicMaterial({ color: 0xff3b4e, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  scan.add(new THREE.Mesh(new THREE.TorusGeometry(3.12, 0.016, 8, 120), beam), new THREE.Mesh(new THREE.CircleGeometry(3.12, 80), veil));
  rig.add(scan);

  /* ---------- Câmera e arrasto ---------- */
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 80);
  let width = 0, height = 0, yaw = 0, pitch = 0, held: { x: number; y: number; id: number } | null = null;
  canvas.style.touchAction = "pan-y"; // arrastar na vertical continua rolando a página
  const down = (e: PointerEvent) => { held = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); };
  const drag = (e: PointerEvent) => {
    if (!held || held.id !== e.pointerId) return;
    yaw = THREE.MathUtils.clamp(yaw - (e.clientX - held.x) * 0.008, -1.5, 1.5);
    pitch = THREE.MathUtils.clamp(pitch - (e.clientY - held.y) * 0.005, -0.6, 0.45);
    held.x = e.clientX; held.y = e.clientY;
    awake = 1;
  };
  const up = () => { held = null; awake = 3; };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", drag);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  /* ---------- Quadro ---------- */
  const now = { step, t, fresh: true };
  let visible = true, raf = 0, last = 0, awake = 1, drawn = "";
  const v3 = new THREE.Vector3();

  /** Tudo sai do tempo da etapa, então pausar, voltar e repetir dão sempre o mesmo quadro. */
  function draw(dt: number) {
    const { step: s, t: at, fresh } = now, seconds = GEAR_SECONDS[s];
    const openness = layers.map((_, i) => {
      if (s === 0) return fresh ? 1 : smooth((at - i * 0.07) / 1.5);
      return s === 1 ? 1 : 1 - smooth((at - (layers.length - 1 - i) * 0.12) / 1.5);
    });
    layers.forEach((l, i) => { l.group.position.z = lerp(l.home, l.apart, openness[i]); });
    const open = openness[2];

    // Acelera depois de montado e, na volta do ciclo, já começa parado.
    const run = Math.max(0, at - 2.1), spin = s === 2 ? (run < 1.6 ? (run * run) / 3.2 : run - 0.8) * 0.62 : 0;
    const drift = s === 0 && !fresh ? ((GEAR_SECONDS[2] - 2.1 - 0.8) * 0.62) : 0;
    const arm = spin + drift;
    sun.rotation.z = arm * RATIO;
    carriers.forEach((c) => { c.rotation.z = arm; });
    planets.forEach((p, i) => {
      const b = arm + (i / COUNT) * TAU, phase = ((b - sun.rotation.z) * SUN) / TAU;
      p.position.set(Math.cos(b) * ORBIT, Math.sin(b) * ORBIT, 0);
      p.rotation.z = b + Math.PI - ((0.5 - phase) * TAU) / PLANET;
    });

    // A varredura cruza as peças da frente para o fundo.
    const pass = s === 1 ? clamp01((at - 0.5) / 4.2) : 0, z = lerp(4.3, -3.7, pass);
    const lit = s === 1 ? smooth(at / 0.5) * (1 - smooth((at - 4.5) / 0.5)) : 0;
    scan.position.z = z;
    beam.opacity = lit;
    veil.opacity = lit * 0.1;
    layers.forEach((l) => {
      const d = l.group.position.z - z;
      l.material.opacity = s === 1 ? smooth((d + 0.3) / 0.5) * lerp(0.35, 1, Math.exp(-d * d * 1.4)) * (1 - smooth((at - seconds + 0.6) / 0.6)) : 0;
    });
    glow.forEach((g) => { g.lines.visible = g.material.opacity > 0.01; });

    if (!held && dt) { const k = Math.exp(-dt * 0.7); yaw *= k; pitch *= k; }
    const progress = at / seconds;
    const theta = lerp(0.42, 0.98, open) + (s === 0 ? lerp(-0.08, 0.06, progress) : s === 1 ? lerp(0.06, -0.08, progress) : lerp(-0.08, -0.08, progress)) + yaw;
    const phi = lerp(1.32, 1.24, open) + pitch;
    const halfW = lerp(3.5, 4.7, open), halfH = lerp(3.6, 3.75, open);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), distance = Math.max(halfW / (tan * camera.aspect), halfH / tan);
    v3.set(0, -0.42, lerp(0, -0.42, open));
    camera.position.setFromSphericalCoords(distance, phi, theta).add(v3);
    camera.lookAt(v3);
    renderer.render(scene, camera);

    const spots: [Layer, number, number][] = [[planetLayer, ORBIT * 0.7 + 0.2, 1.75], [ringLayer, 0, 2.95], [sunLayer, 0, 0.85]];
    spots.forEach(([l, x, y], i) => {
      const el = labels[i], seen = s === 1 ? smooth((l.group.position.z - z) / 0.6) * (1 - smooth((at - seconds + 0.6) / 0.5)) : 0;
      v3.set(i === 0 ? 0 : x, y, l.group.position.z).project(camera);
      const half = el.offsetWidth / 2 + 4;
      const px = Math.min(Math.max((v3.x * 0.5 + 0.5) * width, half), width - half), py = Math.max((-v3.y * 0.5 + 0.5) * height, el.offsetHeight + 2);
      el.style.opacity = seen.toFixed(3);
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }

  function resize() {
    const b = canvas.parentElement!.getBoundingClientRect();
    if (!b.width || !b.height) return;
    width = b.width;
    height = b.height;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw(0);
  }
  function loop(time: number) {
    raf = requestAnimationFrame(loop);
    const dt = last ? Math.min((time - last) / 1000, 0.1) : 0;
    last = time;
    // Pausada e sem ninguém arrastando, a cena não gasta GPU.
    const state = `${now.step}|${now.t}`;
    if (state !== drawn) { drawn = state; awake = Math.max(awake, 0.3); }
    if (Math.abs(yaw) + Math.abs(pitch) > 0.002) awake = Math.max(awake, 0.1);
    if (awake > 0) { awake -= dt; draw(dt); }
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
    show(nextStep, nextT, fresh) { now.step = nextStep; now.t = nextT; now.fresh = fresh; },
    setVisible(v) { if (v !== visible) { visible = v; run(); } },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", run);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", drag);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      const used = new Set<THREE.Material>();
      scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); used.add(o.material as THREE.Material); } });
      used.forEach((mat) => mat.dispose());
      logo.dispose();
      env.dispose();
      renderer.dispose();
    },
  };
}
