// Novidades de cada versão do app-main, mostradas no diálogo "Novidades desta
// versão" (ReleaseNotesDialog.vue). Ficam aqui e NÃO vêm das releases do GitHub,
// porque o repositório de releases do louvorja é outro produto e traria as
// novidades dele (ex.: 1.28.9) para esta versão.
//
// Ao publicar uma nova versão, adicione uma entrada no topo da lista, com o
// texto em português (pt) e em espanhol (es). `body` é Markdown.

const RELEASE_NOTES = [
  {
    version: '1.27.0',
    notes: {
      pt: {
        name: 'Louvor JA 1.27.0',
        body: [
          '### Novidades',
          '- Versão para computador (Electron) com a mesma interface do LouvorJA.',
          '- Versão web mantém as funções atuais; o fundo de tela no web é só de cor.',
        ].join('\n'),
      },
      es: {
        name: 'Louvor JA 1.27.0',
        body: [
          '### Novedades',
          '- Versión para computadora (Electron) con la misma interfaz de LouvorJA.',
          '- La versión web mantiene las funciones actuales; el fondo de pantalla en la web es solo de color.',
        ].join('\n'),
      },
    },
  },
];

/** Devolve as notas da versão no idioma pedido (cai para português). */
function getNotes(entry, locale) {
  const lang = locale === 'es' ? 'es' : 'pt';
  return entry.notes[lang] || entry.notes.pt;
}

module.exports = { RELEASE_NOTES, getNotes };
