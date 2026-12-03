import $storage from "@/helpers/Storage";
import $appdata from "@/helpers/AppData";
import $media from "@/helpers/Media";
import $popup from "@/helpers/Popup";

// Formato atual: linha do tempo por dia (itens em ordem + blocos + anotações).
const STORAGE_KEY = "liturgy_timeline";
// Formato antigo (quadro kanban com colunas). Migrado automaticamente.
const LEGACY_KEY = "liturgy_boards";

// Domingo primeiro, como o Date.getDay() e a agenda da igreja.
export const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export const COLORS = [
  "#003366",
  "#1e88e5",
  "#00897b",
  "#43a047",
  "#f9a825",
  "#fb8c00",
  "#e53935",
  "#d81b60",
  "#8e24aa",
  "#6d4c41",
  "#546e7a",
];
export const DEFAULT_COLOR = COLORS[0];

// Duração sugerida (min) por tipo, quando o usuário não informa.
const DEFAULT_DURATION = {
  song: 5,
  bible: 2,
  link: 5,
  media: 3,
  sermon: 30,
  note: 2,
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function emptyDay() {
  return { items: [], notes: "" };
}

function emptyData() {
  const days = {};
  WEEKDAYS.forEach((day) => (days[day] = emptyDay()));
  return { version: 2, days };
}

/** Quadro antigo (colunas + cartões) -> linha do tempo (bloco + itens). */
function migrateBoards(boards) {
  const data = emptyData();
  WEEKDAYS.forEach((day) => {
    const columns = boards?.[day]?.columns;
    // Dia sem nenhum cartão: as 4 colunas padrão não viram blocos (só poluiria).
    if (!Array.isArray(columns) || !columns.some((c) => c.cards?.length)) return;
    const items = [];
    columns.forEach((column) => {
      items.push(newBlock(column.name));
      column.cards.forEach((card) =>
        items.push(
          newItem(card.type, card.payload || {}, {
            title: card.title,
            subtitle: card.subtitle,
            notes: card.notes,
          }),
        ),
      );
    });
    data.days[day].items = items;
  });
  return data;
}

function normalize(data) {
  const result = emptyData();
  WEEKDAYS.forEach((day) => {
    const d = data?.days?.[day];
    if (d && Array.isArray(d.items)) {
      result.days[day] = { items: d.items, notes: d.notes || "" };
    }
  });
  return result;
}

export function newBlock(title = "", time = "") {
  return {
    id: uid(),
    kind: "block",
    title,
    time,
    color: DEFAULT_COLOR,
  };
}

export function newItem(kind, payload = {}, extra = {}) {
  return {
    id: uid(),
    kind,
    title: extra.title ?? payload.title ?? "",
    subtitle: extra.subtitle ?? payload.subtitle ?? "",
    payload,
    notes: extra.notes || "",
    color: extra.color || DEFAULT_COLOR,
    duration: extra.duration ?? DEFAULT_DURATION[kind] ?? 5,
    time: extra.time || "",
    done: false,
  };
}

/** "19:30" + 25 min -> "19:55" */
export function addMinutes(time, minutes) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time || "");
  if (!m) return "";
  const total = (parseInt(m[1]) * 60 + parseInt(m[2]) + (minutes || 0)) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Calcula, para cada item, o bloco a que pertence (o bloco anterior na lista)
 * e o horário: blocos com horário definido distribuem os horários dos itens
 * seguintes somando as durações.
 */
export function computeTimeline(items) {
  let blockId = null;
  let clock = "";
  return items.map((item) => {
    if (item.kind === "block") {
      blockId = item.id;
      clock = item.time || "";
      return { item, blockId: null, time: item.time || "" };
    }
    let time = item.time || "";
    if (blockId && clock) {
      time = clock;
      clock = addMinutes(clock, Number(item.duration) || 0);
    } else if (time) {
      clock = addMinutes(time, Number(item.duration) || 0);
    }
    return { item, blockId, time };
  });
}

export default {
  uid,
  WEEKDAYS,
  COLORS,
  DEFAULT_COLOR,
  newBlock,
  newItem,
  computeTimeline,

  load() {
    const saved = $storage.get(STORAGE_KEY, null);
    if (saved) return normalize(saved);

    // Primeira abertura depois da atualização: converte o quadro antigo.
    const legacy = $storage.get(LEGACY_KEY, null);
    const data = legacy ? migrateBoards(legacy) : emptyData();
    this.save(data);
    return data;
  },

  save(data) {
    $storage.set(STORAGE_KEY, data);
  },

  /** Backup de todos os dias (pode ser importado em outro computador). */
  exportData(data) {
    return JSON.stringify(
      {
        app: "louvorja",
        type: "liturgy_export",
        version: 2,
        exported_at: new Date().toISOString(),
        data,
      },
      null,
      2,
    );
  },

  /** Lê um backup (formato novo ou o antigo, de colunas). */
  importData(jsonText) {
    const parsed = JSON.parse(jsonText);
    const data = parsed && typeof parsed === "object" && parsed.data ? parsed.data : parsed;
    if (data?.days) return normalize(data);
    if (WEEKDAYS.some((day) => Array.isArray(data?.[day]?.columns))) {
      return migrateBoards(data);
    }
    throw new Error("invalid liturgy file");
  },

  /** Envia o item para o módulo responsável e abre a exibição pública. */
  play(item, mode = null) {
    const kind = item.kind || item.type;
    const payload = item.payload || {};
    switch (kind) {
      case "song":
        if ((mode || payload.mode) === "lyric") {
          $media.openLyric(payload.id_music);
          return;
        }
        $media.open({
          id_music: payload.id_music,
          mode: mode || payload.mode || "audio",
        });
        $popup.open("media");
        break;

      case "bible":
        $appdata.set("modules.bible.data.text", payload.text);
        $appdata.set("modules.bible.data.scriptural_reference", payload.scriptural_reference);
        $popup.open("bible");
        break;

      case "link":
      case "media":
        $appdata.set("modules.link.data", { kind: payload.kind, url: payload.url });
        $popup.open("link");
        break;

      case "sermon":
        $appdata.set("modules.sermon.data", {
          id: item.id,
          title: payload.title,
          text: payload.text,
          sermon_title: payload.sermon_title,
        });
        $popup.open("sermon");
        break;
    }
  },
};
