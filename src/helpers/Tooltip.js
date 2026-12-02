// Tooltip global: substitui a legenda nativa do navegador (atributo `title`)
// por uma legenda estilizada, em todo o app, sem precisar trocar cada botão
// por <v-tooltip>. Só age com mouse/caneta; no toque a legenda nativa nem
// existe, então nada muda no celular.

const SHOW_DELAY = 350;
const GAP = 8;

let tip = null;
let arrow = null;
let current = null; // elemento com a legenda ativa
let timer = null;

function ensureTip() {
  if (tip) return;
  tip = document.createElement("div");
  tip.className = "lj-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.id = "lj-tooltip";
  arrow = document.createElement("span");
  arrow.className = "lj-tooltip__arrow";
  tip.appendChild(document.createElement("span"));
  tip.appendChild(arrow);
  document.body.appendChild(tip);
}

/** Tira o `title` do elemento (para o navegador não mostrar a dele) e guarda. */
function capture(el) {
  const title = el.getAttribute("title");
  if (!title) return null;
  el.dataset.ljTitle = title;
  el.removeAttribute("title");
  // Botão só com ícone: o title era o nome acessível dele.
  if (!el.getAttribute("aria-label") && !el.textContent.trim()) {
    el.setAttribute("aria-label", title);
  }
  return title;
}

/** Devolve o `title` (a menos que o Vue já tenha posto um novo enquanto isso). */
function release(el) {
  if (!el) return;
  if (el.dataset.ljTitle && !el.hasAttribute("title")) {
    el.setAttribute("title", el.dataset.ljTitle);
  }
  delete el.dataset.ljTitle;
  el.removeAttribute("aria-describedby");
}

function position(el) {
  const r = el.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const vw = window.innerWidth;

  // Acima por padrão; abaixo se não couber.
  let placement = "top";
  let top = r.top - t.height - GAP;
  if (top < 4) {
    placement = "bottom";
    top = r.bottom + GAP;
  }
  let left = r.left + r.width / 2 - t.width / 2;
  left = Math.max(6, Math.min(left, vw - t.width - 6));

  tip.style.top = `${Math.round(top)}px`;
  tip.style.left = `${Math.round(left)}px`;
  tip.dataset.placement = placement;
  // Seta continua apontando para o centro do elemento mesmo com o balão deslocado.
  const arrowX = Math.max(10, Math.min(r.left + r.width / 2 - left, t.width - 10));
  arrow.style.left = `${Math.round(arrowX)}px`;
}

function show(el, text) {
  ensureTip();
  tip.firstChild.textContent = text;
  tip.classList.remove("is-visible");
  tip.style.top = "-9999px";
  tip.style.left = "-9999px";
  tip.style.display = "block";
  position(el);
  el.setAttribute("aria-describedby", "lj-tooltip");
  requestAnimationFrame(() => tip.classList.add("is-visible"));
}

function hide() {
  clearTimeout(timer);
  timer = null;
  if (tip) {
    tip.classList.remove("is-visible");
    tip.style.display = "none";
  }
  release(current);
  current = null;
}

function onOver(e) {
  if (e.pointerType === "touch") return;
  const el = e.target instanceof Element ? e.target.closest("[title], [data-lj-title]") : null;
  if (el === current) return;
  hide();
  if (!el) return;

  const text = el.dataset.ljTitle || capture(el);
  if (!text) return;
  current = el;
  timer = setTimeout(() => {
    if (current === el && el.isConnected) show(el, text);
  }, SHOW_DELAY);
}

function onOut(e) {
  if (!current) return;
  // Ainda dentro do mesmo elemento (passou para um filho dele): mantém.
  if (e.relatedTarget instanceof Node && current.contains(e.relatedTarget)) return;
  hide();
}

export default {
  install() {
    if (typeof window === "undefined" || this.installed) return;
    this.installed = true;
    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("pointerout", onOut, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
  },
};
