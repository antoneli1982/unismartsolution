"use client";

import { useEffect, useRef, useState } from "react";
import type { GearScene } from "../lib/gear-scene";

const STEPS = ["Entender", "Medir", "Evoluir"];
/** Os mesmos tempos de GEAR_SECONDS, aqui para não baixar o Three.js antes da hora. */
const SECONDS = [5.5, 6, 8.5];

export default function GearShow() {
  const [{ step, t, fresh }, setNow] = useState({ step: 0, t: 0, fresh: true });
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const still = useRef(false);
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const scene = useRef<GearScene | null>(null);

  // A imagem estática já ocupa o lugar; o 3D entra depois que a página termina de carregar.
  useEffect(() => {
    let cancelled = false;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { still.current = true; setPlaying(false); }
    const start = async () => {
      try {
        const brand = new Image();
        brand.src = "./assets/uni-logo-3d.jpg";
        const [{ createGearScene }] = await Promise.all([import("../lib/gear-scene"), brand.decode()]);
        if (cancelled || !canvas.current) return;
        scene.current = createGearScene({ canvas: canvas.current, labels: labels.current.filter((l) => l !== null), brand, step: 0, t: 0 });
        setReady(true);
      } catch (error) {
        console.warn("Cena 3D da abertura indisponível, usando a imagem:", error);
      }
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    const observer = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    observer.observe(holder.current!);
    return () => { cancelled = true; window.removeEventListener("load", start); observer.disconnect(); scene.current?.dispose(); scene.current = null; };
  }, []);

  useEffect(() => { scene.current?.show(step, t, fresh); }, [step, t, fresh, ready]);
  useEffect(() => { scene.current?.setVisible(visible); }, [visible, ready]);

  useEffect(() => {
    if (!playing || !visible || !ready) return;
    let frame = 0, last = performance.now();
    const tick = (time: number) => {
      const dt = Math.min(0.1, (time - last) / 1000);
      last = time;
      setNow((s) => s.t + dt < SECONDS[s.step] ? { ...s, t: s.t + dt } : { step: (s.step + 1) % 3, t: 0, fresh: false });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible, ready]);

  /** Com movimento reduzido, cada etapa aparece pronta e parada. */
  const show = (i: number) => {
    setNow({ step: i, t: still.current ? [0, 4.4, 4][i] : 0, fresh: i === 0 });
    setPlaying(!still.current);
  };

  return (
    <div className="gear-show">
      <div className="gear-stage" ref={holder}>
        <img src="./assets/redutor-aberto.webp" width="1000" height="720" alt="Redutor planetário da UNI em vista explodida: tampa, coroa, suportes, satélites e engrenagem solar" hidden={ready}/>
        <canvas ref={canvas} hidden={!ready} role="img" aria-label="Redutor planetário em 3D: aberto peça por peça, medido e montado em funcionamento"/>
        {["Satélites: 16 dentes", "Coroa: 48 dentes", "Solar: 16 dentes"].map((text, i) => <span key={text} ref={(el) => { labels.current[i] = el; }} aria-hidden="true">{text}</span>)}
      </div>
      <div className="gear-steps" style={ready ? undefined : { visibility: "hidden" }}>
        {STEPS.map((name, i) => (
          <button key={name} type="button" aria-current={i === step ? "step" : undefined} onClick={() => show(i)}>
            {name}<i aria-hidden="true"><em style={{ transform: `scaleX(${i === step ? Math.min(1, t / SECONDS[i]) : 0})` }}/></i>
          </button>
        ))}
        <button type="button" className="gear-toggle" aria-label={playing ? "Pausar animação" : "Continuar animação"} onClick={() => setPlaying((p) => !p)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={playing ? "M9 6v12M15 6v12" : "m8 5 11 7-11 7Z"}/></svg>
        </button>
      </div>
    </div>
  );
}
