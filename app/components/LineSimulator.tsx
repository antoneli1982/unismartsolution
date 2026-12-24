"use client";

import { useEffect, useRef, useState } from "react";
import { getKpis, getScenario, LEVELS, STATIONS, TIME_SCALE, type Level, type Mode, type Status } from "../lib/line-model";
import type { LineScene, Snapshot, View } from "../lib/line-scene";

const STATUS_TEXT: Record<Status, string> = { produzindo: "Produzindo", bloqueado: "Bloqueado", aguardando: "Aguardando" };
const clock = (s: number) => [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, "0")).join(":");

export default function LineSimulator() {
  const [mode, setMode] = useState<Mode>("atual");
  const [level, setLevel] = useState<Level>(2);
  const [view, setView] = useState<View>("geral");
  const [paused, setPaused] = useState(false);
  const [state, setState] = useState<"carregando" | "pronto" | "erro">("carregando");
  const [live, setLive] = useState<Snapshot | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const scene = useRef<LineScene | null>(null);

  const scenario = getScenario(mode, level);
  const latest = useRef({ scenario, paused, view });
  latest.current = { scenario, paused, view };
  const kpi = getKpis(scenario);
  const base = getKpis(getScenario("atual", level));
  const best = getKpis(getScenario("otimizado", level));
  const improved = mode === "otimizado";

  // O Three.js só é baixado quando a seção se aproxima da tela e para quando ela sai.
  useEffect(() => {
    let cancelled = false, started = false;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) setPaused(true);
    const start = async () => {
      try {
        const { createLineScene } = await import("../lib/line-scene");
        if (cancelled || !canvas.current) return;
        scene.current = createLineScene({
          canvas: canvas.current,
          labels: labels.current.filter((l): l is HTMLDivElement => l !== null),
          scenario: latest.current.scenario,
          reducedMotion,
          onUpdate: setLive,
        });
        scene.current.setPaused(latest.current.paused);
        scene.current.setView(latest.current.view);
        setState("pronto");
      } catch (error) {
        console.error("Simulador 3D indisponível:", error);
        if (!cancelled) setState("erro");
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !started) { started = true; void start(); }
      scene.current?.setVisible(entry.isIntersecting);
    }, { rootMargin: "300px" });
    observer.observe(stage.current!);
    return () => {
      cancelled = true;
      observer.disconnect();
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => { scene.current?.setScenario(scenario); }, [scenario]);
  useEffect(() => { scene.current?.setPaused(paused); }, [paused]);
  useEffect(() => { scene.current?.setView(view); }, [view]);

  return (
    <div className="line-sim">
      <div className="line-stage" ref={stage}>
        <canvas ref={canvas} role="img" aria-label={`Linha 3D com três robôs em série. ${improved ? "Cenário otimizado: fluxo contínuo e pouca fila." : "Cenário atual: caixas se acumulam antes do posto 2, o gargalo."}`} />
        <div className="line-labels" hidden={state !== "pronto"}>
          {STATIONS.map((name, i) => {
            const status = live?.statuses[i] ?? "produzindo";
            const neck = !improved && kpi.bottleneck === i;
            return (
              <div key={name} ref={(el) => { labels.current[i] = el; }} className={`line-label${neck ? " is-neck" : ""}`}>
                <b>{i + 1}. {name}</b>
                <strong>{scenario.times[i]} s{neck ? " · gargalo" : ""}</strong>
                <span className={`is-${status}`}>{improved && status === "bloqueado" ? "Espera programada" : STATUS_TEXT[status]}</span>
              </div>
            );
          })}
        </div>
        {state === "carregando" && <p className="line-message">Carregando a linha em 3D…</p>}
        {state === "erro" && <p className="line-message">Seu navegador não abriu a cena 3D. Os indicadores abaixo continuam funcionando.</p>}
        {state === "pronto" && live && (
          <dl className="line-live">
            <div><dt>Tempo simulado</dt><dd>{clock(live.seconds)}</dd></div>
            <div><dt>Prontas</dt><dd>{live.finished}</dd></div>
            <div><dt>Fila no posto 2</dt><dd>{live.queue}</dd></div>
          </dl>
        )}
        {state === "pronto" && (
          <div className="line-tools">
            <button type="button" onClick={() => setView(view === "geral" ? "gargalo" : "geral")}>{view === "geral" ? "Ver posto 2" : "Ver linha toda"}</button>
            <button type="button" onClick={() => setPaused(!paused)}>{paused ? "Continuar" : "Pausar"}</button>
          </div>
        )}
      </div>

      <div className="line-controls">
        <div className="scenario-toggle">
          <button type="button" onClick={() => setMode("atual")} className={improved ? "" : "selected"} aria-pressed={!improved}>Cenário atual</button>
          <button type="button" onClick={() => setMode("otimizado")} className={improved ? "selected" : ""} aria-pressed={improved}>Cenário otimizado</button>
        </div>
        <label>Nível de intervenção <b>{LEVELS[level]}</b>
          <input type="range" min="1" max="4" value={level} aria-valuetext={LEVELS[level]} onChange={(e) => { setLevel(Number(e.target.value) as Level); setMode("otimizado"); }} />
        </label>
      </div>

      <div className="kpi-grid">
        <article><small>Capacidade</small><strong>{kpi.perHour}</strong><span>caixas por hora</span><i>{improved ? `+${Math.round((best.perHour / base.perHour - 1) * 100)}% sobre o atual` : "Linha de base"}</i></article>
        <article><small>Balanceamento</small><strong>{kpi.balance}%</strong><span>uso dos três postos</span><i>{improved ? `+${best.balance - base.balance} p.p.` : "Linha de base"}</i></article>
        <article><small>Tempo de ciclo</small><strong>{kpi.cycle} s</strong><span>definido pelo posto {kpi.bottleneck + 1}</span><i>{improved ? `${base.cycle - best.cycle} s a menos` : "Ritmo do gargalo"}</i></article>
        <article><small>Capacidade por turno</small><strong>{kpi.perShift}</strong><span>em 7h30 sem paradas</span><i>{improved ? `+${best.perShift - base.perShift} caixas` : "Linha de base"}</i></article>
      </div>
      <p className="line-note">
        {improved
          ? "O trabalho foi redistribuído entre os postos, as peças do posto 2 ficaram ao alcance e o posto 1 só libera caixa quando há espaço à frente."
          : "O posto 2 leva 44 s e busca peças longe do ponto de uso. O posto 1 é mais rápido, então a fila cresce até bloqueá-lo, e o posto 3 fica esperando."}
        {" "}<span>Exemplo didático com tempos hipotéticos, acelerado {TIME_SCALE} vezes. Não representa resultado de cliente.</span>
      </p>
    </div>
  );
}
