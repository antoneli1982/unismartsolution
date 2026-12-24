"use client";

import { useEffect, useRef, useState } from "react";

/** width = largura máxima de exibição: evita ampliar demais os logos de baixa resolução. */
const CLIENTS = [
  { file: "sese", name: "SESÉ", width: 380 },
  { file: "coca-cola", name: "Coca-Cola", width: 360 },
  { file: "volkswagen", name: "Volkswagen", width: 210 },
  { file: "lacoste", name: "Lacoste", width: 300 },
  { file: "privalia", name: "Privalia", width: 280 },
  { file: "oborrachao", name: "Oborrachão", width: 350 },
  { file: "vma", name: "VMA Engenharia", width: 360 },
  { file: "empilhadeiras", name: "5B Empilhadeiras", width: 190 },
  { file: "ds-solutions", name: "DS Solutions", width: 145 },
  { file: "lion-fitness", name: "Lion Fitness", width: 320, dark: true },
  { file: "taec", name: "TAEC Módulos", width: 360, dark: true },
  { file: "control-v", name: "Control V Indústria de Móveis", width: 360, dark: true },
  { file: "bluelight", name: "Bluelight", width: 380, dark: true },
];
const INTERVAL = 2300;

export default function ClientCarousel() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [held, setHeld] = useState(false);
  const dragStart = useRef<number | null>(null);
  const total = CLIENTS.length;
  const go = (step: number) => setIndex((i) => (i + step + total) % total);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
  }, []);

  useEffect(() => {
    if (!playing || held) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % total), INTERVAL);
    return () => clearTimeout(id);
  }, [playing, held, index, total]);

  return (
    <div
      className="client-carousel"
      role="group"
      aria-roledescription="carrossel"
      aria-label="Clientes da UNI"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={(e) => { if (e.target.matches(":focus-visible")) setHeld(true); }}
      onBlur={() => setHeld(false)}
    >
      <ul
        className={`client-stage${CLIENTS[index].dark ? " is-dark" : ""}`}
        aria-live={playing && !held ? "off" : "polite"}
        onPointerDown={(e) => { dragStart.current = e.clientX; }}
        onPointerCancel={() => { dragStart.current = null; }}
        onPointerUp={(e) => {
          if (dragStart.current === null) return;
          const moved = e.clientX - dragStart.current;
          dragStart.current = null;
          if (Math.abs(moved) > 40) go(moved < 0 ? 1 : -1);
        }}
      >
        {CLIENTS.map((c, i) => (
          <li key={c.file} className={i === index ? "active" : ""} aria-hidden={i !== index}>
            <img src={`./assets/clientes/${c.file}.webp`} alt={c.name} style={{ width: c.width }} draggable={false} decoding="async" />
          </li>
        ))}
      </ul>
      <div className="client-controls">
        <button type="button" onClick={() => go(-1)} aria-label="Cliente anterior"><Icon d="m15 5-7 7 7 7" /></button>
        <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pausar carrossel" : "Reproduzir carrossel"}>
          <Icon d={playing ? "M9 6v12M15 6v12" : "m8 5 11 7-11 7Z"} />
        </button>
        <button type="button" onClick={() => go(1)} aria-label="Próximo cliente"><Icon d="m9 5 7 7-7 7" /></button>
        <span className="client-progress" aria-hidden="true"><i style={{ transform: `scaleX(${(index + 1) / total})` }} /></span>
        <span className="client-count">{index + 1} de {total}</span>
      </div>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
