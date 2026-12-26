"use client";

import { useEffect, useRef, useState } from "react";

/** Início de cada etapa no vídeo, em segundos. */
const STEPS = [
  { at: 0, name: "Chegada", text: "O caminhão encosta na doca e o material entra na operação." },
  { at: 8.4, name: "Estoque", text: "Uma empilhadeira guarda o pallet. Outra reabastece o picking." },
  { at: 21.6, name: "Picking", text: "Os separadores retiram só o que a linha pediu." },
  { at: 28.4, name: "Linha", text: "O rebocador leva as caixas até o posto de montagem." },
  { at: 35.4, name: "Montagem", text: "O montador apanha o farol na caixa e encaixa no carro." },
  { at: 42.4, name: "Carregamento", text: "Os carros prontos sobem na cegonha e seguem para a entrega." },
];
const DURATION = 55.2;

export default function OperationShow() {
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
    const observer = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    observer.observe(video.current!);
    return () => observer.disconnect();
  }, []);

  // O vídeo só baixa e toca quando está na tela.
  useEffect(() => {
    const v = video.current!;
    if (!playing || !visible) { v.pause(); return; }
    v.play().catch((error: DOMException) => { if (error.name === "NotAllowedError") setPlaying(false); });
    let frame = 0;
    const tick = () => { setTime(v.currentTime); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible]);

  const show = (i: number) => {
    const v = video.current!, go = () => { v.currentTime = STEPS[i].at + 0.05; setTime(STEPS[i].at + 0.05); };
    if (v.readyState) go();
    else { v.addEventListener("loadedmetadata", go, { once: true }); v.preload = "auto"; v.load(); }
    setPlaying(true);
  };

  const step = STEPS.findLastIndex((s) => time >= s.at);

  return (
    <div className="gear-show operation-show">
      <div className="gear-stage">
        <video ref={video} src="./assets/operacao-uni.mp4" poster="./assets/operacao-uni.jpg" width="800" height="716" muted loop playsInline preload="none" aria-label="Animação da operação: o caminhão chega à doca, o material é estocado, separado e entregue na linha, e os carros prontos partem na cegonha"/>
      </div>
      <div className="gear-steps">
        {STEPS.map(({ at, name }, i) => (
          <button key={name} type="button" aria-label={`Ver etapa: ${name}`} aria-current={i === step ? "step" : undefined} onClick={() => show(i)}>
            <i aria-hidden="true"><em style={{ transform: `scaleX(${Math.min(1, Math.max(0, (time - at) / ((STEPS[i + 1]?.at ?? DURATION) - at)))})` }}/></i>
          </button>
        ))}
        <button type="button" className="gear-toggle" aria-label={playing ? "Pausar animação" : "Continuar animação"} onClick={() => setPlaying((p) => !p)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={playing ? "M9 6v12M15 6v12" : "m8 5 11 7-11 7Z"}/></svg>
        </button>
      </div>
      <p className="operation-step"><b>{STEPS[step].name}</b>{STEPS[step].text}</p>
    </div>
  );
}
