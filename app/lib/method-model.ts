/**
 * Posto 2 visto de cima. Os tempos são os mesmos do simulador (44 s e 34 s) e hipotéticos.
 * A distância sai do desenho: o percurso do operador é medido e convertido em metros.
 */
export type Point = [x: number, y: number];
export type Kind = "andar" | "procurar" | "pegar" | "posicionar" | "montar";
export type Place = "pecas" | "ferramentas" | "saida";
type Element = { kind: Kind; before: number; after: number; to?: Place | "bancada"; from?: Place | "bancada" };

export const KINDS: Record<Kind, string> = { andar: "Andar", procurar: "Procurar", pegar: "Pegar", posicionar: "Posicionar", montar: "Montar" };

export const CYCLE: Element[] = [
  { kind: "andar", before: 2.4, after: 0.9, from: "bancada", to: "pecas" },
  { kind: "procurar", before: 3, after: 0 },
  { kind: "pegar", before: 3, after: 3 },
  { kind: "andar", before: 2.4, after: 0.9, from: "pecas", to: "bancada" },
  { kind: "posicionar", before: 3, after: 3 },
  { kind: "andar", before: 2.6, after: 0.9, from: "bancada", to: "ferramentas" },
  { kind: "pegar", before: 3, after: 3 },
  { kind: "andar", before: 2.6, after: 0.9, from: "ferramentas", to: "bancada" },
  { kind: "posicionar", before: 2, after: 2 },
  { kind: "montar", before: 14, after: 14 },
  { kind: "andar", before: 2, after: 1.7, from: "bancada", to: "saida" },
  { kind: "pegar", before: 2, after: 2 },
  { kind: "andar", before: 2, after: 1.7, from: "saida", to: "bancada" },
];

export const total = (when: "before" | "after", kind?: Kind) =>
  CYCLE.reduce((sum, e) => sum + (!kind || e.kind === kind ? e[when] : 0), 0);

/** Onde o operador para em cada ponto, e a curva do caminho até lá. */
const BENCH: Point = [380, 290];
const STOPS: Record<Place, { before: Point; after: Point; bendBefore: Point; bendAfter: Point }> = {
  pecas: { before: [128, 172], after: [290, 292], bendBefore: [205, 300], bendAfter: [335, 306] },
  ferramentas: { before: [640, 168], after: [470, 292], bendBefore: [560, 300], bendAfter: [425, 306] },
  saida: { before: [566, 352], after: [552, 352], bendBefore: [480, 366], bendAfter: [470, 356] },
};

/** Posição no trajeto. jitter desloca a curva para que os ciclos não se sobreponham. */
export function along(from: Place | "bancada", to: Place | "bancada", u: number, improved: boolean, jitter = 0): Point {
  const outbound = from === "bancada";
  const stop = STOPS[(outbound ? to : from) as Place];
  const end = improved ? stop.after : stop.before;
  const bend = improved ? stop.bendAfter : stop.bendBefore;
  const t = outbound ? u : 1 - u;
  const c: Point = [bend[0] + jitter * 0.9, bend[1] + jitter];
  const k = Math.sin(Math.PI * t) * jitter * 0.25;
  return [0, 1].map((i) => (1 - t) ** 2 * BENCH[i] + 2 * t * (1 - t) * c[i] + t * t * end[i] + k) as Point;
}

export const WALKS = CYCLE.filter((e) => e.kind === "andar") as Required<Element>[];

export function route(improved: boolean, jitter = 0): Point[] {
  return WALKS.flatMap((w, i) => Array.from({ length: 25 }, (_, k) => along(w.from, w.to, k / 24, improved, jitter * (i % 2 ? -1 : 1) + (improved ? (i % 2 ? 5 : -5) : 0))));
}
export const lengthOf = (pts: Point[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** Passo de 1,1 m/s: a escala do desenho faz o percurso atual levar os 14 s medidos. */
const SPEED = 1.1;
export const UNITS_PER_METER = lengthOf(route(false)) / (total("before", "andar") * SPEED);
export const meters = (units: number) => units / UNITS_PER_METER;

/** Ciclos acompanhados depois da mudança: aprendizado e depois estabilidade em torno da meta. */
export const OBSERVED = [44, 43, 41.5, 42, 39.5, 38, 38.5, 36.5, 36, 35, 35.5, 34.4, 34, 34.6, 33.8, 34.2, 33.7, 34.1, 34.3, 33.9];

/* ---------- Operador ao longo do ciclo ---------- */

/** Duração de cada elemento. Nas versões "walk" as paradas são encurtadas: ali interessa o deslocamento. */
export const DURATIONS = {
  walk: CYCLE.map((e) => (e.kind === "andar" ? e.before : 0.6)),
  before: CYCLE.map((e) => e.before),
  walkAfter: CYCLE.map((e) => (e.kind === "andar" ? e.after : e.kind === "montar" ? 1.8 : e.after ? 0.6 : 0)),
};
export const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Elemento em execução no instante clock e a fração já concluída dele. */
export function elementAt(clock: number, durations: number[]) {
  let start = 0;
  for (let i = 0; i < durations.length; i++) {
    if (durations[i] > 0 && clock < start + durations[i]) return { index: i, u: (clock - start) / durations[i] };
    start += durations[i];
  }
  return { index: durations.length - 1, u: 1 };
}

const ease = (u: number) => u * u * (3 - 2 * u);

export function positionAt(clock: number, durations: number[], improved: boolean, jitter = 0): Point {
  const { index, u } = elementAt(clock, durations);
  const walkNumber = CYCLE.slice(0, index + 1).filter((e) => e.kind === "andar").length;
  const shift = jitter * (walkNumber % 2 ? 1 : -1) + (improved ? (walkNumber % 2 ? -5 : 5) : 0);
  const e = CYCLE[index];
  if (e.kind === "andar") return along(e.from!, e.to!, ease(u), improved, shift);
  const last = CYCLE.slice(0, index).findLast((x) => x.kind === "andar")!;
  return along(last.from!, last.to!, 1, improved);
}

/** Direção para onde o operador olha, suavizada nas viradas por uma janela triangular. */
export function facingAt(clock: number, durations: number[], improved: boolean, jitter = 0) {
  const end = sum(durations);
  let x = 0, y = 0;
  for (let k = -10; k <= 10; k++) {
    const t = clock + k * 0.035, weight = 11 - Math.abs(k);
    if (t < 0 || clock <= 0 || t >= end - 0.02) { y -= weight; continue; }
    const { index } = elementAt(t, durations);
    if (CYCLE[index].kind === "andar") {
      const a = positionAt(t, durations, improved, jitter), b = positionAt(t + 0.02, durations, improved, jitter);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      x += ((b[0] - a[0]) / d) * weight; y += ((b[1] - a[1]) / d) * weight;
    } else if (CYCLE.slice(0, index).findLast((e) => e.kind === "andar")!.to === "saida") x += weight;
    else y -= weight;
  }
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** O que o operador leva nas mãos: peça, ferramenta ou produto pronto. */
export function carryingAt(clock: number, durations: number[]) {
  const e = CYCLE[elementAt(clock, durations).index];
  if (e.kind !== "andar") return null;
  return e.from === "pecas" ? "peca" : e.from === "ferramentas" ? "ferramenta" : e.to === "saida" ? "produto" : null;
}

export function trail(until: number, durations: number[], improved: boolean, jitter = 0) {
  const pts: string[] = [];
  for (let t = 0; t <= until; t += 0.1) pts.push(positionAt(t, durations, improved, jitter).map((n) => n.toFixed(1)).join());
  pts.push(positionAt(until, durations, improved, jitter).map((n) => n.toFixed(1)).join());
  return pts.join(" ");
}

/* ---------- Roteiro: o que cada etapa mostra no instante t ---------- */

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** Duração de cada etapa na tela, já com a pausa final para leitura. */
export const STEP_SECONDS = [12, 17, 12, 13];

/** Ciclos observados: o operador percorre o primeiro; os outros aparecem como registro no piso. */
export const LAPS = [
  { jitter: 6, start: 0.5, seconds: 7 },
  { jitter: -30, start: 7.5, seconds: 1.1 },
  { jitter: 30, start: 8.2, seconds: 1.1 },
  { jitter: -14, start: 8.9, seconds: 1.1 },
];

/** Centro de cada móvel na planta, antes e depois do redesenho. */
export const BENCH_AT: Point = [380, 221];
const PLACES: Record<Place, [Point, Point]> = {
  pecas: [[128, 118], [258, 222]],
  ferramentas: [[640, 114], [502, 222]],
  saida: [[638, 352], [624, 352]],
};
export const placeBefore = (p: Place) => PLACES[p][0];

export function frameAt(step: number, t: number) {
  const improved = step > 1;
  let durations = improved ? DURATIONS.walkAfter : DURATIONS.walk;
  let clock = 0, faded = 0, fresh = 0;
  /** Parcela já desenhada de cada ciclo antigo. */
  let laps = LAPS.map(() => 0);
  if (step === 0) {
    laps = LAPS.map((l) => clamp((t - l.start) / l.seconds));
    clock = laps[0] * sum(durations);
  } else if (step === 1) {
    durations = DURATIONS.before;
    clock = clamp((t - 0.5) / 14.5) * sum(durations);
    const { index, u } = elementAt(clock, durations);
    laps[0] = (sum(DURATIONS.walk.slice(0, index)) + u * DURATIONS.walk[index]) / sum(DURATIONS.walk);
  } else if (step === 2) {
    laps = LAPS.map(() => 1);
    faded = ease(clamp((t - 0.9) / 1.6));
    fresh = clamp((t - 3.6) / 6.4);
    clock = fresh * sum(durations);
  } else {
    fresh = 1;
    clock = t >= STEP_SECONDS[3] ? sum(durations) : (Math.max(0, t - 0.8) * 1.9) % sum(durations);
  }
  const moved = (delay: number) => (step < 2 ? 0 : step > 2 ? 1 : ease(clamp((t - 0.9 - delay) / 1.7)));
  const layout: Record<Place, number> = { pecas: moved(0), ferramentas: moved(0.25), saida: moved(0.5) };
  const place = (p: Place): Point => [0, 1].map((i) => mix(PLACES[p][0][i], PLACES[p][1][i], layout[p])) as Point;
  return {
    improved, durations, clock, laps, faded, fresh, layout,
    jitter: improved ? 0 : LAPS[0].jitter,
    places: { pecas: place("pecas"), ferramentas: place("ferramentas"), saida: place("saida") },
    tape: step === 3 ? ease(clamp((t - 0.2) / 1.6)) : 0,
    element: elementAt(clock, durations),
    working: step === 1 && t > 0.5 && t < 15,
  };
}
export type Frame = ReturnType<typeof frameAt>;
