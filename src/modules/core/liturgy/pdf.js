import jsPDF from "jspdf";
import { computeTimeline } from "@/helpers/Liturgy";

const TYPE_LABELS = {
  song: "Música",
  bible: "Versículo",
  link: "Link",
  media: "Mídia",
  sermon: "Sermão",
  note: "Anotação",
};

/**
 * Gera um PDF com a programação dos dias selecionados (linha do tempo:
 * blocos como títulos, itens com horário e duração).
 *
 * @param {string[]} days - ids dos dias (ex: "sunday") na ordem desejada
 * @param {object} liturgyData - dado do helper Liturgy ({ days: { [dia]: { items, notes } } })
 * @param {Record<string,string>} dayLabels - id do dia -> nome traduzido
 * @param {string} title - título do documento
 */
export function generateLiturgyPdf(days, liturgyData, dayLabels, title) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const marginX = 40;
  const pageHeight = doc.internal.pageSize.getHeight();
  const pageWidth = doc.internal.pageSize.getWidth();
  const textWidth = pageWidth - marginX * 2;
  let y = 50;

  function ensureSpace(height) {
    if (y + height > pageHeight - 40) {
      doc.addPage();
      y = 50;
    }
  }

  function writeWrapped(text, x, size, color = 0) {
    doc.setFontSize(size);
    doc.setTextColor(color);
    doc.splitTextToSize(text, textWidth - (x - marginX)).forEach((line) => {
      ensureSpace(size + 3);
      doc.text(line, x, y);
      y += size + 3;
    });
    doc.setTextColor(0);
  }

  days.forEach((day, dayIndex) => {
    if (dayIndex > 0) doc.addPage();
    y = 50;

    doc.setFontSize(18);
    doc.setFont(undefined, "bold");
    doc.text(title, marginX, y);
    doc.setFont(undefined, "normal");
    y += 16;
    doc.setFontSize(10);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleDateString("pt-BR")}`, marginX, y);
    doc.setTextColor(0);
    y += 26;

    const dayData = liturgyData?.days?.[day] || { items: [], notes: "" };
    const total = dayData.items.reduce(
      (s, i) => s + (i.kind == "block" ? 0 : Number(i.duration) || 0),
      0,
    );

    doc.setFontSize(16);
    doc.setFont(undefined, "bold");
    doc.text(dayLabels[day] || day, marginX, y);
    doc.setFont(undefined, "normal");
    if (total) {
      doc.setFontSize(10);
      doc.setTextColor(120);
      doc.text(`Tempo total: ${total} min`, pageWidth - marginX, y, { align: "right" });
      doc.setTextColor(0);
    }
    y += 22;

    if (!dayData.items.length) {
      doc.setFontSize(11);
      doc.setTextColor(120);
      doc.text("Nada planejado para este dia.", marginX, y);
      doc.setTextColor(0);
      y += 20;
    }

    let n = 0;
    computeTimeline(dayData.items).forEach(({ item, time }) => {
      if (item.kind == "block") {
        ensureSpace(34);
        y += 6;
        doc.setFontSize(13);
        doc.setFont(undefined, "bold");
        doc.text(`${time ? time + "  " : ""}${String(item.title || "").toUpperCase()}`, marginX, y);
        doc.setFont(undefined, "normal");
        doc.setDrawColor(200);
        doc.line(marginX, y + 5, pageWidth - marginX, y + 5);
        y += 20;
        n = 0;
        return;
      }
      n++;
      ensureSpace(28);
      doc.setFontSize(11);
      const label = TYPE_LABELS[item.kind] || item.kind;
      const head = `${time ? time + "  " : ""}${n}. [${label}] ${item.title || ""}`;
      doc.text(head, marginX + 10, y);
      if (item.duration) {
        doc.setFontSize(9);
        doc.setTextColor(120);
        doc.text(`${item.duration} min`, pageWidth - marginX, y, { align: "right" });
        doc.setTextColor(0);
      }
      y += 15;
      if (item.subtitle) {
        writeWrapped(String(item.subtitle).replace(/<[^>]*>/g, ""), marginX + 24, 9, 120);
      }
    });

    if (dayData.notes?.trim()) {
      ensureSpace(40);
      y += 12;
      doc.setFontSize(12);
      doc.setFont(undefined, "bold");
      doc.text("Anotações", marginX, y);
      doc.setFont(undefined, "normal");
      y += 16;
      writeWrapped(dayData.notes, marginX, 10);
    }
  });

  return doc;
}
