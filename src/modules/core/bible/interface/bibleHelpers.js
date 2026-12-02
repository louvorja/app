// Funções puras da Bíblia (sem estado de componente).

/** [1, 2, 3, 5] -> "1-3, 5" */
export function formatNumbersInterval(numbers) {
  if (!numbers || numbers.length === 0) return "";
  const sorted = [...numbers].sort((a, b) => a - b);

  const result = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      result.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  return result.join(", ");
}

/** "1, 3-5" -> Set{1,3,4,5}; null se o texto não for só números/intervalos. */
export function parseVerseNumbers(term) {
  if (!/^[\d,\-\s]+$/.test(term)) return null;
  const nums = new Set();
  for (const part of term.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const a = parseInt(range[1], 10);
      const b = parseInt(range[2], 10);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) nums.add(i);
    } else {
      const n = parseInt(trimmed, 10);
      if (!isNaN(n)) nums.add(n);
    }
  }
  return nums.size ? nums : null;
}

/**
 * Preto ou branco sobre a cor do livro (vem do banco). Sem isso, os tons
 * claros (amarelo, rosa) ficam ilegíveis no cartão selecionado.
 */
export function contrastOn(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!match) return "#fff";
  const rgb = parseInt(match[1], 16);
  const linear = (byte) => {
    const c = byte / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const luminance =
    0.2126 * linear((rgb >> 16) & 255) +
    0.7152 * linear((rgb >> 8) & 255) +
    0.0722 * linear(rgb & 255);
  return luminance > 0.4 ? "#1a1a1a" : "#fff";
}

/** Minúsculo, sem acentos e sem pontuação/espaços extras: "Gênesis" -> "genesis". */
export function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Remove tags e corta o texto em n caracteres. */
export function truncate(text, n) {
  if (!text) return "";
  const clean = String(text).replace(/<[^>]+>/g, "");
  return clean.length > n ? clean.slice(0, n).trim() + "…" : clean;
}
