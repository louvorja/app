<template>
  <!-- Mostrador circular com efeitos (Neon, Radar, Líquido, Faíscas, Sonar,
       Arco-íris, Analógico, LED, Aurora, Esportivo, Minimal) para o
       Cronômetro avulso — escolhido em "Visual" na aba Avulso. O tempo em si
       (texto) vem pronto do StopwatchScreen (mesmo formato configurado); as
       partes animadas (arco, ponteiros, radar, água...) leem o tempo a cada
       quadro via getMs(), para ficarem lisas mesmo com o texto atualizando
       em intervalos maiores. -->
  <div
    class="nd"
    :data-fx="fx"
    :class="{ 'nd--running': running, 'nd--redline': redline, 'nd--alert': alert }"
    :style="rootStyle"
  >
    <div ref="dial" class="nd-dial">
      <div class="nd-halo"></div>
      <div class="nd-face"></div>
      <div class="nd-aurora"><div class="b b1"></div><div class="b b2"></div><div class="b b3"></div></div>
      <div class="nd-radar"><div ref="sweep" class="nd-sweep"></div></div>
      <div class="nd-liquid">
        <div ref="water" class="nd-water">
          <svg class="nd-wave w1" viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10 Q12.5 0 25 10 T50 10 T75 10 T100 10 T125 10 T150 10 T175 10 T200 10 V20 H0 Z" /></svg>
          <svg class="nd-wave w2" viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10 Q12.5 0 25 10 T50 10 T75 10 T100 10 T125 10 T150 10 T175 10 T200 10 V20 H0 Z" /></svg>
        </div>
      </div>
      <svg class="nd-svg" viewBox="0 0 320 320" aria-hidden="true">
        <defs>
          <linearGradient :id="gradId" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style="stop-color: var(--nd-accent)" />
            <stop offset="1" style="stop-color: var(--nd-accent-2)" />
          </linearGradient>
        </defs>
        <g>
          <line
            v-for="(tk, i) in tickList"
            :key="i"
            ref="ticks"
            :x1="tk.x1" :y1="tk.y1" :x2="tk.x2" :y2="tk.y2"
            class="nd-tick"
            :class="{ big: tk.big }"
            :style="{ '--tc': tk.color }"
          />
        </g>
        <g class="nd-only-analog">
          <text v-for="n in numList" :key="n.label" class="nd-num" :x="n.x" :y="n.y">{{ n.label }}</text>
        </g>
        <g class="nd-only-analog">
          <circle class="nd-sub-ring" cx="160" cy="108" r="28" />
          <line v-for="(st, i) in subTickList" :key="i" class="nd-sub-tick" :x1="st.x1" :y1="st.y1" :x2="st.x2" :y2="st.y2" />
          <text class="nd-sub-label" x="160" y="126">MIN</text>
        </g>
        <circle class="nd-track" cx="160" cy="160" r="122" />
        <circle
          ref="arc"
          class="nd-arc"
          cx="160" cy="160" r="122"
          transform="rotate(-90 160 160)"
          :stroke="`url(#${gradId})`"
          :stroke-dasharray="CIRC"
          :stroke-dashoffset="CIRC"
        />
        <circle ref="comet" class="nd-comet" cx="160" cy="38" r="5" />
        <g ref="subhand" class="nd-only-analog">
          <line class="nd-hand" style="stroke-width: 1.8" x1="160" y1="112" x2="160" y2="88" />
          <circle class="nd-hand-cap" cx="160" cy="108" r="3" />
        </g>
        <g ref="hand" class="nd-only-analog">
          <line class="nd-hand" x1="160" y1="182" x2="160" y2="36" />
          <circle class="nd-hand-cap" cx="160" cy="160" r="7" />
          <circle class="nd-hand-pin" cx="160" cy="160" r="2.5" />
        </g>
      </svg>
      <div ref="ripples" class="nd-ripples"></div>
      <div class="nd-readout">
        <div class="nd-time" :class="{ 'nd-blink': blink }">
          <span v-if="fx === 'led'" class="nd-ghost">{{ ghostText }}</span>
          {{ text }}
        </div>
      </div>
      <canvas ref="cv" class="nd-canvas" aria-hidden="true"></canvas>
    </div>
  </div>
</template>

<script>
const CIRC = 2 * Math.PI * 122;

export const DIAL_STYLES = [
  { id: "classic", name: "Clássico", c: "#9e9e9e" },
  { id: "neon", name: "Neon", c: "#35e0c2" },
  { id: "radar", name: "Radar", c: "#5cff7a" },
  { id: "liquid", name: "Líquido", c: "#4db8ff" },
  { id: "sparks", name: "Faíscas", c: "#ffb02e" },
  { id: "sonar", name: "Sonar", c: "#b388ff" },
  { id: "rainbow", name: "Arco-íris", c: "#ff4fa3" },
  { id: "analog", name: "Analógico", c: "#f2ede0" },
  { id: "led", name: "LED", c: "#ff8a1f" },
  { id: "aurora", name: "Aurora", c: "#8be9ff" },
  { id: "tach", name: "Esportivo", c: "#2fe38a" },
  { id: "minimal", name: "Minimal", c: "#e6edf7" },
];

let uid = 0;

export default {
  name: "NeonDial",
  props: {
    fx: { type: String, default: "neon" },
    // Texto já formatado (mesmo formato escolhido em "Formato")
    text: { type: String, default: "00:00" },
    running: { type: Boolean, default: false },
    // () => ({ ms, progress }) — progress 0..1 (null = ciclo de 1 minuto)
    getMs: { type: Function, required: true },
    alert: { type: Boolean, default: false },
    blink: { type: Boolean, default: false },
    alertColor: { type: String, default: "#ff5252" },
    // Tamanho do texto (mesma escala do "Tamanho" da personalização, 30 = padrão)
    fontSize: { type: Number, default: 30 },
    font: { type: String, default: "" },
  },
  data: () => ({
    CIRC,
    gradId: `nd-grad-${++uid}`,
    redline: false,
  }),
  computed: {
    tickList() {
      const out = [];
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * 2 * Math.PI - Math.PI / 2;
        const big = i % 5 === 0;
        const r1 = big ? 134 : 138, r2 = 148;
        out.push({
          x1: (160 + r1 * Math.cos(a)).toFixed(2), y1: (160 + r1 * Math.sin(a)).toFixed(2),
          x2: (160 + r2 * Math.cos(a)).toFixed(2), y2: (160 + r2 * Math.sin(a)).toFixed(2),
          big,
          color: `hsl(${(150 - (150 * i) / 59).toFixed(0)} 90% 55%)`,
        });
      }
      return out;
    },
    numList() {
      const out = [];
      for (let k = 1; k <= 12; k++) {
        const an = (k * Math.PI) / 6 - Math.PI / 2;
        out.push({ label: k * 5, x: (160 + 108 * Math.cos(an)).toFixed(1), y: (160 + 108 * Math.sin(an)).toFixed(1) });
      }
      return out;
    },
    subTickList() {
      const out = [];
      for (let s = 0; s < 10; s++) {
        const sa = (s * Math.PI) / 5 - Math.PI / 2;
        out.push({
          x1: (160 + 22 * Math.cos(sa)).toFixed(1), y1: (108 + 22 * Math.sin(sa)).toFixed(1),
          x2: (160 + 27 * Math.cos(sa)).toFixed(1), y2: (108 + 27 * Math.sin(sa)).toFixed(1),
        });
      }
      return out;
    },
    ghostText() {
      return String(this.text || "").replace(/\d/g, "8");
    },
    rootStyle() {
      const s = { "--nd-scale": String((this.fontSize || 30) / 30) };
      if (this.font) s["--nd-user-font"] = this.font;
      if (this.alert || this.blink) s["--nd-alert"] = this.alertColor;
      return s;
    },
    reduceMotion() {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    },
  },
  watch: {
    fx() {
      this.resetFx();
    },
    running(on) {
      if (on) this.kick();
      else this.render();
    },
    text() {
      // parado/pausado: redesenha quando o tempo muda (ex.: reset)
      if (!this.running) this.render();
    },
  },
  created() {
    this.raf = 0;
    this.last = 0;
    this.litCount = -1;
    this.particles = [];
    this.tip = { x: 160, y: 38, a: -Math.PI / 2 };
  },
  mounted() {
    this.ctx = this.$refs.cv.getContext("2d");
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this.sizeCanvas());
      this._ro.observe(this.$refs.dial);
    }
    this.resetFx();
    if (this.running) this.kick();
  },
  unmounted() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this._ro) this._ro.disconnect();
  },
  methods: {
    resetFx() {
      const { sweep, water, ripples, dial, hand, subhand } = this.$refs;
      if (!dial) return;
      dial.style.removeProperty("--nd-hue");
      if (water) water.style.transform = "";
      if (sweep) sweep.style.transform = "";
      if (ripples) ripples.innerHTML = "";
      if (hand) hand.removeAttribute("transform");
      if (subhand) subhand.removeAttribute("transform");
      this.particles = [];
      this.litCount = -1;
      this.sizeCanvas();
      this.clearCanvas();
      this.render();
      if (this.running) this.kick();
    },
    sizeCanvas() {
      const cv = this.$refs.cv, dial = this.$refs.dial;
      if (!cv || !dial) return;
      const r = dial.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      cv.width = Math.max(1, Math.round(r.width * d));
      cv.height = Math.max(1, Math.round(r.height * d));
    },
    clearCanvas() {
      const cv = this.$refs.cv;
      if (!cv || !this.ctx) return;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, cv.width, cv.height);
    },
    ping() {
      if (this.reduceMotion || !this.$refs.ripples) return;
      const d = document.createElement("div");
      d.className = "nd-ripple";
      this.$refs.ripples.appendChild(d);
      d.addEventListener("animationend", () => d.remove());
    },
    render() {
      const { arc, comet, ticks, sweep, water, dial, hand, subhand } = this.$refs;
      if (!arc || !ticks) return;
      let ms = 0, progress = null;
      try {
        const r = this.getMs() || {};
        ms = Math.max(0, Number(r.ms) || 0);
        progress = r.progress;
      } catch (_) { /* fonte indisponível: mostra zerado */ }
      const cycle = (ms % 60000) / 60000;
      const p = progress == null ? cycle : Math.max(0, Math.min(1, progress));

      arc.setAttribute("stroke-dashoffset", (CIRC * (1 - p)).toFixed(2));
      const a = p * 2 * Math.PI - Math.PI / 2;
      this.tip = { a, x: 160 + 122 * Math.cos(a), y: 160 + 122 * Math.sin(a) };
      comet.setAttribute("cx", this.tip.x.toFixed(2));
      comet.setAttribute("cy", this.tip.y.toFixed(2));

      const lit = progress == null ? Math.floor(ms / 1000) % 60 : Math.round(p * 60);
      if (lit !== this.litCount) {
        for (let i = 0; i < 60; i++) ticks[i].classList.toggle("on", i < lit);
        this.litCount = lit;
        if (this.running && this.fx === "sonar") this.ping();
      }

      if (this.fx === "radar" && sweep) {
        sweep.style.transform = `rotate(${(((ms % 1000) / 1000) * 360).toFixed(1)}deg)`;
      } else if (this.fx === "liquid" && water) {
        const k = 1 - p;
        water.style.transform = `translateY(calc(${(k * 100).toFixed(2)}% + ${(k * 14).toFixed(1)}px))`;
      } else if (this.fx === "rainbow" && dial) {
        dial.style.setProperty("--nd-hue", `${(((ms / 60000) * 360) % 360).toFixed(1)}deg`);
      } else if (this.fx === "analog" && hand) {
        hand.setAttribute("transform", `rotate(${(p * 360).toFixed(2)} 160 160)`);
        subhand.setAttribute("transform", `rotate(${((((ms / 60000) % 30) / 30) * 360).toFixed(2)} 160 108)`);
      }
      // Esportivo: zona vermelha nos últimos 10 s do minuto (ou no fim do regressivo)
      this.redline = this.fx === "tach" && this.running && (progress == null ? lit >= 50 : p <= 1 / 6);
    },
    sparks(dt) {
      const ctx = this.ctx, cv = this.$refs.cv;
      if (!ctx || !cv) return;
      if (this.running && !this.reduceMotion) {
        const { x, y, a } = this.tip;
        for (let n = 0; n < 3; n++) {
          const out = 10 + Math.random() * 50, back = 20 + Math.random() * 60, life = 0.5 + Math.random() * 0.7;
          this.particles.push({
            x, y,
            vx: Math.cos(a) * out + Math.sin(a) * back + (Math.random() - 0.5) * 40,
            vy: Math.sin(a) * out - Math.cos(a) * back + (Math.random() - 0.5) * 40,
            life, max: life, r: 1 + Math.random() * 2.2, h: 18 + Math.random() * 34,
          });
        }
      }
      const sc = cv.width / 320;
      ctx.setTransform(sc, 0, 0, sc, 0, 0);
      ctx.clearRect(0, 0, 320, 320);
      ctx.globalCompositeOperation = "lighter";
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const q = this.particles[i];
        q.life -= dt;
        if (q.life <= 0) { this.particles.splice(i, 1); continue; }
        q.vy += 70 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
        const al = q.life / q.max;
        ctx.fillStyle = `hsla(${q.h.toFixed(0)},100%,${(50 + al * 20).toFixed(0)}%,${(al * 0.9).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r * (0.4 + al * 0.6), 0, 6.2832);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    },
    frame(ts) {
      this.raf = 0;
      const dt = this.last ? Math.min(0.05, (ts - this.last) / 1000) : 0.016;
      this.last = ts;
      this.render();
      if (this.fx === "sparks") this.sparks(dt);
      if (this.running || (this.fx === "sparks" && this.particles.length)) this.kick();
      else this.last = 0;
    },
    kick() {
      if (!this.raf) this.raf = requestAnimationFrame((ts) => this.frame(ts));
    },
  },
};
</script>

<style scoped>
/* Cores de destaque por efeito (iguais ao modelo cronometro.html) */
.nd {
  --nd-bg: #07090f;
  --nd-line: #1b2234;
  --nd-fg: #e8f1ff;
  --nd-accent: #35e0c2;
  --nd-accent-2: #4d8dff;
  --nd-mono: "JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace;
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  container-type: size;
  pointer-events: none;
  background: radial-gradient(60% 55% at 50% 50%, color-mix(in srgb, var(--nd-accent) 10%, transparent), transparent 70%);
}
.nd[data-fx="radar"]   { --nd-accent: #5cff7a; --nd-accent-2: #1fae4a; }
.nd[data-fx="liquid"]  { --nd-accent: #4db8ff; --nd-accent-2: #1b6dff; }
.nd[data-fx="sparks"]  { --nd-accent: #ffb02e; --nd-accent-2: #ff5d3a; }
.nd[data-fx="sonar"]   { --nd-accent: #b388ff; --nd-accent-2: #ff4fd8; }
.nd[data-fx="rainbow"] { --nd-accent: #ff4fa3; --nd-accent-2: #4dd2ff; }
.nd[data-fx="analog"]  { --nd-accent: #f2ede0; --nd-accent-2: #ff4d3d; }
.nd[data-fx="led"]     { --nd-accent: #ff8a1f; --nd-accent-2: #ff3b1f; }
.nd[data-fx="aurora"]  { --nd-accent: #8be9ff; --nd-accent-2: #b48bff; }
.nd[data-fx="tach"]    { --nd-accent: #2fe38a; --nd-accent-2: #ff3b3b; }
.nd[data-fx="minimal"] { --nd-accent: #e6edf7; --nd-accent-2: #9fb3d1; }

/* Mostrador quadrado do maior tamanho que cabe na tela */
.nd-dial {
  position: relative;
  width: min(92cqw, 92cqh);
  aspect-ratio: 1;
}
.nd-svg { position: relative; z-index: 1; width: 100%; height: 100%; display: block; overflow: visible; }
.nd-track { fill: none; stroke: var(--nd-line); stroke-width: 6; }
.nd-arc {
  fill: none; stroke-width: 6; stroke-linecap: round;
  filter: drop-shadow(0 0 6px color-mix(in srgb, var(--nd-accent) 80%, transparent)) drop-shadow(0 0 16px color-mix(in srgb, var(--nd-accent-2) 55%, transparent));
}
.nd-tick { stroke: var(--nd-line); stroke-width: 2; stroke-linecap: round; transition: stroke 0.25s, filter 0.25s, opacity 0.25s; }
.nd-tick.big { stroke-width: 3; }
.nd-tick.on { stroke: var(--nd-accent); filter: drop-shadow(0 0 4px var(--nd-accent)); }
.nd-comet { fill: #fff; filter: drop-shadow(0 0 6px #fff) drop-shadow(0 0 14px var(--nd-accent)); }
.nd--running .nd-comet { animation: nd-pulse 1s ease-in-out infinite; }
.nd-halo { position: absolute; inset: 14%; border-radius: 50%; pointer-events: none; z-index: 0; transition: box-shadow 0.5s; }
.nd--running .nd-halo {
  box-shadow: 0 0 70px color-mix(in srgb, var(--nd-accent) 16%, transparent), inset 0 0 50px color-mix(in srgb, var(--nd-accent-2) 12%, transparent);
  animation: nd-breathe 2.4s ease-in-out infinite;
}
@keyframes nd-pulse { 50% { opacity: 0.55; } }
@keyframes nd-breathe { 50% { transform: scale(1.03); opacity: 0.8; } }

.nd-readout { position: absolute; inset: 0; z-index: 2; display: grid; place-content: center; text-align: center; pointer-events: none; }
.nd-time {
  position: relative;
  white-space: nowrap;
  font-family: var(--nd-user-font, var(--nd-mono));
  font-weight: 500;
  font-size: calc(min(92cqw, 92cqh) * 0.105 * var(--nd-scale, 1));
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--nd-alert, var(--nd-fg));
  text-shadow: 0 0 12px color-mix(in srgb, var(--nd-accent) 55%, transparent), 0 0 32px color-mix(in srgb, var(--nd-accent) 25%, transparent);
}
.nd--alert .nd-time { text-shadow: 0 0 14px color-mix(in srgb, var(--nd-alert) 70%, transparent); }
.nd-blink { animation: nd-blink 1s steps(1, end) infinite; }
@keyframes nd-blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0.15; } }

/* Camadas de efeito — todas ocultas por padrão */
.nd-radar, .nd-liquid, .nd-ripples, .nd-canvas, .nd-face, .nd-aurora { display: none; position: absolute; pointer-events: none; }
.nd-only-analog { display: none; }

/* Radar */
.nd[data-fx="radar"] .nd-radar { display: block; }
.nd[data-fx="radar"] .nd-arc { opacity: 0; }
.nd-radar {
  inset: 11.875%; z-index: 0; border-radius: 50%; overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--nd-accent) 45%, transparent);
  background:
    linear-gradient(color-mix(in srgb, var(--nd-accent) 20%, transparent), color-mix(in srgb, var(--nd-accent) 20%, transparent)) center / 1px 100% no-repeat,
    linear-gradient(color-mix(in srgb, var(--nd-accent) 20%, transparent), color-mix(in srgb, var(--nd-accent) 20%, transparent)) center / 100% 1px no-repeat,
    repeating-radial-gradient(circle closest-side, transparent 0 24%, color-mix(in srgb, var(--nd-accent) 22%, transparent) 24% 25%),
    color-mix(in srgb, var(--nd-accent) 4%, transparent);
}
.nd-sweep {
  position: absolute; inset: 0; border-radius: 50%;
  background: conic-gradient(from 0deg, transparent 0deg, transparent 250deg, color-mix(in srgb, var(--nd-accent) 50%, transparent) 359deg, var(--nd-accent) 360deg);
}

/* Líquido */
.nd[data-fx="liquid"] .nd-liquid { display: block; }
.nd[data-fx="liquid"] .nd-arc, .nd[data-fx="liquid"] .nd-comet { display: none; }
.nd[data-fx="liquid"] .nd-time { text-shadow: 0 1px 8px rgba(0, 12, 34, 0.8); }
.nd-liquid {
  inset: 13.5%; z-index: 0; border-radius: 50%; overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--nd-accent) 55%, transparent);
  background: color-mix(in srgb, var(--nd-accent) 5%, transparent);
}
.nd-water { position: absolute; left: 0; right: 0; bottom: 0; height: 100%; transform: translateY(100%); will-change: transform; }
.nd-water::after {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--nd-accent) 55%, transparent), color-mix(in srgb, var(--nd-accent-2) 75%, transparent));
}
.nd-wave { position: absolute; left: 0; top: -13px; width: 200%; height: 14px; display: block; }
.nd-wave path { fill: color-mix(in srgb, var(--nd-accent) 55%, transparent); }
.nd-wave.w1 { animation: nd-drift 4s linear infinite; }
.nd-wave.w2 { top: -10px; opacity: 0.55; animation: nd-drift 6.5s linear infinite reverse; }
@keyframes nd-drift { to { transform: translateX(-50%); } }

/* Faíscas */
.nd[data-fx="sparks"] .nd-canvas { display: block; }
.nd-canvas { inset: 0; z-index: 3; width: 100%; height: 100%; }

/* Sonar */
.nd[data-fx="sonar"] .nd-ripples { display: block; }
.nd-ripples { inset: 0; z-index: 1; }
.nd-ripples :deep(.nd-ripple) {
  position: absolute; inset: 11.875%; border-radius: 50%; border: 2px solid var(--nd-accent);
  box-shadow: 0 0 14px color-mix(in srgb, var(--nd-accent) 60%, transparent), inset 0 0 14px color-mix(in srgb, var(--nd-accent-2) 40%, transparent);
  animation: nd-ripple 1.8s cubic-bezier(0.2, 0.6, 0.3, 1) forwards;
}
@keyframes nd-ripple { from { transform: scale(0.12); opacity: 0.95; } to { transform: scale(1.18); opacity: 0; } }

/* Arco-íris */
.nd[data-fx="rainbow"] .nd-dial { filter: hue-rotate(var(--nd-hue, 0deg)); }

/* Analógico */
.nd[data-fx="analog"] .nd-face {
  display: block; inset: 2.5%; z-index: 0; border-radius: 50%;
  background: radial-gradient(circle at 35% 28%, #1b2336, #0b101b 68%);
  box-shadow: inset 0 0 0 2px #313d5a, inset 0 0 36px rgba(0, 0, 0, 0.65), 0 0 0 5px #0f1524, 0 0 0 6px #2a3652, 0 12px 30px rgba(0, 0, 0, 0.5);
}
.nd[data-fx="analog"] .nd-only-analog { display: inline; }
.nd[data-fx="analog"] .nd-arc, .nd[data-fx="analog"] .nd-comet, .nd[data-fx="analog"] .nd-halo { display: none; }
.nd[data-fx="analog"] .nd-track { stroke: none; }
.nd[data-fx="analog"] .nd-tick { stroke: var(--nd-accent); opacity: 0.5; filter: none; }
.nd[data-fx="analog"] .nd-tick.big { opacity: 1; }
.nd[data-fx="analog"] .nd-readout { transform: translateY(19%); }
.nd[data-fx="analog"] .nd-time { font-size: calc(min(92cqw, 92cqh) * 0.075 * var(--nd-scale, 1)); text-shadow: none; }
.nd-num { fill: var(--nd-accent); font-family: var(--nd-mono); font-size: 13px; opacity: 0.9; text-anchor: middle; dominant-baseline: central; }
.nd-sub-ring { fill: none; stroke: var(--nd-accent); stroke-opacity: 0.35; stroke-width: 1; }
.nd-sub-tick { stroke: var(--nd-accent); stroke-opacity: 0.7; stroke-width: 1; }
.nd-sub-label { fill: var(--nd-accent); fill-opacity: 0.55; font-family: var(--nd-mono); font-size: 6.5px; letter-spacing: 0.2em; text-anchor: middle; }
.nd-hand { stroke: var(--nd-accent-2); stroke-width: 2.5; stroke-linecap: round; filter: drop-shadow(0 3px 3px rgba(0, 0, 0, 0.6)); }
.nd-hand-cap { fill: var(--nd-accent-2); }
.nd-hand-pin { fill: var(--nd-bg); }

/* LED */
.nd[data-fx="led"] .nd-face {
  display: block; inset: 8%; z-index: 0; border-radius: 50%;
  background: radial-gradient(circle, #160b05, #070302 78%);
  box-shadow: inset 0 0 40px color-mix(in srgb, var(--nd-accent) 14%, transparent), 0 0 0 1px color-mix(in srgb, var(--nd-accent) 35%, transparent);
}
.nd[data-fx="led"] .nd-face::after {
  content: ""; position: absolute; inset: 0; border-radius: 50%;
  background: repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.3) 0 1px, transparent 1px 3px);
}
.nd[data-fx="led"] .nd-comet { display: none; }
.nd[data-fx="led"] .nd-arc { stroke-width: 3; }
.nd[data-fx="led"] .nd-time {
  font-family: var(--nd-user-font, "Share Tech Mono", var(--nd-mono));
  font-weight: 400;
  color: var(--nd-alert, var(--nd-accent));
  letter-spacing: 0.02em;
  text-shadow: 0 0 8px color-mix(in srgb, var(--nd-accent) 80%, transparent), 0 0 24px color-mix(in srgb, var(--nd-accent-2) 55%, transparent);
}
.nd-ghost { position: absolute; left: 0; top: 0; color: color-mix(in srgb, var(--nd-accent) 11%, transparent); text-shadow: none; }

/* Aurora */
.nd[data-fx="aurora"] .nd-aurora { display: block; }
.nd[data-fx="aurora"] .nd-halo { display: none; }
.nd[data-fx="aurora"] .nd-arc { stroke: rgba(255, 255, 255, 0.92); stroke-width: 3; filter: drop-shadow(0 0 6px rgba(255, 255, 255, 0.55)); }
.nd[data-fx="aurora"] .nd-comet { r: 4px; }
.nd[data-fx="aurora"] .nd-tick { stroke: rgba(255, 255, 255, 0.22); }
.nd[data-fx="aurora"] .nd-tick.on { stroke: #fff; filter: none; }
.nd[data-fx="aurora"] .nd-time { font-weight: 400; text-shadow: 0 2px 18px rgba(8, 10, 40, 0.55); }
.nd-aurora {
  inset: 8%; z-index: 0; border-radius: 50%; overflow: hidden; background: #0a0f1e;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18), 0 0 60px color-mix(in srgb, var(--nd-accent-2) 22%, transparent);
}
.nd-aurora::after { content: ""; position: absolute; inset: 0; border-radius: 50%; background: linear-gradient(160deg, rgba(255, 255, 255, 0.14), transparent 45%); }
.nd-aurora .b {
  position: absolute; width: 70%; height: 70%; border-radius: 50%; filter: blur(28px); opacity: 0.78;
  animation: nd-float 9s ease-in-out infinite; animation-play-state: paused;
}
.nd--running .nd-aurora .b { animation-play-state: running; }
.nd-aurora .b1 { left: -8%; top: -6%; background: #26d9c0; }
.nd-aurora .b2 { right: -14%; top: 22%; background: #7a5cff; animation-duration: 12s; animation-delay: -4s; }
.nd-aurora .b3 { left: 16%; bottom: -20%; background: #ff6fb5; animation-duration: 15s; animation-delay: -8s; }
@keyframes nd-float { 50% { transform: translate(18%, -14%) scale(1.15); } }

/* Esportivo */
.nd[data-fx="tach"] .nd-arc, .nd[data-fx="tach"] .nd-comet { display: none; }
.nd[data-fx="tach"] .nd-tick { stroke: var(--tc); stroke-width: 6; opacity: 0.14; filter: none; }
.nd[data-fx="tach"] .nd-tick.big { stroke-width: 7; }
.nd[data-fx="tach"] .nd-tick.on { opacity: 1; filter: drop-shadow(0 0 5px var(--tc)); }
.nd[data-fx="tach"] .nd-track { stroke: none; }
.nd--redline .nd-time { color: var(--nd-alert, #ff7a7a); text-shadow: 0 0 14px rgba(255, 59, 59, 0.7); }

/* Minimal */
.nd[data-fx="minimal"] { background: none; }
.nd[data-fx="minimal"] .nd-halo { display: none; }
.nd[data-fx="minimal"] .nd-track { stroke-width: 2; }
.nd[data-fx="minimal"] .nd-arc { stroke-width: 2; filter: none; }
.nd[data-fx="minimal"] .nd-comet { r: 3.5px; filter: none; animation: none; }
.nd[data-fx="minimal"] .nd-tick:not(.big) { opacity: 0; }
.nd[data-fx="minimal"] .nd-tick.on { stroke: var(--nd-accent); filter: none; }
.nd[data-fx="minimal"] .nd-time { font-weight: 400; text-shadow: none; }

@media (prefers-reduced-motion: reduce) {
  .nd--running .nd-comet, .nd--running .nd-halo, .nd-wave, .nd-aurora .b { animation: none; }
  .nd-tick { transition: none; }
}
</style>
