const { app, BrowserWindow, ipcMain, screen, session, protocol, dialog, shell } = require('electron');

// Deve ser chamado ANTES de app.whenReady() — registra o esquema como seguro
// para que <img src="app-local://capas/2026.bmp"> funcione no renderer.
// corsEnabled: true — sem isso, supportFetchAPI sozinho deixa a requisição
// sair, mas o Chromium bloqueia a RESPOSTA como cross-origin (erro "blocked
// by CORS policy... only supported for protocol schemes: chrome, ... http,
// https") — quebrava qualquer fetch(app-local://...) feito via JS (ex.:
// MusicMenuTable.vue#_fetchBlob, ao exportar uma música do catálogo como
// .slja com imagem de fundo resolvida localmente). <img>/CSS background-image
// não passam por essa checagem (não são fetch() de JS), por isso só esse
// caminho específico quebrava, nunca a exibição normal da imagem.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app-local', privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const path = require('path');
const fs   = require('fs');
const Store = require('./store');
const { setupIpc } = require('./ipc');
const { createMenu } = require('./menu');
const { createTray } = require('./tray');
const remoteServer = require('./remote_server');
const Updater = require('./updater');

const isDev = process.env.ELECTRON_DEV === 'true';
// Porta do Vite em dev (ELECTRON_DEV_PORT). Padrão 5002; o app-main usa 5003
// para poder rodar junto com o louvorja.
const DEV_URL = `http://localhost:${process.env.ELECTRON_DEV_PORT || 5002}`;

// ── Otimizações de memória (antes do app.whenReady) ───────────────────────────

app.commandLine.appendSwitch(
  'js-flags',
  // --gc-interval forçava uma coleta de lixo a cada 100 alocações (custo alto de CPU);
  // o teto de 512 MB do heap derrubava o renderer com listas grandes (liturgia, músicas).
  '--max-old-space-size=2048 --optimize-for-size --expose-gc'
);

app.commandLine.appendSwitch('disable-features', [
  'TranslateUI',
  'AutofillServerCommunication',
  'CalculateNativeWinOcclusion',
  'PrintCompositor',
  'HardwareMediaKeyHandling',
  'MediaRouter',
  'GlobalMediaControls',
  'WebUSB',
  'WebBluetooth',
  'BackForwardCache',
  // Áudio dentro do processo principal, em vez do "Audio Service" separado:
  // nos testes, esse serviço caía tocando música (código 143) e derrubava junto
  // a janela principal (que é quem toca o som) — a tela ficava vazia enquanto
  // projeção e retorno (sem áudio) seguiam normais.
  'AudioServiceOutOfProcess',
].join(','));

// Modo memória baixa: PC com até 8 GB de RAM (ou LJA_LOW_MEMORY=1). Usa menos
// cache e os fundos animados ficam mais leves (ver preload.js#lowMemory e
// components/AnimatedBackground.vue). Independente disso, o monitor de memória
// mais abaixo (startMemoryWatch) alivia quando a memória LIVRE acaba.
const os = require('os');
const TOTAL_RAM_MB = Math.round(os.totalmem() / 1048576);
const lowMemory = process.env.LJA_LOW_MEMORY === '1'
  || (process.env.LJA_LOW_MEMORY !== '0' && TOTAL_RAM_MB <= 8.5 * 1024);
ipcMain.on('app:low-memory', (e) => { e.returnValue = lowMemory; });

app.commandLine.appendSwitch('disk-cache-size', String((lowMemory ? 32 : 64) * 1024 * 1024));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('renderer-process-limit', '4');
// Navegador (ou outro programa) em primeiro plano: o Chromium rebaixava a
// prioridade das nossas janelas "de fundo" (e no Windows 11 as punha em modo
// de eficiência/EcoQoS) — projeção e retorno travavam enquanto o operador
// usava o Chrome. Com isto elas mantêm a prioridade normal o tempo todo.
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// ─────────────────────────────────────────────────────────────────────────────

let mainWindow    = null;
let outputWindow  = null;
let returnWindow  = null;
let loadingWindow = null;
let pipWindow     = null;
// Utilitários (relógio, cronômetro, sorteio, texto dinâmico) abertos em janela
// própria: uma janela por módulo, indexada pelo id do módulo (ver createUtilityWindow).
const utilityWindows = new Map();

// Espelha "popup_module" (ver relay de 'state-update' abaixo) — só pra saber,
// aqui no processo main, qual módulo está projetado agora. Necessário porque
// o ESC em módulos com iframe (ex. web_link, ver 'before-input-event' em
// createOutputWindow) não chega no listener de keydown do renderer quando o
// foco do teclado está dentro do iframe (conteúdo de outra origem não
// propaga eventos de teclado pro documento pai) — o processo main consegue
// interceptar antes disso, mas só deve agir para o módulo certo.
let currentPopupModule = null;

// Lembra se a projeção deve reabrir sozinha na próxima vez que o app for
// aberto (ver restauração em ipcMain.once('app:loaded')) — "" (só acontece
// quando o operador fecha a projeção de propósito, ver Popup.js#exit) marca
// que NÃO deve reabrir; um módulo real marca que deve, MAS só se a janela de
// saída estiver de fato aberta nesse momento (ver checagem abaixo) — ver
// createOutputWindow (Store.set('output_window_was_open', true) no
// ready-to-show) pra quando ela vira true de verdade. Chamado tanto por
// 'state-update' quanto por 'state-update-batch' (Media.maximize() — o
// fluxo mais comum, projetar uma música — manda popup_module dentro de um
// lote via setMultiple, não por um 'state-update' avulso; sem cobrir os
// dois canais aqui, o módulo nunca era lembrado pra restaurar nesse caso,
// que é o mais frequente na prática).
//
// A checagem de outputWindow aberta existe porque popup_module pode mudar
// SEM a janela de saída estar aberta — a própria Media.maximize() documenta
// que isso vira no-op nesse caso (ex.: o operador reabre a barra de áudio
// minimizada depois de já ter fechado a projeção). Sem essa checagem, esse
// no-op ainda gravava "deve reabrir" no Store, e a próxima abertura do app
// tentava restaurar uma projeção que nunca esteve de fato na tela.
function rememberPopupModuleForRestore(entry) {
  if (!entry || entry.param !== 'popup_module') return;
  currentPopupModule = entry.value || null;
  if (entry.value) {
    if (outputWindow && !outputWindow.isDestroyed()) {
      Store.set('output_window_was_open', true);
      Store.set('output_window_last_module', entry.value);
    }
  } else {
    Store.set('output_window_was_open', false);
  }
}

// ── Associação de arquivo .slja ("executar"/abrir com duplo clique) ─────────
// Guarda o caminho recebido até a janela principal existir E o renderer
// avisar que já carregou (ver ipcMain.once('app:loaded') mais abaixo) — um
// duplo clique no .slja pode chegar antes de qualquer uma das duas coisas
// (app recém-aberto pelo próprio arquivo).
let pendingSljaPath = null;

function extractSljaPath(argv) {
  for (const arg of argv) {
    if (typeof arg === 'string' && !arg.startsWith('-') && arg.toLowerCase().endsWith('.slja')) {
      return arg;
    }
  }
  return null;
}

function openSljaFile(filePath) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('open-slja-file', filePath);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    pendingSljaPath = filePath;
  }
}

// process.argv: [electron/exe, script.js (só em dev), ...args do usuário] —
// extractSljaPath já ignora os dois primeiros por não terminarem em .slja.
const initialSljaPath = extractSljaPath(process.argv);
if (initialSljaPath) pendingSljaPath = initialSljaPath;

// Em desenvolvimento (npm run electron:dev) usa uma pasta de dados própria:
// o lock de instância única e os dados são por userData, e o louvorja já usa
// a pasta padrão. O app instalado (empacotado) não é afetado.
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'louvorja-web-dev'));
}

// Previne múltiplas instâncias
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    // Duplo clique num .slja com o app já rodando: a instância nova (que vai
    // fechar sozinha) entrega o caminho aqui em vez de abrir uma segunda
    // janela — mesma ideia do WM_COPYDATA do LouvorJA em Delphi.
    const sljaPath = extractSljaPath(argv);
    if (sljaPath) openSljaFile(sljaPath);
  });
  // Antes do 'ready' (o Chromium ainda não abriu os caches de GPU)
  Store.init();
  wipeGpuCachesIfRequested();
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const FADE_DURATION_MS = 450;
// Tempo que a principal tem para enviar app:loaded depois de carregar a página
// (ver createLoadingWindow). Passou disso, revela mesmo sem o aviso.
const APP_LOADED_TIMEOUT_MS = 30000;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fadeOutAndClose(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('output-closing');
  // Avisa também a janela principal JÁ no início do fade: o vídeo/YouTube que
  // estava na projeção continua tocando no app (miniplayer), assumindo o som
  // enquanto a projeção esmaece, em vez de só depois que ela some.
  if (win === outputWindow && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('output-closing-main');
  }
  await sleep(FADE_DURATION_MS);
  if (!win.isDestroyed()) win.destroy();
}

// Fade-in nativo (setOpacity da janela, não transição CSS no conteúdo) pra
// abertura da projeção principal — espelha fadeOutAndClose acima (mesma
// duração, FADE_DURATION_MS) e o mesmo padrão de fade-in já usado na janela
// principal (ver opacity/step em ipcMain.once('app:loaded', ...) mais
// abaixo). Sem isso, outputWindow.show() fazia a projeção aparecer de golpe
// na tela toda em vez de suave, bem diferente do fechar (que já tinha
// fadeOutAndClose). Usa opacidade nativa em vez de depender de uma
// transição CSS no conteúdo: não entra em disputa com o timing de paint do
// Chromium (ready-to-show/show() já corre antes de qualquer transição CSS
// no conteúdo terminar de rodar). No Linux (setOpacity só funciona em X11,
// não Wayland) a chamada simplesmente não tem efeito -- mostra direto, sem
// regressão, só sem a suavidade extra.
function fadeInWindow(win, duration = FADE_DURATION_MS) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve(); return; }
    const stepMs = 16;
    const step = stepMs / duration;
    let opacity = 0;
    win.setOpacity(0);
    win.show();
    const tick = () => {
      if (win.isDestroyed()) { resolve(); return; }
      opacity = Math.min(1, opacity + step);
      win.setOpacity(opacity);
      if (opacity < 1) setTimeout(tick, stepMs);
      else resolve();
    };
    tick();
  });
}

// Fade-out nativo pra fechar a janela de loading -- ela não tem preload (ver
// createLoadingWindow), então não dá pra usar o canal IPC de
// fadeOutAndClose (que manda 'output-closing' pro conteúdo animar sozinho).
// Opacidade da JANELA em vez disso, mesma técnica de fadeInWindow acima.
// Sem isso, a loading sumia de golpe (destroy() direto) bem no meio do
// fade-in da janela principal, um corte seco no meio de uma transição que
// devia ser só suave.
function fadeOutWindow(win, duration = FADE_DURATION_MS) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve(); return; }
    const stepMs = 16;
    const step = stepMs / duration;
    let opacity = 1;
    const tick = () => {
      if (win.isDestroyed()) { resolve(); return; }
      opacity = Math.max(0, opacity - step);
      win.setOpacity(opacity);
      if (opacity > 0) {
        setTimeout(tick, stepMs);
      } else {
        if (!win.isDestroyed()) win.destroy();
        resolve();
      }
    };
    tick();
  });
}

function tryGC() {
  try { if (global.gc) global.gc(); } catch { /* */ }
}

// Registro de falhas em <userData>/logs/falhas.log — para descobrir por que uma
// janela ficou vazia (processo caiu, GPU caiu, travou...). Guarda ~200 KB.
function logCrash(msg) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'falhas.log');
    try { if (fs.statSync(file).size > 200 * 1024) fs.renameSync(file, file + '.old'); } catch (_) { /* novo */ }
    const mem = process.getSystemMemoryInfo?.() || {};
    fs.appendFileSync(file, `${new Date().toISOString()} v${app.getVersion()} livre=${Math.round((mem.free || 0) / 1024)}MB ${msg}${'\n'}`);
  } catch (_) { /* sem registro */ }
}

// Processo de renderização de uma janela secundária morreu (falta de memória
// depois de horas aberto, falha de GPU/iframe): sem isto a janela ficava em
// branco — projeção, retorno, PiP ou utilitário "perdiam tudo" até reabrir.
// Recarrega a mesma tela; ao subir ela avisa que está pronta e recebe o estado.
function reloadOnCrash(win, url, label) {
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[Main] Renderer da janela ${label} caiu:`, details.reason, details.exitCode);
    logCrash(`janela ${label}: renderer caiu (${details.reason}, código ${details.exitCode})`);
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    setTimeout(() => { if (!win.isDestroyed()) win.loadURL(url); }, 300);
  });
}

// Vigia de tela vazia: a página carregou mas o app (Vue) nunca montou — a
// janela fica só com a cor de fundo, para sempre. Acontece quando a rede do
// Windows muda (Wi-Fi caindo/voltando, VPN, cabo) bem na hora em que a janela
// carrega/recarrega: o Chromium cancela TODAS as requisições em andamento com
// net::ERR_NETWORK_CHANGED — no modo dev até as do servidor local (vuetify.js,
// store...), e aí o main.js não roda. Também cobre a página principal que nem
// chega a carregar (did-fail-load). Recarrega sozinho, com limite.
//
// Depois de montado, segue vigiando (a tela também "some" com o app já aberto,
// horas depois — sem nada no log). Recuperação em degraus:
//   1º redesenha  →  2º recarrega  →  3º limpa o cache e recarrega
// opts.strict: a janela nunca pode ficar sem nada visível (principal e
//   utilitários). Projeção/retorno/PiP ficam pretos de propósito, então
//   nelas só conta "o app desmontou".
// opts.capture: confere também a imagem real da janela (pega o caso em que o
//   DOM está lá mas o compositor/GPU não desenha). Esse sinal só redesenha —
//   nunca recarrega, porque recarregar a principal pararia a música tocando.

// Script rodado na página: 'unmounted' (Vue sumiu), 'empty' (nada visível
// nos pontos de amostra) ou 'ok'.
const BLANK_PROBE = `(() => {
  const app = document.querySelector('#app');
  if (!window.__ljaMounted && !(app && app.childElementCount)) return 'unmounted';
  if (app && !app.childElementCount) return 'unmounted';
  if (!__STRICT__) return 'ok';
  const W = innerWidth, H = innerHeight;
  if (!W || !H || document.hidden) return 'ok';
  const pts = [[.5,.5],[.2,.3],[.8,.3],[.2,.75],[.8,.75],[.5,.03],[.03,.5]];
  // Só vale conteúdo do app ou um diálogo aberto: o Vuetify põe camadas de
  // tela inteira fora do #app (fundo, contêiner de overlays) que "cobrem" a
  // tela mesmo com o app sumido.
  const counts = (el) => (app && app.contains(el) && el !== app) || !!el.closest('.v-overlay--active .v-overlay__content');
  for (const [x, y] of pts) {
    for (const el of document.elementsFromPoint(W * x, H * y)) {
      if (!counts(el)) continue;
      let visible = true;
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) { visible = false; break; }
      }
      if (visible) return 'ok';
    }
  }
  return 'empty';
})()`;

// Imagem da janela de uma cor só (tudo preto/branco do fundo)? null = não deu
// para saber (minimizada, oculta, captura vazia).
async function isWindowImageUniform(win) {
  try {
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null;
    const img = await win.webContents.capturePage();
    if (!img || img.isEmpty()) return null;
    const small = img.resize({ width: 64, quality: 'good' });
    const { width, height } = small.getSize();
    const px = small.toBitmap();
    if (!width || !height || px.length < 4) return null;
    const [b0, g0, r0] = [px[0], px[1], px[2]];
    let diff = 0;
    const total = width * height;
    for (let i = 0; i < px.length; i += 4) {
      if (Math.abs(px[i] - b0) > 10 || Math.abs(px[i + 1] - g0) > 10 || Math.abs(px[i + 2] - r0) > 10) diff++;
    }
    return diff / total < 0.005;
  } catch (_) { return null; }
}

// Limpa o cache que pode estar corrompido (HTTP, scripts compilados, shaders,
// service worker). NÃO mexe em localStorage/IndexedDB: lá ficam as
// configurações e a liturgia do usuário. Os caches de GPU em disco só podem
// ser apagados com o app fechado — marca para a próxima abertura.
let lastCacheWipe = 0;
async function clearAppCache(why) {
  const now = Date.now();
  if (now - lastCacheWipe < 60000) return; // várias janelas pedindo juntas
  lastCacheWipe = now;
  logCrash(`limpando cache do app (${why})`);
  const ses = session.defaultSession;
  try { await ses.clearCache(); } catch (_) { /* */ }
  try { await ses.clearCodeCaches({}); } catch (_) { /* */ }
  try { await ses.clearStorageData({ storages: ['cachestorage', 'serviceworkers', 'shadercache'] }); } catch (_) { /* */ }
  try { Store.set('wipe_gpu_cache_on_start', true); } catch (_) { /* */ }
}

// Pedido de limpeza feito na sessão anterior: apaga os caches de GPU/código
// antes de o Chromium abri-los (precisa rodar antes do app 'ready').
function wipeGpuCachesIfRequested() {
  try {
    if (!Store.get('wipe_gpu_cache_on_start', false)) return;
    const ud = app.getPath('userData');
    for (const d of ['GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Code Cache']) {
      try { fs.rmSync(path.join(ud, d), { recursive: true, force: true }); } catch (_) { /* em uso: segue */ }
    }
    Store.set('wipe_gpu_cache_on_start', false);
    logCrash('caches de GPU/código apagados na abertura (pedido da sessão anterior)');
  } catch (_) { /* */ }
}

function watchBlankPage(win, url, label, opts = {}) {
  const strict = !!opts.strict;
  const attempts = [];
  let timer = null;
  let liveTimer = null;
  let lastReloadAt = 0;
  let reloadsSinceHealthy = 0;
  const canRetry = () => {
    const now = Date.now();
    while (attempts.length && now - attempts[0] > 5 * 60 * 1000) attempts.shift();
    if (attempts.length >= 4) return false;
    attempts.push(now);
    return true;
  };
  const reload = async (why, delay) => {
    clearTimeout(timer);
    if (win.isDestroyed()) return;
    if (!canRetry()) { logCrash(`janela ${label}: ${why} — desisti de recarregar (muitas tentativas)`); return; }
    // Recarregar uma vez não resolveu (ou é a 2ª vez em pouco tempo): o
    // problema provavelmente está no cache — limpa antes de recarregar.
    const recent = Date.now() - lastReloadAt < 3 * 60 * 1000;
    if (reloadsSinceHealthy >= 1 || recent) {
      await clearAppCache(`janela ${label}: ${why}`);
    }
    reloadsSinceHealthy++;
    lastReloadAt = Date.now();
    logCrash(`janela ${label}: ${why} — recarregando`);
    timer = setTimeout(() => { if (!win.isDestroyed()) win.loadURL(url); }, delay);
  };
  const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);
  const probe = () => withTimeout(
    win.webContents.executeJavaScript(BLANK_PROBE.replace('__STRICT__', String(strict)), true).catch(() => 'ok'),
    5000, 'ok', // travada/recarregando: quem cuida é 'unresponsive'/'render-process-gone'
  );
  const isMounted = async () => (await probe()) !== 'unmounted';

  // ── Vigia contínuo (depois que o app montou) ──
  let busy = false;
  let badStreak = 0;
  let paintStreak = 0;
  const liveCheck = async () => {
    if (busy || win.isDestroyed()) return;
    if (!win.isVisible() || win.isMinimized()) { badStreak = 0; paintStreak = 0; return; }
    busy = true;
    try {
      const state = await probe();
      if (state !== 'ok') {
        badStreak++;
        if (badStreak === 2) {
          // 1º degrau: pode ser só o compositor sem redesenhar
          logCrash(`janela ${label}: tela sumiu (${state === 'unmounted' ? 'app desmontou' : 'nada visível'}) — redesenhando`);
          nudgeRepaint(win);
        } else if (badStreak >= 3) {
          badStreak = 0;
          reload(`tela continua vazia (${state})`, 300);
        }
        return;
      }
      badStreak = 0;
      if (opts.capture) {
        const uniform = await isWindowImageUniform(win);
        if (uniform) {
          paintStreak++;
          if (paintStreak === 2 || paintStreak % 6 === 0) {
            logCrash(`janela ${label}: imagem da janela vazia com o app montado — redesenhando`);
            nudgeRepaint(win);
          }
        } else if (uniform === false) {
          paintStreak = 0;
          reloadsSinceHealthy = 0; // voltou ao normal: zera os degraus
        }
      } else {
        reloadsSinceHealthy = 0;
      }
    } finally { busy = false; }
  };
  const startLive = () => {
    clearInterval(liveTimer);
    badStreak = 0; paintStreak = 0;
    liveTimer = setInterval(liveCheck, Number(process.env.LJA_BLANK_CHECK_MS) || 20000);
    liveTimer.unref?.();
  };
  win.on('closed', () => { clearInterval(liveTimer); clearTimeout(timer); });

  win.webContents.on('did-finish-load', () => {
    clearTimeout(timer);
    clearInterval(liveTimer);
    const check = async (left) => {
      if (win.isDestroyed()) return;
      if (await isMounted()) { startLive(); return; }
      if (left > 0) { timer = setTimeout(() => check(left - 1), 8000); return; }
      reload('app não montou (tela vazia)', 300);
    };
    // 12 s + mais 8 s de folga (PC lento montando os módulos) antes de agir
    timer = setTimeout(() => check(1), 12000);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ERR_ABORTED: navegação trocada por outra */) return;
    clearInterval(liveTimer);
    reload(`falha ao carregar (${desc || code})`, 1500);
  });
}

function getAppUrl(hash = '') {
  if (isDev) return `${DEV_URL}/${hash}`;
  return `file://${path.join(__dirname, '../dist/index.html')}${hash}`;
}

// ── Janela de loading ─────────────────────────────────────────────────────────
function createLoadingWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
  const w = 460, h = 280;

  loadingWindow = new BrowserWindow({
    width: w,
    height: h,
    x: Math.floor((sw - w) / 2),
    y: Math.floor((sh - h) / 2),
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    frame: false,
    skipTaskbar: true,
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'loading-preload.js'),
    },
    // Visível desde o início: a janela escondida deixava as animações do splash
    // rodarem por baixo dos panos (o texto aparecia pronto e parado). Janela
    // transparente não mostra nada antes da primeira pintura, então não há flash.
    show: true,
  });

  // Em dev o arquivo fica no public da interface Electron (electron-renderer/),
  // não no public do web (raiz). Em produção o Vite copia para dist/.
  const loadingPath = isDev
    ? path.join(__dirname, '../electron-renderer/public/loading.html')
    : path.join(__dirname, '../dist/loading.html');

  // Igual ao LouvorJA Delphi original: abrir um .slja (duplo clique/"Abrir
  // com") mostra "Abrindo arquivo" no splash em vez do "Carregando" genérico
  // — pendingSljaPath já foi resolvido de process.argv antes daqui (ver
  // extractSljaPath, no topo do arquivo), então dá pra decidir de cara, sem
  // esperar a janela principal abrir pra só então saber que tem um arquivo
  // pendente.
  loadingWindow.loadFile(loadingPath, { query: { mode: pendingSljaPath ? 'open-file' : 'app' } });
  // O sinal de "janela visível" pode sair antes de a página registrar o listener
  // (ready-to-show corre em paralelo com o carregamento do HTML) e se perder --
  // aí a animação fica pausada e a tela some. Reenvia quando o documento termina
  // de carregar, se a janela já estiver visível nesse momento.
  loadingWindow.webContents.once('did-finish-load', () => {
    if (loadingWindow && !loadingWindow.isDestroyed() && loadingWindow.isVisible()) {
      loadingWindow.webContents.send('loading-window-shown');
    }
  });

  loadingWindow.once('ready-to-show', () => {
    if (loadingWindow && !loadingWindow.isDestroyed()) {
      loadingWindow.show();
      // Avisa o HTML que a janela apareceu DE VERDADE pro usuário -- as
      // animações CSS lá ficam pausadas (ver loading.html) até receberem
      // esse sinal, em vez de começarem a contar desde o carregamento da
      // página (que roda escondida, com show:false, e pode levar um tempo
      // variável até aqui num boot mais lento). Ver electron/loading-preload.js.
      loadingWindow.webContents.send('loading-window-shown');
    }

    // Registra handlers IPC ANTES de createMainWindow para eliminar a janela de
    // corrida onde o renderer envia app:loaded antes do handler estar registrado.
    registerIpcHandlers();

    // Loading visível — agora inicia o carregamento da janela principal
    createMainWindow();
    setupIpc(mainWindow);
    createMenu(mainWindow, isDev);
    Updater.setMainWindow(mainWindow);
    try {
      createTray(mainWindow);
    } catch (e) {
      console.warn('[Main] Tray indisponível:', e.message);
    }

    // Segurança: se app:loaded nunca chegar (falha silenciosa no renderer),
    // revela a janela principal pelo mesmo caminho normal (fade-in + fecha a
    // loading). O prazo começa só quando a página principal terminou de
    // carregar -- antes disso o renderer nem tem como enviar app:loaded, e um
    // prazo fixo desde a loading (15s) estourava em boots lentos (dev, PC
    // fraco), fechava a loading com a principal ainda invisível.
    const revealWithoutAck = () => {
      if (!loadingWindow || loadingWindow.isDestroyed()) return;
      console.warn('[Main] app:loaded não recebido — revelando a janela principal mesmo assim');
      ipcMain.emit('app:loaded');
    };
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(revealWithoutAck, APP_LOADED_TIMEOUT_MS);
    });
    mainWindow.webContents.once('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => {
      if (isMainFrame) revealWithoutAck();
    });
  });

  loadingWindow.once('closed', () => { loadingWindow = null; });
}

// ── Janela principal ──────────────────────────────────────────────────────────
function createMainWindow() {
  const saved = Store.get('windowState', {});
  const firstLaunch = !saved.width;
  const primary = screen.getPrimaryDisplay();
  const { width: screenW, height: screenH } = primary.workAreaSize;

  // Lê o tema salvo para definir backgroundColor antes do Vue montar
  const DARK_THEME_NAMES = new Set([
    'dark', 'dark-blue', 'dark-darkblue', 'dark-navy',
    'dark-green', 'dark-orange', 'dark-purple', 'dark-pink', 'ocean-blue',
  ]);
  const userData = Store.get('user_data', {});
  const savedTheme = (userData && userData.theme) || '';
  const windowBgColor = DARK_THEME_NAMES.has(savedTheme) ? '#121212' : '#FAFAFA';

  mainWindow = new BrowserWindow({
    width: saved.width || screenW,
    height: saved.height || screenH,
    x: saved.x,
    y: saved.y,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: windowBgColor,
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      devTools: isDev,
      spellcheck: false,
      backgroundThrottling: true,
    },
    show: false,
  });

  mainWindow.loadURL(getAppUrl());
  watchBlankPage(mainWindow, getAppUrl(), 'principal', { strict: true, capture: true });
  // Título fixo: em dev o Electron trocava pelo nome do binário na barra de tarefas.
  mainWindow.setTitle('Louvor JA');
  mainWindow.webContents.on('page-title-updated', (e) => e.preventDefault());

  // Processo de renderização morreu (ex.: falta de memória depois de muito tempo
  // aberto): sem isto a janela ficava em branco/preta, com a cor de fundo do tema,
  // até o operador fechar o app. Recarrega a página principal no lugar.
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[Main] Renderer caiu:', details.reason, details.exitCode);
    logCrash(`janela principal: renderer caiu (${details.reason}, código ${details.exitCode})`);
    if (details.reason === 'clean-exit' || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.loadURL(getAppUrl());
  });
  mainWindow.webContents.on('unresponsive', () => {
    console.warn('[Main] Janela principal não responde');
    logCrash('janela principal: não responde');
  });
  mainWindow.webContents.on('responsive', () => logCrash('janela principal: voltou a responder'));
  // Ao voltar de minimizada/escondida ou receber o foco: redesenha. A janela
  // às vezes voltava com um quadro antigo/em branco (compositor da GPU) e só
  // "aparecia" quando o operador mexia em algo.
  for (const ev of ['restore', 'show', 'focus']) {
    mainWindow.on(ev, () => nudgeRepaint(mainWindow));
  }

  mainWindow.once('ready-to-show', () => {
    // setOpacity(0) ANTES do maximize: o maximize() chama show() internamente,
    // então a janela precisa estar invisível antes de ser exibida
    mainWindow.setOpacity(0);
    if (saved.maximized || firstLaunch) mainWindow.maximize();
    if (isDev) mainWindow.webContents.openDevTools();
    mainWindow.show();
  });

  const saveState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const b = mainWindow.getBounds();
    Store.set('windowState', { ...b, maximized: mainWindow.isMaximized() });
  };
  mainWindow.on('resize', saveState);
  mainWindow.on('move', saveState);
  mainWindow.on('maximize',   () => Store.set('windowState.maximized', true));
  mainWindow.on('unmaximize', () => Store.set('windowState.maximized', false));

  mainWindow.on('minimize', () => {
    mainWindow.webContents.setBackgroundThrottling(true);
    tryGC();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    // Usa destroy() para garantir fechamento mesmo em fullscreen/alwaysOnTop
    if (outputWindow && !outputWindow.isDestroyed()) outputWindow.destroy();
    if (returnWindow && !returnWindow.isDestroyed()) returnWindow.destroy();
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.destroy();
    tryGC();
  });
}

// ── Utilitários em janela própria ───────────────────────────────────────────
// Relógio, cronômetro, sorteio e texto dinâmico abrem numa janela comum (com
// moldura e tamanho ajustável), separada da projeção. Usa a mesma rota de popup
// do módulo (#/popup?module=<id>&window=1), mas NÃO é transparente: a janela
// tem fundo próprio. O estado chega pelas mesmas atualizações da projeção
// (ver 'state-update' e 'state-update-batch' em registerIpcHandlers).
function createUtilityWindow(moduleId) {
  const existing = utilityWindows.get(moduleId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }

  const win = new BrowserWindow({
    width: 960,
    height: 600,
    minWidth: 480,
    minHeight: 320,
    title: 'LouvorJA',
    autoHideMenuBar: true,
    backgroundColor: '#121212',
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      spellcheck: false,
      backgroundThrottling: false,
    },
    show: false,
  });

  win.loadURL(getAppUrl(`#/popup?module=${encodeURIComponent(moduleId)}&window=1`));
  reloadOnCrash(win, getAppUrl(`#/popup?module=${encodeURIComponent(moduleId)}&window=1`), `utilitário ${moduleId}`);
  watchBlankPage(win, getAppUrl(`#/popup?module=${encodeURIComponent(moduleId)}&window=1`), `utilitário ${moduleId}`, { strict: true });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => utilityWindows.delete(moduleId));
  utilityWindows.set(moduleId, win);
  return win;
}

function liveUtilityWindows() {
  return [...utilityWindows.values()].filter((w) => !w.isDestroyed());
}

// Repinta uma janela transparente algumas vezes ao longo de ~300ms. Motivo:
// criar uma janela em camadas (transparent+alwaysOnTop) nova pode fazer OUTRA
// janela transparente já aberta perder a composição de alpha no Windows e
// renderizar em preto sólido até o próximo repaint (ver comentários em
// createOutputWindow/createReturnWindow) — mas esse "furo" do DWM acontece de
// forma assíncrona, um pouco DEPOIS que a nova janela é de fato apresentada,
// não no instante do show()/ready-to-show. Uma única chamada de invalidate()
// imediata corre o risco de rodar ANTES do glitch acontecer e não ter efeito
// nenhum — foi o que deixava a saída principal "preta" (parecendo encerrada)
// ao abrir o retorno. Repetir cobre essa janela de tempo sem depender do
// usuário mexer na janela pra forçar um repaint real.
function nudgeRepaint(win) {
  for (const delay of [0, 60, 150, 300]) {
    setTimeout(() => {
      if (win && !win.isDestroyed()) win.webContents.invalidate();
    }, delay);
  }
}

// Reforça x/y/width/height (e fullscreen, se aplicável) logo após show() e
// continua reagindo a qualquer 'move' subsequente por mais alguns segundos.
// Só necessário no Linux: window managers (GNOME/Mutter em especial) tratam
// a posição pedida na criação como mera sugestão e aplicam o próprio
// algoritmo de posicionamento no primeiro map da janela — o que sobrescreve
// o setBounds() já feito no 'ready-to-show' (que roda ANTES do show(), logo
// antes do WM assumir o controle) e faz a janela reaparecer no monitor
// primário mesmo quando x/y apontavam pro monitor externo certo. Um conjunto
// fixo de retries por tempo não é suficiente porque o WM pode reposicionar
// em qualquer instante (não num delay previsível) — por isso também
// escutamos 'move' e reforçamos de novo sempre que o próprio WM tentar
// mudar a posição, não só em horários fixos. A checagem de bounds atuais
// evita loop: só chama setBounds() de novo quando a posição realmente
// divergiu do alvo (senão nosso próprio setBounds() re-disparando 'move'
// entraria em ciclo). No Windows/macOS esse reforço pós-show não é
// necessário (o bounds do ready-to-show já é suficiente), por isso restrito
// a linux.
function nudgeBounds(win, bounds, fullscreen) {
  if (process.platform !== 'linux') return;

  const matchesTarget = () => {
    if (!win || win.isDestroyed()) return true;
    const b = win.getBounds();
    return b.x === bounds.x && b.y === bounds.y && b.width === bounds.width && b.height === bounds.height;
  };
  const reassert = () => {
    if (!win || win.isDestroyed() || matchesTarget()) return;
    win.setBounds(bounds);
    if (fullscreen) win.setFullScreen(true);
  };

  for (const delay of [50, 150, 300, 600, 1000, 1500]) {
    setTimeout(reassert, delay);
  }

  win.on('move', reassert);
  setTimeout(() => {
    if (win && !win.isDestroyed()) win.removeListener('move', reassert);
  }, 2000);
}

// Acha o monitor salvo entre os atualmente conectados. `display.id` (gerado
// pelo Windows) não é garantidamente estável entre reinícios/reconexões — um
// projetor atrás de switch HDMI/KVM, ou que ainda está "acordando" (handshake
// EDID) no exato momento em que o Electron enumera os monitores no boot, pode
// reaparecer com um id diferente do salvo. Isso fazia a saída silenciosamente
// "esquecer" o monitor escolhido e cair pro monitor principal logo na abertura.
// Por isso, além do id, guardamos os `bounds` (posição+tamanho) do monitor
// escolhido e usamos como segundo critério de correspondência: mesma posição e
// resolução é um sinal forte de que é fisicamente o mesmo monitor, mesmo com
// id novo.
function findSavedDisplay(allDisplays, savedId, savedBounds) {
  let target = savedId ? allDisplays.find((d) => d.id === savedId) : null;
  if (target) return target;

  if (savedBounds) {
    target = allDisplays.find(
      (d) =>
        d.bounds.x === savedBounds.x &&
        d.bounds.y === savedBounds.y &&
        d.bounds.width === savedBounds.width &&
        d.bounds.height === savedBounds.height
    );
  }
  return target || null;
}

// Espera um pouco o Windows terminar de enumerar os monitores antes de
// decidir se restaura a janela de saída/retorno no monitor salvo -- sem
// isso, se o monitor estendido for conectado/ligado alguns instantes DEPOIS
// do boot do app (comum: liga o PC, abre o LouvorJA, só depois liga o
// monitor/projetor), o app via só o primário nesse instante exato, não
// reconhecia o monitor salvo, e a restauração automática do boot não
// recebia tempo nenhum pra "esperar" o monitor aparecer. Tenta de novo por
// até ~1.6s (4 tentativas, 400ms) antes de desistir -- só usado no boot
// automático (ver ipcMain.once('app:loaded', ...) abaixo); NÃO mexe no
// fallback de resolveOutputDisplay usado por aberturas manuais (clicar
// "Projetar"), que deve continuar imediato.
async function waitForRecognizedDisplay(savedId, savedBounds, { retries = 4, intervalMs = 400 } = {}) {
  if (!savedId && !savedBounds) return null; // nada salvo pra reconhecer -- não adianta esperar
  for (let i = 0; i < retries; i++) {
    const found = findSavedDisplay(screen.getAllDisplays(), savedId, savedBounds);
    if (found) return found;
    if (i < retries - 1) await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

// Entre os monitores não-primários, prefere o maior (em pixels) — motivo:
// quando o monitor salvo não é encontrado (ver findSavedDisplay), o fallback
// antigo pegava só "o primeiro externo" na ordem em que o Windows os lista,
// que não tem relação nenhuma com qual é o de fato usado para projeção. Numa
// sala com mais de um monitor externo (ex.: um monitor comum de operador +
// um monitor/projetor wide de tela grande), a tela grande quase sempre é a
// destinada à projeção — então é a escolha mais segura na ausência de outra
// informação.
function largestExternalDisplay(allDisplays, primary) {
  const externals = allDisplays.filter((d) => d.id !== primary.id);
  if (!externals.length) return null;
  return externals.reduce((best, d) =>
    d.bounds.width * d.bounds.height > best.bounds.width * best.bounds.height ? d : best
  );
}

// Resolve qual monitor usar para a janela de saída: o salvo no Store (por id,
// com fallback por bounds — ver findSavedDisplay) se ainda existir, senão o
// maior monitor externo conectado, senão o primário. Extraído para ser
// reaproveitado tanto na abertura (createOutputWindow) quanto ao reagir a
// mudanças de monitores com a janela já aberta (ver reconcileDisplays()).
function resolveOutputDisplay(displayId) {
  const allDisplays = screen.getAllDisplays();
  const primary     = screen.getPrimaryDisplay();

  const targetId     = displayId || Store.get('output_display_id');
  const savedBounds  = displayId ? null : Store.get('output_display_bounds');

  let target = findSavedDisplay(allDisplays, targetId, savedBounds);
  let usedFallback = false;
  if (!target) {
    usedFallback = true;
    if (targetId) {
      console.warn(`[Display] Monitor de saída salvo (id ${targetId}) não encontrado — usando fallback.`);
      sendToRenderer('output-display-not-found', { savedId: targetId, kind: 'output' });
    }
    target = largestExternalDisplay(allDisplays, primary) || primary;
  }

  // Grava o monitor escolhido (explícito) OU reconhecido como o mesmo salvo
  // (por id/bounds) — é essa memória que o boot usa pra "reconhecer" o mesmo
  // arranjo de monitores da vez anterior (ver ipcMain.once('app:loaded')) e
  // decidir se restaura a projeção sozinho. NUNCA grava quando caiu no
  // fallback (maior externo/primário) por não achar a salva — gravar aí
  // sobrescrevia a memória do monitor externo com o primário sempre que a
  // saída abria com só o monitor principal conectado, e mesmo depois do
  // externo voltar o boot seguinte "reconhecia" o primário (que está sempre
  // presente) em vez de continuar tentando achar o externo de novo — era
  // isso que fazia a projeção ficar presa cobrindo a tela do operador.
  if (!usedFallback) {
    Store.set('output_display_id', target.id);
    Store.set('output_display_bounds', target.bounds);
  }

  return { target, isExternal: target.id !== primary.id };
}

// ── Sem segundo monitor: não projeta ──────────────────────────────────────────
// Com um só monitor, a saída (sem moldura, sempre no topo) e o retorno
// (fullscreen) abriam por cima da tela do operador e cobriam o sistema todo —
// parecia que o computador tinha travado. Agora, sem um segundo monitor, essas
// janelas não abrem (e, se o monitor cair com elas abertas, ficam escondidas
// até ele voltar). Em dev continua permitido pra testar num monitor só;
// LJA_BLOCK_SINGLE_SCREEN=1 força o bloqueio em dev e
// LJA_ALLOW_SINGLE_SCREEN=1 libera no app instalado.
function singleScreen() {
  if (process.env.LJA_ALLOW_SINGLE_SCREEN === '1') return false;
  if (isDev && process.env.LJA_BLOCK_SINGLE_SCREEN !== '1') return false;
  try { return screen.getAllDisplays().length < 2; } catch (_) { return false; }
}

function notifyNoMonitor(kind, reason) {
  sendToRenderer('projection-no-monitor', { kind, reason });
}

// ── Janela de saída (apresentação) ────────────────────────────────────────────
// ── Projeção fora do "Peek" do Windows ─────────────────────────────────────
// Passar o mouse sobre as miniaturas da barra de tarefas (janelas
// minimizadas) ativa o Aero Peek, que esconde TODAS as outras janelas — a
// projeção sumia do telão enquanto o operador passava o mouse. O atributo DWM
// DWMWA_EXCLUDED_FROM_PEEK (12) deixa a janela sempre visível durante o Peek
// e DWMWA_DISALLOW_PEEK (11) impede a miniatura da própria projeção de
// esconder as demais. Electron não expõe isso; chama a API via PowerShell
// (uma vez por janela criada, sem bloquear nada).
function excludeFromPeek(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    const buf = win.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
    const script =
      'Add-Type -TypeDefinition \'using System;using System.Runtime.InteropServices;' +
      'public static class LjaDwm{[DllImport("dwmapi.dll")]public static extern int DwmSetWindowAttribute(IntPtr h,int a,ref int v,int s);}\';' +
      `$h=[IntPtr]::new([Int64]${hwnd});$v=1;` +
      '[void][LjaDwm]::DwmSetWindowAttribute($h,12,[ref]$v,4);[void][LjaDwm]::DwmSetWindowAttribute($h,11,[ref]$v,4)';
    require('child_process').execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 20000 },
      (err) => { if (err) console.warn('[peek] não foi possível excluir do Peek:', err.message); });
  } catch (e) {
    console.warn('[peek]', e.message);
  }
}

function createOutputWindow(moduleId, displayId) {
  if (outputWindow && !outputWindow.isDestroyed()) {
    if (singleScreen()) { notifyNoMonitor('output', 'open'); return outputWindow; }
    if (!outputWindow.isVisible()) outputWindow.showInactive();
    outputWindow.focus();
    if (moduleId) outputWindow.webContents.send('set-module', moduleId);
    return outputWindow;
  }

  if (singleScreen()) {
    notifyNoMonitor('output', 'open');
    // Desfaz o estado de "projetando" que o renderer já marcou ao clicar
    sendToRenderer('output-window-closed');
    return null;
  }

  const { target, isExternal } = resolveOutputDisplay(displayId);
  const { x, y, width, height } = target.bounds;

  outputWindow = new BrowserWindow({
    x, y, width, height,
    frame: false,
    fullscreen: isExternal,
    // Sem isso, mesmo sem frame visível o Windows ainda deixa arrastar as
    // bordas invisíveis pra redimensionar e a janela inteira pra mover — a
    // saída tem que ficar travada exatamente no tamanho/posição do monitor
    // escolhido, nunca ajustável pelo usuário.
    resizable: false,
    movable: false,
    alwaysOnTop: !isDev,
    transparent: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      spellcheck: false,
      backgroundThrottling: false,
    },
    show: false,
  });

  // ESC com o link (web_link) projetado: se o foco do teclado estiver dentro
  // do iframe (ex.: cliques nos controles do player do YouTube), o keydown
  // não propaga pro documento pai — o listener de ESC do renderer nunca
  // dispara nesse caso. 'before-input-event' intercepta a tecla antes da
  // Chromium decidir pra qual frame entregar, então funciona independente
  // de qual frame está com o foco. Só age pro web_link — outros módulos já
  // têm seu próprio tratamento de ESC no renderer (ver views/Popup.vue e
  // video_player/interface/Popup.vue) e não precisam dessa via alternativa.
  outputWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && currentPopupModule === 'web_link') {
      fadeOutAndClose(outputWindow);
    }
  });

  const hash = moduleId ? `#/popup?module=${moduleId}` : '#/popup';
  outputWindow.loadURL(getAppUrl(hash));
  reloadOnCrash(outputWindow, getAppUrl(hash), 'de projeção');
  watchBlankPage(outputWindow, getAppUrl(hash), 'de projeção');

  outputWindow.once('ready-to-show', () => {
    excludeFromPeek(outputWindow);
    // Reforça bounds (+ fullscreen quando externo) antes de exibir — mesmo
    // motivo do createReturnWindow logo abaixo: em alguns casos no Windows a
    // opção do construtor não é suficiente sozinha e sobra uma faixa do
    // monitor descoberta, ou o usuário consegue "descolar" a janela do
    // tamanho certo antes desse reforço rodar.
    outputWindow.setBounds({ x, y, width, height });
    if (isExternal) outputWindow.setFullScreen(true);
    outputWindow.setResizable(false);
    outputWindow.setMovable(false);
    fadeInWindow(outputWindow);
    // Marca "deve reabrir sozinho da próxima vez" (ver restauração em
    // ipcMain.once('app:loaded')) só agora, que a janela de saída de fato
    // abriu — ver comentário em rememberPopupModuleForRestore sobre por que
    // isso não pode vir só de popup_module mudar. NÃO espelhar isso no
    // 'closed' abaixo: o cascade-destroy de mainWindow.on('closed') também
    // passa por ali ao encerrar o app inteiro, e apagar a flag nesse
    // momento destruiria a própria restauração que ela existe pra viabilizar.
    Store.set('output_window_was_open', true);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('output-window-opened');
    }
    // Mesmo nudge de repaint do lado do retorno (ver createReturnWindow) —
    // cobre o caso inverso: abrir a saída principal com o retorno já aberto.
    nudgeRepaint(returnWindow);
    // O painel do operador (mainWindow) não é transparente, então não sofre
    // o MESMO bug (perda de alpha do DWM) que output/return — mas criar essa
    // janela alwaysOnTop nova ainda perturba o compositor de GPU compartilhado
    // por todo processo, podendo deixar uma área do conteúdo do painel (ex.:
    // o fundo colorido atrás do logo em views/Main.vue) presa num frame
    // antigo/em branco até o próximo repaint. Mesmo nudge, agora também nela.
    nudgeRepaint(mainWindow);
    // Linux: reforça bounds pós-show (ver nudgeBounds) — sem isso o WM
    // (GNOME/Mutter em especial) reposiciona a janela pro monitor primário
    // logo após o show(), fazendo a saída nunca projetar de fato no monitor
    // externo escolhido.
    nudgeBounds(outputWindow, { x, y, width, height }, isExternal);
  });

  outputWindow.on('closed', () => {
    outputWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('output-window-closed');
    }
    tryGC();
  });

  return outputWindow;
}

// Mesmo papel de resolveOutputDisplay() (mesmo fallback por bounds — ver
// findSavedDisplay E mesma preferência por monitor externo no fallback
// final, senão primário) — sem isso, a primeira vez que o operador clica
// em "Ativar Retorno" (ReturnScreen.vue) sem nunca ter escolhido o monitor
// no seletor caía direto pro monitor primário, cobrindo a tela do próprio
// operador com uma janela fullscreen sem moldura, mesmo havendo um monitor
// externo conectado.
function resolveReturnDisplay(displayId) {
  const allDisplays = screen.getAllDisplays();
  const primary     = screen.getPrimaryDisplay();

  const targetId    = displayId || Store.get('return_display_id');
  const savedBounds = displayId ? null : Store.get('return_display_bounds');

  let target = findSavedDisplay(allDisplays, targetId, savedBounds);
  let usedFallback = false;
  if (!target) {
    usedFallback = true;
    if (targetId) {
      console.warn(`[Display] Monitor de retorno salvo (id ${targetId}) não encontrado — usando fallback.`);
      sendToRenderer('output-display-not-found', { savedId: targetId, kind: 'return' });
    }
    target = largestExternalDisplay(allDisplays, primary) || primary;
  }

  // Grava só quando é escolha explícita ou reconhecida como a mesma salva —
  // nunca no fallback (mesmo motivo de resolveOutputDisplay, ver comentário
  // lá): gravar aí destruiria a memória do monitor externo assim que a
  // janela de retorno abrisse com ele desconectado.
  if (!usedFallback) {
    Store.set('return_display_id', target.id);
    Store.set('return_display_bounds', target.bounds);
  }

  return { target };
}

// Fecha o retorno junto com a projeção principal: mesmo fade do return:close, e
// marca que não deve reabrir sozinho no próximo boot (só o fechamento da saída
// faz isso; o return:close continua sendo o comando explícito do operador).
async function closeReturnWithOutput() {
  if (returnWindow && !returnWindow.isDestroyed()) {
    returnWindow.webContents.send('return-closing');
    await sleep(FADE_DURATION_MS);
    if (returnWindow && !returnWindow.isDestroyed()) returnWindow.destroy();
  }
  Store.set('return_window_was_open', false);
}

// ── Janela de retorno (monitor de palco) ──────────────────────────────────────
function createReturnWindow(displayId) {
  if (returnWindow && !returnWindow.isDestroyed()) {
    if (singleScreen()) { notifyNoMonitor('return', 'open'); return returnWindow; }
    if (!returnWindow.isVisible()) returnWindow.showInactive();
    returnWindow.focus();
    return returnWindow;
  }

  if (singleScreen()) {
    notifyNoMonitor('return', 'open');
    sendToRenderer('return-window-closed');
    return null;
  }

  const { target } = resolveReturnDisplay(displayId);
  const { x, y, width, height } = target.bounds;

  returnWindow = new BrowserWindow({
    x, y, width, height,
    frame: false,
    closable: false,
    // Sempre fullscreen (não só em monitor externo) — a janela precisa
    // preencher o monitor por completo em qualquer configuração; sem isso,
    // no Windows a borda de resize invisível do frame frameless deixava uma
    // faixa sem cobrir a tela (o usuário conseguia até arrastar pra redimensionar).
    fullscreen: true,
    // Sem alwaysOnTop (ao contrário da saída principal, ver createOutputWindow)
    // — o monitor de retorno às vezes também precisa exibir outra coisa por
    // cima (ex.: o operador arrasta outra janela/app pro mesmo monitor), e com
    // alwaysOnTop=true essa outra janela nunca conseguia ficar na frente,
    // mesmo focada. Sem isso, a ordenação normal do SO se aplica — clicar
    // "Ativar retorno" de novo (ver createReturnWindow acima, early-return com
    // focus()) traz o retorno de volta pra frente quando o operador quiser.
    alwaysOnTop: false,
    // Transparente (igual à janela de saída) — sem isso, antes de qualquer
    // música tocar (visible=false em ReturnScreen.vue) a janela mostrava o
    // fundo escuro padrão do tema em vez de ficar em branco/transparente.
    transparent: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      spellcheck: false,
      backgroundThrottling: false,
    },
    show: false,
  });

  returnWindow.loadURL(getAppUrl('#/return-screen'));
  reloadOnCrash(returnWindow, getAppUrl('#/return-screen'), 'de retorno');
  watchBlankPage(returnWindow, getAppUrl('#/return-screen'), 'de retorno');

  returnWindow.once('ready-to-show', () => {
    excludeFromPeek(returnWindow);
    // Reforça bounds + fullscreen antes de exibir — em alguns casos no Windows
    // a opção "fullscreen" do construtor não é suficiente por si só (a janela
    // fica só com o tamanho x/y/width/height inicial, deixando uma faixa do
    // monitor descoberta). Chamar de novo aqui garante a cobertura total.
    returnWindow.setBounds({ x, y, width, height });
    returnWindow.setFullScreen(true);
    returnWindow.setResizable(false);
    returnWindow.show();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('return-window-opened');
    }
    // Bug conhecido do Chromium/Electron no Windows: criar uma NOVA janela
    // transparente pode fazer janelas transparentes JÁ abertas (aqui, a saída
    // principal) perderem a composição de alpha e renderizarem com fundo
    // sólido preto até o próximo repaint — mesmo em monitores diferentes, sem
    // nenhuma sobreposição visual real. nudgeRepaint() força esse repaint
    // (repetidas vezes — ver comentário na função) sem esperar o usuário
    // mexer na janela pra "descongelar".
    nudgeRepaint(outputWindow);
    // Mesmo nudge no painel do operador — ver comentário equivalente em
    // createOutputWindow logo acima.
    nudgeRepaint(mainWindow);
    // Linux: reforça bounds pós-show (ver nudgeBounds) — mesmo motivo da
    // saída principal, sem isso o WM reposiciona o retorno pro monitor
    // primário logo após o show().
    nudgeBounds(returnWindow, { x, y, width, height }, true);
  });

  returnWindow.on('closed', () => {
    returnWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('return-window-closed');
    }
    tryGC();
  });

  return returnWindow;
}

// ── Auto-ajuste de resolução em tempo real ────────────────────────────────────
// Reage a monitor plugado/desplugado ou resolução alterada COM a projeção já
// aberta. Sem isso, createOutputWindow()/createReturnWindow() só pegavam os
// bounds corretos no momento de abrir a janela — se o monitor mudasse de
// resolução (ou fosse desconectado/trocado) depois, a janela ficava com o
// tamanho/posição antigos (parte da tela descoberta, ou presa num monitor que
// não existe mais). registerDisplayWatcher() (chamado uma vez em
// app.whenReady()) escuta screen.on('display-added'/'removed'/'metrics-changed')
// e reaplica a mesma resolução de monitor (resolveOutputDisplay/
// resolveReturnDisplay, com o mesmo fallback pro externo/primário) nas janelas
// que já estiverem abertas.
function reconcileDisplays() {
  // Monitor de projeção desconectado com a saída/retorno abertos: em vez de
  // jogar as janelas pro monitor do operador (cobrindo o sistema), esconde e
  // espera o monitor voltar — aí o bloco abaixo reposiciona e mostra de novo.
  if (singleScreen()) {
    let hid = false;
    for (const w of [outputWindow, returnWindow]) {
      if (w && !w.isDestroyed() && w.isVisible()) { try { w.hide(); hid = true; } catch (_) {} }
    }
    if (hid) notifyNoMonitor('output', 'removed');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('displays-changed');
      nudgeRepaint(mainWindow);
    }
    return;
  }
  for (const w of [outputWindow, returnWindow]) {
    if (w && !w.isDestroyed() && !w.isVisible()) { try { w.showInactive(); } catch (_) {} }
  }

  if (outputWindow && !outputWindow.isDestroyed()) {
    try {
      const { target, isExternal } = resolveOutputDisplay();
      const { x, y, width, height } = target.bounds;
      outputWindow.setBounds({ x, y, width, height });
      outputWindow.setFullScreen(isExternal);
      // Linux: mesmo risco de o WM sobrescrever a reposição ao vivo (troca de
      // monitor com a saída já aberta) que existe na abertura inicial — ver
      // nudgeBounds/createOutputWindow.
      nudgeBounds(outputWindow, { x, y, width, height }, isExternal);
    } catch (_) {}
  }

  if (returnWindow && !returnWindow.isDestroyed()) {
    try {
      const { target } = resolveReturnDisplay();
      const { x, y, width, height } = target.bounds;
      returnWindow.setBounds({ x, y, width, height });
      returnWindow.setFullScreen(true);
      // Linux: mesmo motivo acima — ver nudgeBounds/createReturnWindow.
      nudgeBounds(returnWindow, { x, y, width, height }, true);
    } catch (_) {}
  }

  // Avisa o operador pra atualizar a lista de monitores do seletor (MonitorSelector.vue)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('displays-changed');
    // Monitor plugado/desplugado/mudando de resolução (projetor "acordando",
    // switch HDMI/KVM trocando de fonte etc.) mexe no mesmo compositor de GPU
    // compartilhado por todas as janelas do processo — sem isso, o painel do
    // operador podia ficar com parte do conteúdo (ex.: o fundo atrás do logo
    // em views/Main.vue) preso num frame antigo/em branco até o operador
    // interagir com a janela de algum jeito que force um repaint sozinho.
    nudgeRepaint(mainWindow);
  }
}

let _reconcileDisplaysTimer = null;
function scheduleReconcileDisplays() {
  // display-metrics-changed costuma disparar várias vezes seguidas durante a
  // própria mudança (Windows aplicando a nova resolução em etapas) — debounce
  // evita reaplicar bounds várias vezes com valores intermediários.
  clearTimeout(_reconcileDisplaysTimer);
  _reconcileDisplaysTimer = setTimeout(reconcileDisplays, 300);
}

function registerDisplayWatcher() {
  screen.on('display-added', scheduleReconcileDisplays);
  screen.on('display-removed', scheduleReconcileDisplays);
  screen.on('display-metrics-changed', scheduleReconcileDisplays);
}

// ── Janela flutuante do player de vídeo (PIP no modo operador) ────────────────
// Mini player sempre visível por cima das outras janelas do app (não da tela de
// projeção), para o operador acompanhar o vídeo e controlar play/pause sem
// precisar deixar o módulo de Vídeo em foco.
function createPipWindow() {
  if (pipWindow && !pipWindow.isDestroyed()) {
    pipWindow.focus();
    return pipWindow;
  }

  // Ancora na tela onde a janela principal (operador) está — NUNCA em
  // screen.getPrimaryDisplay() puro. Se o Windows estiver configurado com o
  // monitor/projetor externo como "tela principal" do sistema (comum em
  // configurações de som/imagem), getPrimaryDisplay() apontava pra lá, e o
  // mini player flutuante nascia por cima da própria projeção — visível pra
  // plateia — em vez de ficar na tela do operador.
  const anchorDisplay = (mainWindow && !mainWindow.isDestroyed())
    ? screen.getDisplayMatching(mainWindow.getBounds())
    : screen.getPrimaryDisplay();
  const { x: ax, y: ay, width: sw, height: sh } = anchorDisplay.workArea;
  const w = 340, h = 210;

  pipWindow = new BrowserWindow({
    width: w,
    height: h,
    x: ax + sw - w - 24,
    y: ay + sh - h - 24,
    minWidth: 220,
    minHeight: 140,
    frame: false,
    alwaysOnTop: true,
    resizable: true,
    skipTaskbar: true,
    backgroundColor: '#000000',
    icon: path.join(__dirname, '../public/ico/favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      spellcheck: false,
      backgroundThrottling: false,
    },
    show: false,
  });
  pipWindow.setAlwaysOnTop(true, 'floating');

  pipWindow.loadURL(getAppUrl('#/video-pip'));
  reloadOnCrash(pipWindow, getAppUrl('#/video-pip'), 'PiP');
  watchBlankPage(pipWindow, getAppUrl('#/video-pip'), 'PiP');

  pipWindow.once('ready-to-show', () => {
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.show();
  });

  pipWindow.on('closed', () => {
    pipWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('video-pip:closed');
    }
  });

  return pipWindow;
}

// Helper genérico pra mandar eventos ao renderer — usado tanto pelos
// listeners de monitor acima (output-display-not-found) quanto repassado ao
// módulo de auto-update via Updater.setMainWindow() (ver electron/updater.js,
// que mantém sua própria cópia local pra não depender de main.js em runtime).
function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

// ── Registrar handlers IPC ────────────────────────────────────────────────────
function registerIpcHandlers() {
  // Auto-updater: electron-updater/GitHub Releases já trata sua própria falha
  // em dev (sem app-update.yml) como "sem atualização", ver Updater.checkForUpdates()
  // em electron/updater.js. setMainWindow() é chamado depois, assim que
  // createMainWindow() roda logo abaixo — os handlers aqui só leem a janela
  // em tempo de chamada, então a ordem não é um problema.
  //
  // As 3 opções (beta/verificar ao iniciar/baixar automático) são as mesmas
  // que a UI (UpdateDialog.vue) persiste via $userdata — Store.init() já
  // rodou antes de createLoadingWindow() (ver app.whenReady() abaixo), então
  // 'user_data' aqui já reflete a última sincronização do renderer.
  const savedUserData = Store.get('user_data', {}) || {};
  Updater.init({
    autoCheck: savedUserData.update_check_on_startup !== false,
    autoDownload: !!savedUserData.update_auto_download,
    useBeta: !!savedUserData.update_use_beta,
  });

  ipcMain.handle('utility:open-window', (_e, moduleId) => {
    const allowed = ['clock', 'cronometro_culto', 'sorteio', 'dynamic_text'];
    if (!allowed.includes(moduleId)) return false;
    createUtilityWindow(moduleId);
    return true;
  });
  ipcMain.handle('window:minimize',     () => mainWindow?.minimize());
  ipcMain.handle('window:maximize',     () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close',        () => mainWindow?.destroy());
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false);
  ipcMain.handle('window:set-title',    (_, title) => mainWindow?.setTitle(title || 'LouvorJA'));

  ipcMain.handle('output:open', (_, moduleId, displayId) => {
    return !!createOutputWindow(moduleId, displayId);
  });
  // Fecha só a projeção principal — a tela de retorno é independente (pode
  // estar espelhando outra coisa, ou ter um módulo fixado nela via "Enviar
  // para o retorno") e não deve ser derrubada só porque a saída principal
  // fechou. Antes, esse handler sempre destruía returnWindow junto, então
  // projetar/fechar algo na saída principal também tirava o que estava sendo
  // exibido independentemente no retorno. A própria reatividade de
  // ReturnScreen.vue (popup_module/return_popup_module) já cuida de deixar o
  // retorno transparente quando não há mais nada ativo pra mostrar — sem
  // precisar fechar a janela.
  ipcMain.handle('output:close', async () => {
    // O retorno agora fecha junto com a projeção principal (pedido do operador):
    // fade nos dois ao mesmo tempo e o retorno não reabre sozinho no próximo boot.
    await Promise.all([fadeOutAndClose(outputWindow), closeReturnWithOutput()]);
    return true;
  });
  ipcMain.handle('output:is-open', () => {
    return !!(outputWindow && !outputWindow.isDestroyed());
  });
  // A tela escolhida como projeção (salva em "Tela de Projeção") está
  // conectada agora e não é a principal? Usado para projetar sozinho ao tocar
  // uma música sem o operador precisar abrir a projeção antes (ver
  // Media.js#autoProject). Mesmo reconhecimento do boot (id ou posição/
  // resolução), nunca o fallback — não pode cair na tela do operador.
  ipcMain.handle('output:saved-display-connected', () => {
    try {
      const saved = findSavedDisplay(
        screen.getAllDisplays(),
        Store.get('output_display_id'),
        Store.get('output_display_bounds')
      );
      return !!saved && saved.id !== screen.getPrimaryDisplay().id;
    } catch (_) {
      return false;
    }
  });
  ipcMain.handle('output:set-module', (_, moduleId) => {
    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.webContents.send('set-module', moduleId);
    }
    return true;
  });
  // Ver comentário em preload.js (invalidateOutput) — nudge de repaint pro
  // bug de janela transparente renderizando preto.
  ipcMain.handle('output:invalidate', () => {
    if (outputWindow && !outputWindow.isDestroyed()) outputWindow.webContents.invalidate();
    return true;
  });

  ipcMain.handle('return:open', (_, displayId) => {
    if (!createReturnWindow(displayId)) return false;
    // Lembra que o retorno deve reabrir sozinho na próxima vez que o app for
    // aberto (ver restauração em ipcMain.once('app:loaded') abaixo) — mesmo
    // padrão do "output_window_was_open" pra saída principal. Marcado aqui
    // (no próprio open/close, e não a partir de algum estado de conteúdo)
    // porque o retorno não tem um "módulo" que reflita sozinho se ele está
    // aberto ou não — só o toggle explícito do usuário decide isso.
    Store.set('return_window_was_open', true);
    return true;
  });
  ipcMain.handle('return:close', async () => {
    if (returnWindow && !returnWindow.isDestroyed()) {
      // Mesmo sinal usado quando a saída fecha em cascata (ver output:close) —
      // o handler em ReturnScreen.vue já faz o fade da tela toda para 0.
      returnWindow.webContents.send('return-closing');
      await sleep(FADE_DURATION_MS);
      if (returnWindow && !returnWindow.isDestroyed()) returnWindow.destroy();
    }
    // Só marca como "não deve reabrir" quando o usuário fecha de propósito
    // (aqui) — nunca no cascade-destroy do 'closed' da janela (ver comentário
    // em createReturnWindow), que também dispara ao encerrar o app inteiro e
    // não deve apagar essa preferência.
    Store.set('return_window_was_open', false);
    return true;
  });
  ipcMain.handle('return:is-open', () => {
    return !!(returnWindow && !returnWindow.isDestroyed());
  });

  // ── Janela flutuante (PIP) do player de vídeo ────────────────────────────
  ipcMain.handle('video-pip:open', () => {
    createPipWindow();
    return true;
  });
  ipcMain.handle('video-pip:close', () => {
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.destroy();
    return true;
  });
  ipcMain.handle('video-pip:is-open', () => {
    return !!(pipWindow && !pipWindow.isDestroyed());
  });
  // Comandos vindos da janela PIP (play/pause, parar) são repassados para a
  // janela principal, que é a dona da config compartilhada do módulo de vídeo
  // — assim o play/pause controla o mesmo vídeo/áudio real da projeção.
  ipcMain.on('video-pip:toggle-play', (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('video-pip:toggle-play');
    }
  });
  ipcMain.on('video-pip:stop', (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('video-pip:stop');
    }
  });
  // Progresso de reprodução (currentTime/duration) da janela de saída pra
  // janela principal — canal dedicado, não passa pelo state-update genérico
  // (ver comentário em preload.js).
  ipcMain.on('video-player:progress', (event, data) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('video-player:progress', data);
    }
  });
  // Mesmo canal acima, só que pro link do YouTube (ver WebLinkFrame.vue/
  // preload.js#sendWebLinkProgress).
  ipcMain.on('web-link:progress', (event, data) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('web-link:progress', data);
    }
  });

  // data.target (opcional): sincronização completa pedida por UMA janela
  // específica (ver 'output:ready' abaixo) — vai só pra ela. Sem isso, o
  // resync completo de uma janela (ex.: PIP abrindo) reenviava também pra
  // outputWindow campos que só ela mesma atualiza localmente e nunca manda
  // de volta (ex. currentTime do vídeo em reprodução), fazendo a projeção
  // saltar de volta pra um tempo antigo — visualmente "reiniciava" o vídeo.
  ipcMain.on('state-update', (_, data) => {
    remoteServer.applyStateEntry(data);
    rememberPopupModuleForRestore(data);

    if (data && data.target === 'output') {
      if (outputWindow && !outputWindow.isDestroyed()) outputWindow.webContents.send('state-update', data);
      return;
    }
    if (data && data.target === 'return') {
      if (returnWindow && !returnWindow.isDestroyed()) returnWindow.webContents.send('state-update', data);
      return;
    }
    if (data && data.target === 'pip') {
      if (pipWindow && !pipWindow.isDestroyed()) pipWindow.webContents.send('state-update', data);
      return;
    }
    // Resync de uma janela de utilitário (ver output:ready): só essas janelas.
    if (data && data.target === 'utility') {
      liveUtilityWindows().forEach((w) => w.webContents.send('state-update', data));
      return;
    }
    // Sem target: atualização "ao vivo" normal — broadcast pra todas (comportamento original)
    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.webContents.send('state-update', data);
    }
    if (returnWindow && !returnWindow.isDestroyed()) {
      returnWindow.webContents.send('state-update', data);
    }
    if (pipWindow && !pipWindow.isDestroyed()) {
      pipWindow.webContents.send('state-update', data);
    }
    liveUtilityWindows().forEach((w) => w.webContents.send('state-update', data));
  });

  // Lote atômico (ver AppData.js setMultiple / preload.js) — sempre
  // broadcast (só usado para atualizações "ao vivo", nunca resync completo).
  ipcMain.on('state-update-batch', (_, entries) => {
    (entries || []).forEach((entry) => {
      remoteServer.applyStateEntry(entry);
      rememberPopupModuleForRestore(entry);
    });
    if (outputWindow && !outputWindow.isDestroyed()) outputWindow.webContents.send('state-update-batch', entries);
    if (returnWindow && !returnWindow.isDestroyed()) returnWindow.webContents.send('state-update-batch', entries);
    if (pipWindow && !pipWindow.isDestroyed()) pipWindow.webContents.send('state-update-batch', entries);
    liveUtilityWindows().forEach((w) => w.webContents.send('state-update-batch', entries));
  });

  // Foco de áudio entre janelas — diferente de 'state-update' (que só vai da
  // janela principal para a de saída), este é bidirecional: quem começa a
  // tocar (mainWindow ou outputWindow) avisa TODAS as outras janelas, exceto
  // a que enviou, para pararem o próprio áudio.
  ipcMain.on('audio-focus-request', (event, data) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
      mainWindow.webContents.send('audio-focus-request', data);
    }
    if (outputWindow && !outputWindow.isDestroyed() && event.sender !== outputWindow.webContents) {
      outputWindow.webContents.send('audio-focus-request', data);
    }
  });

  // target identifica QUEM pediu o resync ('output' | 'return' | 'pip') —
  // repassado pra SystemBar.vue poder marcar cada state-update do resync
  // com esse mesmo target, ver comentário em 'state-update' acima.
  ipcMain.on('app:log-error', (event, msg) => {
    let where = 'janela';
    try { where = (event.sender.getURL().split('#')[1] || '/').split('?')[0] || 'principal'; } catch (_) { /* */ }
    logCrash(`erro na interface [${where}] ${String(msg).replace(/\s+/g, ' ').slice(0, 1500)}`);
  });

  ipcMain.on('output:ready', (_, target) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('output-ready', target);
    }
  });

  // Vue sinaliza que está pronto: fade-in da janela principal + fecha loading
  ipcMain.once('app:loaded', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    // Abriu o app clicando duas vezes num .slja (ver extractSljaPath/
    // openSljaFile mais acima) — só agora o renderer está pronto pra receber.
    if (pendingSljaPath) {
      mainWindow.webContents.send('open-slja-file', pendingSljaPath);
      pendingSljaPath = null;
    }

    // Restaura a projeção que estava aberta quando o app foi fechado da
    // última vez — sem isso, o operador precisa reabrir manualmente o mesmo
    // módulo toda vez que reinicia o app, mesmo tendo deixado a projeção
    // ativa antes de fechar. O module_id é o único dado que falta pra
    // createOutputWindow reabrir igual estava (o monitor já é resolvido via
    // "output_display_id", que createOutputWindow já lê sozinho).
    //
    // Só restaura se o MESMO monitor salvo da vez anterior (por id, com
    // fallback por posição/resolução — ver findSavedDisplay) estiver
    // conectado agora, igual ao jeito que o Windows só reaplica um arranjo
    // de monitores memorizado quando reconhece esse arranjo de volta. Não
    // basta "existir algum monitor externo": um projetor diferente ou um só
    // monitor (o de saída desligado/desconectado) não deve fazer a janela de
    // saída (sem moldura, sempre no topo) cair de fallback e cobrir a tela do
    // operador sozinha, sem ele ter pedido isso nessa sessão — nesse caso o
    // app abre só com a janela principal, sem projetar nada. A checagem usa
    // waitForRecognizedDisplay (até ~1.6s de retry) em vez de uma leitura
    // única de screen.getAllDisplays(): monitor/projetor conectado alguns
    // instantes depois do boot do app (ex.: liga o PC, abre o LouvorJA, só
    // depois liga o monitor estendido) não tinha terminado de ser enumerado
    // pelo Windows no instante exato desse evento, e uma checagem única
    // sempre concluía "não reconhecido" mesmo quando o monitor certo estava
    // prestes a aparecer.
    if (Store.get('output_window_was_open')) {
      const lastModule = Store.get('output_window_last_module');
      const recognized = lastModule
        ? !!(await waitForRecognizedDisplay(
            Store.get('output_display_id'),
            Store.get('output_display_bounds')
          ))
        : false;
      if (lastModule && recognized && mainWindow && !mainWindow.isDestroyed()) {
        createOutputWindow(lastModule);
        mainWindow.webContents.send('restore-output-state', lastModule);
      }
    }

    // Mesma restauração para o monitor de retorno (ver 'return:open'/'return:close'
    // acima) — o monitor já é resolvido sozinho via "return_display_id" dentro de
    // createReturnWindow, igual ao da saída principal. Roda independente da saída
    // (o retorno não depende de haver um módulo projetado pra existir) e não
    // manda nada pra outputWindow/mainWindow além do evento "return-window-opened"
    // que já dispara normalmente — não toca no slide/módulo que a saída principal
    // acabou de restaurar acima. Mesmo critério de reconhecimento do bloco da
    // saída acima — createReturnWindow é SEMPRE fullscreen, então sem essa
    // guarda ela cobriria a tela do operador por completo (sem moldura, sem
    // como fechar por fora) só por causa do boot, com um arranjo de monitores
    // diferente do memorizado. Mesma espera via waitForRecognizedDisplay do
    // bloco da saída acima, pelo mesmo motivo (monitor pode aparecer alguns
    // instantes depois do boot).
    if (Store.get('return_window_was_open')) {
      const recognized = !!(await waitForRecognizedDisplay(
        Store.get('return_display_id'),
        Store.get('return_display_bounds')
      ));
      if (recognized && mainWindow && !mainWindow.isDestroyed()) createReturnWindow();
    }

    let opacity = 0;
    mainWindow.webContents.send('main-window-shown');
    const step = () => {
      opacity = Math.min(1, opacity + 0.06);
      if (!mainWindow.isDestroyed()) mainWindow.setOpacity(opacity);
      if (opacity < 1) {
        setTimeout(step, 16);
      } else if (loadingWindow && !loadingWindow.isDestroyed()) {
        fadeOutWindow(loadingWindow);
      }
    };
    step();

    // Verificação automática de atualização (15s de delay, só em build empacotada)
    // já é agendada dentro de Updater.init() — ver electron/updater.js.

    // Após o fade-in: verifica se SQLite já foi aberto por trySqliteAutoOpen (ipc.js).
    // Se sim, notifica o renderer. Se não (race condition ou primeira execução sem banco salvo),
    // tenta abrir com as mediaDirs corretas antes de notificar.
    // Fallback: dispara sqlite:auto-import para gerar JSONs em db/ se necessário.
    setTimeout(async () => {
      try {
        if (!mainWindow || mainWindow.isDestroyed()) return;

        const sqliteReader = require('./sqlite-reader');

        const exeDir   = app.isPackaged
          ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe')))
          : app.getPath('userData');
        const userData = app.getPath('userData');

        // Locais candidatos para database.db
        const candidates = [
          path.join(exeDir,   'config', 'database.db'),
          path.join(userData, 'config', 'database.db'),
          path.join(userData, 'database.db'),
        ];

        const dbPath = candidates.find(p => fs.existsSync(p) && fs.statSync(p).size > 100);
        if (!dbPath) return; // nenhum banco encontrado — app usa apenas API

        if (sqliteReader.isAvailable()) {
          // Abre se ainda não estiver aberto (ipc.js pode ter aberto em paralelo).
          // Passa mediaDirs para que imagens e áudio resolvam corretamente.
          if (!sqliteReader.isOpen()) {
            let writableBase = exeDir;
            try { fs.writeFileSync(path.join(exeDir, '.wtest'), ''); fs.unlinkSync(path.join(exeDir, '.wtest')); }
            catch (_) { writableBase = userData; }

            const writableConfig = path.join(writableBase, 'config');
            const installConfig  = path.join(exeDir, 'config');
            const mediaDirs = {
              capasDir:   path.join(writableConfig, 'capas'),
              musicasDir: path.join(writableConfig, 'musicas'),
              imagensDir: path.join(writableConfig, 'imagens'),
              // fallback: instalação original (read-only, ex: Program Files)
              _installCapas:   path.join(installConfig, 'capas'),
              _installMusicas: path.join(installConfig, 'musicas'),
              _installImagens: path.join(installConfig, 'imagens'),
            };
            try { await sqliteReader.open(dbPath, mediaDirs); } catch (_) {}
          }

          // Notifica o renderer para atualizar o status na UI
          if (sqliteReader.isOpen()) {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('sqlite:direct-ready', { path: dbPath });
            }
            return;
          }
        }

        // ── Fallback: aciona import SQLite → JSON se pt_categories.json não existe ─
        let writableBase = exeDir;
        try { fs.writeFileSync(path.join(exeDir, '.wtest'), ''); fs.unlinkSync(path.join(exeDir, '.wtest')); }
        catch (_) { writableBase = userData; }

        const dbDir   = Store.get('db_local_folder') || path.join(writableBase, 'db');
        const catFile = path.join(dbDir, 'pt_categories.json');

        if (!fs.existsSync(catFile)) {
          mainWindow.webContents.send('sqlite:auto-import', { dbPath });
        }
      } catch (_) {}
    }, 1500);
  });
}

// ── Inicialização ─────────────────────────────────────────────────────────────
// GPU (ou outro processo auxiliar) caiu: o Chromium sobe outro, mas as janelas
// podem continuar sem desenhar nada até algo mudar na tela — a janela principal
// "some tudo". Força todas a se redesenharem logo depois.
app.on('child-process-gone', (_e, details) => {
  if (details.reason === 'clean-exit') return;
  logCrash(`processo ${details.type}${details.name ? ' (' + details.name + ')' : ''} caiu: ${details.reason}, código ${details.exitCode}`);
  if (details.type !== 'GPU') return;
  // Vários redesenhos (a GPU nova pode levar alguns segundos para subir —
  // um só, cedo demais, às vezes não pegava e a principal seguia em branco)
  for (const delay of [800, 2500, 6000]) {
    setTimeout(() => {
      for (const w of BrowserWindow.getAllWindows()) nudgeRepaint(w);
    }, delay);
  }
});

// Prioridade "acima do normal" para os processos do app (principal, GPU,
// janelas): com o navegador aberto disputando CPU, o Windows passa a dar
// preferência à projeção/áudio do Louvor JA. Reaplica de tempos em tempos
// porque processos novos nascem (janela reaberta, GPU recriada).
function boostProcessPriority() {
  if (process.platform !== 'win32') return;
  const apply = () => {
    for (const m of app.getAppMetrics()) {
      try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch (_) { /* sem permissão: segue */ }
    }
  };
  apply();
  setInterval(apply, 15000).unref?.();
}

// Monitor de memória livre: abaixo de ~700 MB (ou 8% da RAM) pede para todas
// as janelas soltarem cache de imagens/scripts e rodarem o coletor de lixo
// (preload.js, 'memory-pressure'). No máximo a cada 60 s; registra no
// falhas.log no máximo a cada 10 min.
function startMemoryWatch() {
  let lastRelief = 0;
  let lastLog = 0;
  setInterval(() => {
    const freeMb = Math.round(os.freemem() / 1048576);
    // Só memória REALMENTE no fim: no Windows a "livre" exclui o cache em
    // espera, então ~1 GB livre num PC de 16 GB com o navegador aberto é
    // normal. O limite antigo (8% da RAM, ~1,3 GB) disparava o tempo todo e,
    // a cada minuto, mexia nas janelas — a principal chegava a ficar em branco.
    const limit = Math.min(500, TOTAL_RAM_MB * 0.05);
    if (freeMb >= limit) return;
    const now = Date.now();
    if (now - lastRelief < 300000) return;
    lastRelief = now;
    for (const w of BrowserWindow.getAllWindows()) {
      try { if (!w.isDestroyed()) w.webContents.send('memory-pressure'); } catch (_) { /* */ }
    }
    if (now - lastLog > 600000) {
      lastLog = now;
      logCrash(`memória baixa (${freeMb} MB livres de ${TOTAL_RAM_MB} MB) — aliviando caches das janelas`);
    }
  }, 20000).unref?.();
}

app.whenReady().then(() => {
  Store.init();
  boostProcessPriority();
  startMemoryWatch();
  if (lowMemory) console.log(`[Main] Modo memória baixa (${TOTAL_RAM_MB} MB de RAM)`);

  session.defaultSession.clearCache();
  session.defaultSession.clearStorageData({
    storages: ['appcache', 'serviceworkers', 'cachestorage'],
  });

  // YouTube: no app instalado as páginas vêm de file://, e o embed do YouTube
  // recusa tocar sem um Referer (erro 153 — "configuração do player"). Em dev
  // (http://localhost) o navegador já mandava um, por isso só quebrava no build.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube.com/*', 'https://www.youtube-nocookie.com/*', 'https://*.youtube.com/*'] },
    (details, callback) => {
      const h = details.requestHeaders;
      if (!h.Referer && !h.referer) h.Referer = 'https://louvorja.com.br/';
      callback({ requestHeaders: h });
    }
  );

  createLoadingWindow();
  registerDisplayWatcher();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
      Updater.setMainWindow(mainWindow);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// true durante a re-entrada provocada por Updater.quitAndInstall() logo
// abaixo — sem essa guarda, o 'before-quit' disparado pelo próprio
// quitAndInstall() cairia de novo no mesmo "if" e tentaria instalar de novo
// num loop.
let _quittingForUpdate = false;

app.on('before-quit', (event) => {
  // stopServer() (não stop()): libera porta/firewall sem marcar a preferência
  // "enabled" como desligada — isso roda em TODO fechamento do app, então
  // usar stop() aqui faria "Transmitir" nunca reabrir sozinho na próxima vez.
  remoteServer.stopServer();

  // Atualização automática "ao reiniciar" (igual FreeShow): só entra em ação
  // quando o operador FECHA o app por conta própria — nunca força o
  // encerramento no meio de um culto. Se "Baixar atualizações
  // automaticamente" está ligado e já existe uma versão baixada em segundo
  // plano (beta ou final, ver Updater.hasPendingNativeInstall), troca o
  // fechamento normal por quitAndInstall(): instala e reabre já na versão
  // nova, sem esperar o operador clicar em "Instalar".
  // Não entra quando o próprio usuário já clicou em "Instalar e reiniciar"
  // (Updater.isInstalling): o fechamento já está em curso e não pode ser cancelado.
  if (!_quittingForUpdate && !Updater.isInstalling() && Updater.getOptions().autoDownload && Updater.hasPendingNativeInstall()) {
    event.preventDefault();
    _quittingForUpdate = true;
    Updater.quitAndInstall();
  }
});
