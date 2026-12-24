/**
 * Modelo da linha usado pelos indicadores e pela cena 3D.
 * Três postos em série: quem dita o ritmo é o posto mais lento (gargalo).
 * Os tempos são hipotéticos; os indicadores são calculados a partir deles.
 */
export type Mode = "atual" | "otimizado";
export type Level = 1 | 2 | 3 | 4;

export type Scenario = {
  /** Tempo de cada posto, em segundos. */
  times: [number, number, number];
  /** Máximo de caixas em cada trecho entre postos, incluindo a que está no posto seguinte. */
  wipLimit: number;
  /** Bandeja de peças do posto 2 longe do ponto de uso. */
  longReach: boolean;
};

export const STATIONS = ["Abastecimento", "Montagem", "Fechamento"] as const;
export const LEVELS: Record<Level, string> = { 1: "Essencial", 2: "Balanceado", 3: "Avançado", 4: "Máximo" };
const SHIFT_SECONDS = 7.5 * 3600;

const CURRENT: Scenario = { times: [26, 44, 32], wipLimit: 5, longReach: true };
const IMPROVED: Record<Level, Scenario> = {
  1: { times: [29, 38, 33], wipLimit: 3, longReach: false },
  2: { times: [31, 34, 33], wipLimit: 2, longReach: false },
  3: { times: [30, 31, 30], wipLimit: 2, longReach: false },
  4: { times: [27, 28, 27], wipLimit: 2, longReach: false },
};

export const getScenario = (mode: Mode, level: Level) => (mode === "atual" ? CURRENT : IMPROVED[level]);

export function getKpis({ times }: Scenario) {
  const cycle = Math.max(...times);
  return {
    cycle,
    perHour: Math.round(3600 / cycle),
    perShift: Math.floor(SHIFT_SECONDS / cycle),
    /** Balanceamento = conteúdo de trabalho ÷ (postos × ciclo do gargalo). */
    balance: Math.round((times.reduce((a, b) => a + b, 0) / (times.length * cycle)) * 100),
    bottleneck: times.indexOf(cycle),
  };
}

/* ---------- Simulação de eventos da linha ---------- */

/** Segundos de processo que passam a cada segundo de tela. */
export const TIME_SCALE = 8;
export const STATION_X = [-4, 0, 4];
export const LINE_START = -7.6;
export const LINE_END = 7.6;
const PITCH = 0.74;
const SPEED = 1.5;

export type Status = "produzindo" | "bloqueado" | "aguardando";
export type Tote = { id: number; x: number; next: number };
type Station = { tote: Tote | null; progress: number; duration: number; sinceRelease: number; status: Status };

export class LineSim {
  totes: Tote[] = [];
  stations: Station[] = STATION_X.map(() => ({ tote: null, progress: 0, duration: 1, sinceRelease: 99, status: "aguardando" }));
  finished = 0;
  seconds = 0;
  private nextId = 0;

  scenario: Scenario;

  constructor(scenario: Scenario) {
    this.scenario = scenario;
  }

  private count(next: number) {
    return this.totes.reduce((n, t) => n + (t.next === next ? 1 : 0), 0);
  }

  /** Caixas paradas ou a caminho do posto 2, sem contar a que está em trabalho. */
  get queue() {
    return Math.max(0, this.count(1) - (this.stations[1].tote ? 1 : 0));
  }

  /** dt em segundos de tela. */
  step(dt: number) {
    this.seconds += dt * TIME_SCALE;

    this.stations.forEach((s, i) => {
      s.sinceRelease += dt;
      if (!s.tote) {
        s.status = "aguardando";
        return;
      }
      s.progress = Math.min(1, s.progress + dt / s.duration);
      s.status = "produzindo";
      if (s.progress < 1) return;
      if (i < 2 && this.count(i + 1) >= this.scenario.wipLimit) {
        s.status = "bloqueado";
        return;
      }
      s.tote.next = i + 1;
      s.tote = null;
      s.sinceRelease = 0;
      if (i === 2) this.finished++;
    });

    // Da frente para trás: cada caixa respeita a distância da anterior.
    let ahead = Infinity;
    for (const t of this.totes) {
      const stop = t.next < 3 ? STATION_X[t.next] : Infinity;
      t.x = Math.max(t.x, Math.min(t.x + SPEED * dt, stop, ahead - PITCH));
      ahead = t.x;
      if (t.next < 3 && t.x >= stop - 1e-6) {
        const s = this.stations[t.next];
        if (!s.tote) {
          s.tote = t;
          s.progress = 0;
          // A troca de caixa faz parte do ciclo do posto.
          s.duration = this.scenario.times[t.next] / TIME_SCALE - Math.min(s.sinceRelease, 0.8);
        }
      }
    }
    if (this.totes[0]?.x > LINE_END) this.totes.shift();
    if (this.count(0) < 3 && ahead > LINE_START + PITCH) this.totes.push({ id: this.nextId++, x: LINE_START, next: 0 });
  }
}
