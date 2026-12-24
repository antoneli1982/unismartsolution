"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  carryingAt, CYCLE, DURATIONS, elementAt, facingAt, KINDS, lengthOf, meters, OBSERVED, positionAt, route, sum, total, trail, UNITS_PER_METER,
  type Kind, type Point,
} from "../lib/method-model";

/** seconds = duração da etapa na tela, já com a pausa final para leitura. */
const STEPS = [
  { name: "Diagnosticar", text: "Mapeamos o cenário atual com BPMN, VSM e observação direta.", seconds: 11 },
  { name: "Medir", text: "Analisamos tempos, micromovimentos e indicadores com precisão.", seconds: 12 },
  { name: "Redesenhar", text: "Construímos o cenário futuro, eliminando gargalos e desperdícios.", seconds: 10 },
  { name: "Implementar", text: "Padronizamos, capacitamos a equipe e acompanhamos os ganhos.", seconds: 11 },
];

/** Ciclos observados no diagnóstico: o primeiro devagar, os outros acelerados. */
const LAPS = [
  { jitter: 0, start: 0.4, seconds: 4.4 },
  { jitter: -30, start: 4.8, seconds: 2.4 },
  { jitter: 27, start: 7.2, seconds: 1.4 },
  { jitter: -15, start: 8.6, seconds: 1.2 },
];
const LAP_LENGTH = sum(DURATIONS.walk);
const BEFORE = total("before"), AFTER = total("after");
const METERS_BEFORE = meters(lengthOf(route(false))), METERS_AFTER = meters(lengthOf(route(true)));
const COLORS: Record<Kind, string> = { andar: "#ba1023", procurar: "#e08a94", pegar: "#6d7079", posicionar: "#a9acb4", montar: "#24252b" };

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => { const u = clamp(n); return u * u * (3 - 2 * u); };
const mix = (a: number, b: number, u: number) => a + (b - a) * u;
const num = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default function MethodAnimation() {
  const [{ step, t }, setNow] = useState({ step: 0, t: 0 });
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const still = useRef(false);
  const single = useRef(false);
  const stage = useRef<HTMLElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      still.current = true;
      setPlaying(false);
      setNow({ step: 0, t: STEPS[0].seconds });
    }
    const observer = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setNow((s) => {
        const next = s.t + dt;
        if (next < STEPS[s.step].seconds) return { ...s, t: next };
        if (single.current || s.step === STEPS.length - 1) return { ...s, t: STEPS[s.step].seconds };
        return { step: s.step + 1, t: 0 };
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible]);

  const ended = t >= STEPS[step].seconds;
  useEffect(() => { if (ended) setPlaying(false); }, [ended]);

  /** Quem escolhe uma etapa vê só ela, sem ser levado para a próxima. */
  const show = (i: number) => {
    single.current = true;
    setNow({ step: i, t: still.current ? STEPS[i].seconds : 0 });
    setPlaying(!still.current);
  };
  const toggle = () => {
    if (!ended) return setPlaying((p) => !p);
    single.current = false;
    setNow({ step: 0, t: 0 });
    setPlaying(true);
  };

  return (
    <div className="method-show">
      <ol className="method-steps">
        {STEPS.map((s, i) => (
          <li key={s.name}>
            <button type="button" aria-current={i === step ? "step" : undefined} onClick={() => show(i)}>
              <b>{s.name}</b>
              <span>{s.text}</span>
              <i aria-hidden="true"><em style={{ transform: `scale(${i === step ? clamp(t / s.seconds) : 0})` }} /></i>
            </button>
          </li>
        ))}
      </ol>
      <figure className="method-stage" ref={stage}>
        <Plan step={step} t={t} />
        <div className="method-readout"><Readout step={step} t={t} /></div>
        <figcaption>
          <span>Exemplo ilustrativo, com tempos hipotéticos: os do posto 2 na simulação a seguir.</span>
          <button type="button" onClick={toggle}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={ended ? "M4 12a8 8 0 1 0 2.6-5.9M4 4v4h4" : playing ? "M9 6v12M15 6v12" : "m8 5 11 7-11 7Z"} />
            </svg>
            {ended ? "Ver de novo" : playing ? "Pausar" : "Continuar"}
          </button>
        </figcaption>
      </figure>
      <p className="method-now">{STEPS[step].text}</p>
    </div>
  );
}

/* ---------- Planta do posto ---------- */

const lapAt = (t: number) => LAPS.findLastIndex((l) => t >= l.start);
const measureClock = (t: number) => clamp((t - 0.5) / 9) * BEFORE;
const layoutAt = (step: number, t: number, delay: number) => (step < 2 ? 0 : step > 2 ? 1 : smooth((t - 0.9 - delay) / 1.5));

function Plan({ step, t }: { step: number; t: number }) {
  const spaghetti = useMemo(() => LAPS.map((l) => trail(LAP_LENGTH, DURATIONS.walk, false, l.jitter)), []);

  let durations = DURATIONS.walk, clock = 0, jitter = 0, improved = false, path = "";
  let old: { points: string; opacity: number }[] = [];
  if (step === 0) {
    const lap = lapAt(t);
    if (lap >= 0) {
      jitter = LAPS[lap].jitter;
      clock = clamp((t - LAPS[lap].start) / LAPS[lap].seconds) * LAP_LENGTH;
      old = spaghetti.slice(0, lap).map((points) => ({ points, opacity: 0.55 }));
      path = trail(clock, durations, false, jitter);
    }
  } else if (step === 1) {
    durations = DURATIONS.before;
    clock = measureClock(t);
    path = trail(clock, durations, false);
  } else {
    improved = true;
    durations = DURATIONS.after;
    if (step === 2) {
      old = spaghetti.map((points) => ({ points, opacity: mix(0.55, 0.13, smooth((t - 0.9) / 1.5)) }));
      clock = clamp((t - 3.2) / 5) * AFTER;
    } else clock = t >= STEPS[3].seconds ? AFTER : (Math.max(0, t - 0.6) * 11) % AFTER;
    path = step === 2 ? trail(clock, durations, true) : trail(AFTER, durations, true);
  }

  const at = positionAt(clock, durations, improved, jitter);
  const facing = facingAt(clock, durations, improved, jitter);
  const carrying = carryingAt(clock, durations);
  const element = CYCLE[elementAt(clock, durations).index];
  const pieces = layoutAt(step, t, 0), tools = layoutAt(step, t, 0.25), exit = layoutAt(step, t, 0.5);
  const piecesAt: Point = [mix(128, 258, pieces), mix(118, 222, pieces)];
  const toolsAt: Point = [mix(640, 502, tools), mix(114, 222, tools)];
  const exitAt: Point = [mix(638, 624, exit), 352];
  const tape = step === 3 ? smooth((t - 0.2) / 1.2) : 0;

  return (
    <svg className="method-plan" viewBox="40 40 690 370" role="img" aria-label={PLAN_LABELS[step]}>
      <g className="plan-floor">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <path key={`v${i}`} d={`M${64 + i * UNITS_PER_METER} 40V410`} />)}
        {[0, 1, 2, 3].map((i) => <path key={`h${i}`} d={`M40 ${74 + i * UNITS_PER_METER}H730`} />)}
      </g>

      {tape > 0 && (
        <g className="plan-tape" style={{ strokeDashoffset: 1 - tape }}>
          <rect pathLength={1} x={piecesAt[0] - 52} y={piecesAt[1] - 38} width="104" height="76" />
          <rect pathLength={1} x={toolsAt[0] - 52} y={toolsAt[1] - 38} width="104" height="76" />
          <rect pathLength={1} x={exitAt[0] - 48} y={exitAt[1] - 40} width="96" height="80" />
        </g>
      )}

      {step === 2 && (
        <g className="plan-moved" style={{ opacity: pieces }}>
          <rect x="84" y="90" width="88" height="56" /><rect x="596" y="86" width="88" height="56" />
        </g>
      )}

      {old.map((o, i) => <polyline key={i} className="plan-path is-old" points={o.points} style={{ opacity: o.opacity }} />)}
      {path && <polyline className="plan-path" points={path} />}

      <g className="plan-item">
        <rect x="310" y="186" width="140" height="70" rx="3" />
        <rect className="is-inner" x="352" y="204" width="56" height="36" rx="2" />
        <path d="M362 222h36M380 212v20" />
        <circle cx="330" cy="222" r="5" /><circle cx="430" cy="222" r="5" />
      </g>
      <g className="plan-item" transform={`translate(${piecesAt.join()})`}>
        <rect x="-44" y="-28" width="88" height="56" rx="3" />
        {[-29, 0, 29].map((x) => [-13, 13].map((y) => <rect key={`${x}${y}`} className="is-inner" x={x - 11} y={y - 9} width="22" height="18" rx="2" />))}
        {[[-32, -13], [-25, -11], [0, -13], [27, -14], [32, -10], [-29, 13], [-3, 14], [4, 11], [29, 13]].map(([x, y]) => <circle key={`${x},${y}`} className="is-solid" cx={x} cy={y} r="2.6" />)}
      </g>
      <g className="plan-item" transform={`translate(${toolsAt.join()})`}>
        <rect x="-44" y="-28" width="88" height="56" rx="3" />
        <path className="is-tool" d="M-28-14v28M-10-14v28M8-14v28M27-14v28" />
        <path d="M-33-14h10M-14 14h8M3-14h10M22 14h10" />
      </g>
      <g className="plan-item" transform={`translate(${exitAt.join()})`}>
        <rect x="-38" y="-30" width="76" height="60" rx="2" />
        <path d="M-38-15h76M-38 0h76M-38 15h76" />
        <rect className="is-box" x="-26" y="-22" width="25" height="20" rx="1.5" /><rect className="is-box" x="3" y="-22" width="25" height="20" rx="1.5" /><rect className="is-box" x="-26" y="3" width="25" height="20" rx="1.5" />
      </g>

      <g className="plan-text">
        <text x={piecesAt[0] - 10 * pieces} y={piecesAt[1] - 46}>Peças</text>
        <text x="380" y="176">Bancada</text>
        <text x={toolsAt[0] + 16 * tools} y={toolsAt[1] - 46}>Ferramentas</text>
        <text x={exitAt[0]} y={exitAt[1] - 48}>Saída</text>
      </g>

      <g transform={`translate(${at.map((n) => n.toFixed(1)).join()}) rotate(${facing.toFixed(1)})`} className="plan-person">
        {carrying && <rect className={`carry is-${carrying}`} x="15" y={carrying === "produto" ? -10 : -6} width={carrying === "produto" ? 17 : carrying === "peca" ? 9 : 5} height={carrying === "produto" ? 20 : 12} rx="1.5" />}
        <path className="arms" d={carrying || element.kind !== "andar" ? "M2-15 17-9M2 15 17 9" : "M0-15 7-16M0 15-7 16"} />
        <ellipse rx="9" ry="17" />
        <circle r="8" cx="1.5" />
      </g>
      {step === 1 && t > 0.5 && t < 9.5 && (
        <text className="plan-tag" x={at[0]} y={at[1] + 44} style={{ fill: element.kind === "andar" || element.kind === "procurar" ? COLORS.andar : COLORS.montar }}>{KINDS[element.kind]}</text>
      )}

      <g className="plan-scale"><path d={`M64 384v8h${UNITS_PER_METER}v-8`} /><text x={64 + UNITS_PER_METER + 10} y="393">1 m</text></g>
    </svg>
  );
}

const PLAN_LABELS = [
  `Planta do posto vista de cima. O operador vai e volta entre bancada, peças, ferramentas e saída, e o traçado mostra ${num(METERS_BEFORE)} metros por ciclo.`,
  `O mesmo posto durante a cronometragem de um ciclo de ${BEFORE} segundos.`,
  "Peças e ferramentas passam para o lado da bancada, e o novo percurso fica mais curto.",
  "Posições demarcadas no piso e o operador repetindo o novo percurso.",
];

/* ---------- Leitura de cada etapa ---------- */

function Bar({ progress = 1, layout = 0 }: { progress?: number; layout?: number }) {
  let x = 0;
  return (
    <svg className="method-bar" viewBox={`0 0 ${BEFORE} 1`} preserveAspectRatio="none" aria-hidden="true">
      <rect width={BEFORE} height="1" fill="#e9ebee" />
      {CYCLE.map((e, i) => {
        const width = mix(e.before, e.after, layout), from = x;
        x += width;
        return <rect key={i} x={from} width={Math.max(0, Math.min(width, progress * BEFORE - from) - 0.12)} height="1" fill={COLORS[e.kind]} />;
      })}
    </svg>
  );
}

function Readout({ step, t }: { step: number; t: number }) {
  if (step === 0) {
    const lap = Math.max(0, lapAt(t));
    const walked = lap + clamp((t - LAPS[lap].start) / LAPS[lap].seconds);
    return (
      <div className="readout-figure">
        <p><span>Percurso do operador</span><strong>{num(walked * METERS_BEFORE)} m</strong></p>
        <p className="readout-note">{t < LAPS[1].start ? "Primeiro ciclo observado" : `${lap + 1} ciclos observados, ${num(METERS_BEFORE)} m em cada um`}. Peças e ferramentas ficam longe da bancada.</p>
      </div>
    );
  }
  if (step === 1) {
    const clock = measureClock(t);
    let start = 0;
    const spent: Partial<Record<Kind, number>> = {};
    for (const e of CYCLE) { spent[e.kind] = (spent[e.kind] ?? 0) + Math.min(e.before, Math.max(0, clock - start)); start += e.before; }
    return (
      <>
        <div className="readout-row"><span>Tempo do ciclo</span><strong>{num(clock)} s</strong></div>
        <Bar progress={clock / BEFORE} />
        <dl className="readout-kinds">
          {(Object.keys(KINDS) as Kind[]).map((k) => <div key={k}><dt><i style={{ background: COLORS[k] }} />{KINDS[k]}</dt><dd>{num(spent[k] ?? 0)} s</dd></div>)}
        </dl>
      </>
    );
  }
  if (step === 2) {
    const u = smooth((t - 0.9) / 2);
    return (
      <div className="readout-compare">
        <span>Atual</span><Bar /><b>{BEFORE} s</b>
        <span>Proposto</span><Bar layout={u} /><b className="is-new">{Math.round(mix(BEFORE, AFTER, u))} s</b>
        <p className="readout-note">Percurso de {num(METERS_BEFORE)} m para {num(mix(METERS_BEFORE, METERS_AFTER, u))} m por ciclo. O tempo de montagem não muda: caem a caminhada e a procura.</p>
      </div>
    );
  }
  const shown = Math.min(OBSERVED.length, Math.max(1, Math.floor((t - 0.6) / 0.42) + 1));
  const px = (i: number) => (1 + (i * 98) / (OBSERVED.length - 1)).toFixed(2), py = (s: number) => (6 + ((45 - s) / 12) * 88).toFixed(2);
  return (
    <>
      <div className="readout-row"><span>Tempo no ciclo {shown}</span><strong>{num(OBSERVED[shown - 1])} s</strong></div>
      <div className="method-run">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Vinte ciclos medidos após a mudança: de ${OBSERVED[0]} segundos até estabilizar perto da meta de ${AFTER} segundos.`}>
          <path className="run-target" d={`M0 ${py(AFTER)}H100`} />
          <polyline points={OBSERVED.slice(0, shown).map((s, i) => `${px(i)},${py(s)}`).join(" ")} />
          {OBSERVED.slice(0, shown).map((s, i) => <path key={i} className={i === shown - 1 ? "run-dot is-last" : "run-dot"} d={`M${px(i)} ${py(s)}h0`} />)}
        </svg>
        <span style={{ top: `${py(AFTER)}%` }}>Meta {AFTER} s</span>
      </div>
    </>
  );
}
