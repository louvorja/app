// Novidades de cada versão do app-main, mostradas no diálogo "Novidades desta
// versão" (ReleaseNotesDialog.vue). Ficam aqui e NÃO vêm das releases do GitHub,
// porque o repositório de releases do louvorja é outro produto e traria as
// novidades dele (ex.: 1.28.9) para esta versão.
//
// Ao publicar uma nova versão, adicione uma entrada no topo da lista.
// `body` é Markdown.

const RELEASE_NOTES = [
  {
    version: '1.27.0',
    name: 'Louvor JA 1.27.0',
    body: [
      '### Novidades',
      '- Versão para computador (Electron) com a mesma interface do LouvorJA.',
      '- Versão web mantém as funções atuais; o fundo de tela no web é só de cor.',
    ].join('\n'),
  },
];

module.exports = { RELEASE_NOTES };
