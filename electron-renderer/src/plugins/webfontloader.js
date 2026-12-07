/**
 * plugins/webfontloader.js
 *
 * webfontloader documentation: https://github.com/typekit/webfontloader
 */

export async function loadFonts () {
  if (!navigator.onLine) return;
  try {
    const webFontLoader = await import(/* webpackChunkName: "webfontloader" */'webfontloader')
    webFontLoader.load({
      google: {
        // Noto Sans: fonte oficial de textos (Manual Prático de Marca), mesma do app web
        families: ['Noto Sans:400,500,600,700,800&display=swap', 'Roboto:100,300,400,500,700,900&display=swap'],
      },
    })
  } catch (_) {
    // sem conexão — usa roboto-fontface bundled
  }
}
