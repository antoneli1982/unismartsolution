"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  carryingAt, CYCLE, DURATIONS, facingAt, frameAt, KINDS, LAPS, lengthOf, meters, OBSERVED, positionAt, route, STEP_SECONDS, sum, total, trail, UNITS_PER_METER,
  type Kind,
} from "../lib/method-model";
import type { MethodScene } from "../lib/method-scene";

const STEPS = [
  { name: "Diagnosticar", text: "Mapeamos o cenário atual com BPMN, VSM e observação direta." },
  { name: "Medir", text: "Analisamos tempos, micromovimentos e indicadores com precisão." },
  { name: "Redesenhar", text: "Construímos o cenário futuro, eliminando gargalos e desperdícios." },
  { name: "Implementar", text: "Padronizamos, capacitamos a equipe e acompanhamos os ganhos." },
];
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
      setNow({ step: 0, t: STEP_SECONDS[0] });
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
        if (next < STEP_SECONDS[s.step]) return { ...s, t: next };
        if (single.current || s.step === STEPS.length - 1) return { ...s, t: STEP_SECONDS[s.step] };
        return { step: s.step + 1, t: 0 };
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible]);

  const ended = t >= STEP_SECONDS[step];
  useEffect(() => { if (ended) setPlaying(false); }, [ended]);

  /** Quem escolhe uma etapa vê só ela, sem ser levado para a próxima. */
  const show = (i: number) => {
    single.current = true;
    setNow({ step: i, t: still.current ? STEP_SECONDS[i] : 0 });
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
              <i aria-hidden="true"><em style={{ transform: `scale(${i === step ? clamp(t / STEP_SECONDS[i]) : 0})` }} /></i>
            </button>
          </li>
        ))}
      </ol>
      <figure className="method-stage" ref={stage}>
        <Stage step={step} t={t} visible={visible} />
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

/* ---------- Posto em 3D ---------- */

const PLACE_NAMES = ["Peças", "Bancada", "Ferramentas", "Saída", "1 m"];

function Stage({ step, t, visible }: { step: number; t: number; visible: boolean }) {
  const [state, setState] = useState<"carregando" | "pronto" | "erro">("carregando");
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const scene = useRef<MethodScene | null>(null);
  const latest = useRef({ step, t });
  latest.current = { step, t };

  // O Three.js só é baixado quando a seção se aproxima da tela.
  useEffect(() => {
    let cancelled = false;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      try {
        const { createMethodScene } = await import("../lib/method-scene");
        if (cancelled || !canvas.current) return;
        scene.current = createMethodScene({ canvas: canvas.current, labels: labels.current.filter((l) => l !== null), ...latest.current });
        setState("pronto");
      } catch (error) {
        console.warn("Cena 3D do método indisponível, usando a planta:", error);
        if (!cancelled) setState("erro");
      }
    }, { rootMargin: "600px" });
    observer.observe(holder.current!);
    return () => { cancelled = true; observer.disconnect(); scene.current?.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { scene.current?.show(step, t); }, [step, t, state]);
  useEffect(() => { scene.current?.setVisible(visible); }, [visible, state]);

  if (state === "erro") return <Plan step={step} t={t} />;
  const { element } = frameAt(step, t), kind = CYCLE[element.index].kind;
  return (
    <div className={`method-3d is-${state}`} ref={holder}>
      <canvas ref={canvas} role="img" aria-label={PLAN_LABELS[step]} />
      <div aria-hidden="true">
        {PLACE_NAMES.map((name, i) => <span key={name} ref={(el) => { labels.current[i] = el; }}>{name}</span>)}
        <span className={`is-kind${kind === "andar" || kind === "procurar" ? " is-waste" : ""}`} ref={(el) => { labels.current[5] = el; }}>{KINDS[kind]}</span>
      </div>
    </div>
  );
}

/* ---------- Planta do posto: usada quando o navegador não abre o 3D ---------- */

function Plan({ step, t }: { step: number; t: number }) {
  const spaghetti = useMemo(() => LAPS.map((l) => trail(sum(DURATIONS.walk), DURATIONS.walk, false, l.jitter)), []);
  const f = frameAt(step, t);
  const old = f.laps.flatMap((u, i) => (u > 0 ? [{ points: u < 1 ? trail(u * sum(DURATIONS.walk), DURATIONS.walk, false, LAPS[i].jitter) : spaghetti[i], opacity: mix(i ? 0.55 : 1, 0.13, f.faded) }] : []));
  const path = f.fresh > 0 ? trail(f.fresh * sum(DURATIONS.walkAfter), DURATIONS.walkAfter, true) : "";
  const at = positionAt(f.clock, f.durations, f.improved, f.jitter);
  const facing = facingAt(f.clock, f.durations, f.improved, f.jitter);
  const carrying = carryingAt(f.clock, f.durations);
  const element = CYCLE[f.element.index];
  const { pecas: pieces, ferramentas: tools } = f.layout;
  const { pecas: piecesAt, ferramentas: toolsAt, saida: exitAt } = f.places;
  const tape = f.tape;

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
      {f.working && (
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
    const { laps } = frameAt(0, t), seen = laps.filter((u) => u > 0).length;
    return (
      <div className="readout-figure">
        <p><span>Percurso do operador</span><strong>{num(sum(laps) * METERS_BEFORE)} m</strong></p>
        <p className="readout-note">{seen < 2 ? "Primeiro ciclo observado" : `${seen} ciclos observados, ${num(METERS_BEFORE)} m em cada um`}. Peças e ferramentas ficam longe da bancada.</p>
      </div>
    );
  }
  if (step === 1) {
    const { clock } = frameAt(1, t);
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
    const u = smooth((t - 0.9) / 2.2);
    return (
      <div className="readout-compare">
        <span>Atual</span><Bar /><b>{BEFORE} s</b>
        <span>Proposto</span><Bar layout={u} /><b className="is-new">{Math.round(mix(BEFORE, AFTER, u))} s</b>
        <p className="readout-note">Percurso de {num(METERS_BEFORE)} m para {num(mix(METERS_BEFORE, METERS_AFTER, u))} m por ciclo. O tempo de montagem não muda: caem a caminhada e a procura.</p>
      </div>
    );
  }
  const shown = Math.min(OBSERVED.length, Math.max(1, Math.floor((t - 0.8) / 0.5) + 1));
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
