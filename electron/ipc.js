const { ipcMain, dialog, shell, app, screen, desktopCapturer } = require('electron');

// Identifica esta execução do app: muda a cada abertura, mas não ao recarregar a janela.
const APP_SESSION_ID = `${Date.now()}-${process.pid}`;
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const { execFile, spawnSync } = require('child_process');
const crypto = require('crypto');
const Store = require('./store');
const sqliteReader = require('./sqlite-reader');
const { refreshHymnalEs } = require('./hymnal-es-sync');

// GUI empacotada sem terminal anexado — sem isso, uma falha real do check de
// atualização do banco SQLite (ver 'sqlite:check-db-update'/'sqlite:apply-db-update'
// abaixo) é indiagnosticável depois do fato. Mesmo arquivo usado pelo updater do
// app (ver logUpdaterError em electron/main.js) — um só lugar pra olhar depois.
function logDbUpdateError(context, err) {
  try {
    const line = `[${new Date().toISOString()}] [db-update] ${context}: ${err?.stack || err?.message || err}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'updater.log'), line);
  } catch (_) { /* não crítico — só o console.warn já emitido segue valendo */ }
}

// Resolve o arquivo WASM do sql.js tanto em dev quanto no app empacotado.
// electron-builder desempacota sql.js para app.asar.unpacked via asarUnpack.
function resolveSqlWasm() {
  const appPath = app.getAppPath();
  const unpackedPath = appPath.replace(/app\.asar$/, 'app.asar.unpacked');
  const wasmInUnpacked = path.join(unpackedPath, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  if (fs.existsSync(wasmInUnpacked)) return wasmInUnpacked;
  // Fallback para modo dev (sem ASAR)
  return path.join(appPath, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
}

// Lê um arquivo de texto detectando a codificação real em vez de assumir uma
// fixa — usado pela importação de liturgia .ja (formato legado do LouvorJA
// Delphi). O app antigo salva normalmente em Windows-1252 (sem BOM), mas
// alguns arquivos aparecem em UTF-8 (às vezes com BOM, às vezes sem) — forçar
// sempre 'latin1' nesses casos duplica a decodificação dos acentos
// (ex.: "ã" vira "Ã£"). Ordem de detecção:
//   1. BOM UTF-8 (EF BB BF) ou UTF-16 LE (FF FE) explícito no arquivo.
//   2. Sem BOM: tenta decodificar como UTF-8 e reconverte pra bytes — se bater
//      exatamente com o original, era UTF-8 válido de fato (uma sequência
//      Windows-1252 com acentos praticamente nunca forma UTF-8 válido por
//      coincidência, então esse teste é confiável na prática).
//   3. Nenhum dos dois: assume Windows-1252/latin1 (formato legado padrão).
function readFileAutoDetect(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    return buf.subarray(2).toString('utf16le');
  }
  const asUtf8 = buf.toString('utf8');
  if (Buffer.from(asUtf8, 'utf8').equals(buf)) return asUtf8;
  return buf.toString('latin1');
}

function setupIpc(mainWindow) {
  // ── Config remota (URL base de arquivos) ────────────────────────────────────
  // O processo main não tem acesso a import.meta.env (isso só existe no bundle
  // do renderer, injetado pelo Vite em tempo de build) — então o protocolo
  // app-local:// (ver mais abaixo) não tinha como saber o VITE_URL_FILES real
  // configurado, e dependia de um valor fixo adivinhado no código. O renderer
  // manda o valor de verdade aqui, uma vez, logo no boot (ver src/main.js),
  // tanto em dev quanto no build final — resolve pra sempre o fallback ficar
  // "esquecido" desatualizado se VITE_URL_FILES mudar de novo no futuro.
  let _remoteFilesBaseUrl = '';
  ipcMain.handle('config:set-remote-files-url', (_, url) => {
    if (typeof url === 'string' && url) _remoteFilesBaseUrl = url;
    return true;
  });

  // ── Armazenamento persistente ──────────────────────────────────────────────
  ipcMain.handle('store:get', (_, key, defaultValue = null) => {
    return Store.get(key, defaultValue);
  });

  ipcMain.handle('store:set', (_, key, value) => {
    Store.set(key, value);
    return true;
  });

  ipcMain.handle('store:remove', (_, key) => {
    Store.remove(key);
    return true;
  });

  ipcMain.handle('store:clear', () => {
    Store.clear();
    return true;
  });

  // ── Informações do sistema ─────────────────────────────────────────────────
  ipcMain.handle('app:get-version', () => app.getVersion());

  ipcMain.handle('app:get-os', () => process.platform);

  ipcMain.handle('app:get-user-data-path', () => app.getPath('userData'));

  ipcMain.handle('app:session-id', () => APP_SESSION_ID);
  ipcMain.handle('app:open-external', (_, url) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:'))) {
      shell.openExternal(url);
    }
  });

  ipcMain.handle('app:show-item-in-folder', (_, filePath) => {
    shell.showItemInFolder(filePath);
  });

  // ── Sistema ───────────────────────────────────────────────────────────────
  ipcMain.handle('app:hostname', () => {
    return require('os').hostname().split('.')[0];
  });

  // ── Telas / displays ───────────────────────────────────────────────────────
  ipcMain.handle('screen:get-all', () => {
    const primary = screen.getPrimaryDisplay();
    let nonPrimaryIdx = 0;
    return screen.getAllDisplays().map((d) => {
      const isPrimary = d.id === primary.id;
      const label = isPrimary ? 'Principal' : `Monitor ${++nonPrimaryIdx}`;
      return {
        id: d.id,
        label,
        // Nome real do monitor (fabricante/modelo), quando o Chromium
        // conseguir ler via EDID/driver — mesma fonte que o Gerenciador de
        // Dispositivos do Windows usa. Cai pra string vazia (nunca 'Principal'/
        // 'Monitor N' sintético) quando o driver não expõe nada útil — a UI
        // decide se mostra ou não. Não decidimos "TV" vs "Monitor" vs
        // "Projetor" aqui: não existe um jeito confiável de detectar isso via
        // EDID/API do SO, então só mostramos o nome real quando disponível.
        deviceName: d.label || '',
        bounds: d.bounds,
        workArea: d.workArea,
        scaleFactor: d.scaleFactor,
        primary: isPrimary,
      };
    });
  });

  // ── Captura de tela (monitor ou janela) ─────────────────────────────────────
  // Lista as fontes disponíveis pra getUserMedia({ chromeMediaSourceId })  no
  // renderer — cada janela (operador, saída, retorno) pede seu PRÓPRIO stream
  // com o mesmo id escolhido aqui; o vídeo em si nunca passa pelo processo
  // main, só o id da fonte (leve, cabe num appdata normal).
  // Telas e janelas são pedidas em DUAS chamadas separadas, com
  // thumbnailSize diferente — o Windows Graphics Capture (usado por baixo
  // pra gerar a miniatura de cada JANELA individual) pode falhar e derrubar
  // o processo inteiro com um crash nativo (ACCESS_VIOLATION) pra certas
  // janelas (ex.: apps protegidos/UWP, ou só instabilidade do driver de
  // GPU) — confirmado na prática ("Failed to start capture" nos logs,
  // seguido do processo caindo). thumbnailSize 0x0 pula a captura da
  // miniatura sem pular a fonte em si (a UI já tem um ícone genérico de
  // fallback pra quando não tem thumbnail — ver .cs-source-thumb no
  // video_player). Telas inteiras continuam com miniatura normal: bem mais
  // estável, nunca reproduziu esse crash.
  ipcMain.handle('screen:list-capture-sources', async () => {
    const [screens, windows] = await Promise.all([
      desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 160, height: 90 },
      }),
      desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      }),
    ]);
    return [...screens, ...windows].map((s) => ({
      id: s.id,
      name: s.name,
      isScreen: s.id.startsWith('screen:'),
      thumbnailDataUrl: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    }));
  });

  // ── Operações de arquivo ───────────────────────────────────────────────────
  ipcMain.handle('fs:select-file', async (_, options = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: options.title || 'Selecionar arquivo',
      filters: options.filters || [{ name: 'Todos os arquivos', extensions: ['*'] }],
      properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    if (result.canceled) return null;
    return options.multiple ? result.filePaths : result.filePaths[0];
  });

  ipcMain.handle('fs:select-folder', async (_, options = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: options.title || 'Selecionar pasta',
      properties: ['openDirectory'],
    });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('fs:save-dialog', async (_, options = {}) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: options.title || 'Salvar arquivo',
      defaultPath: options.defaultPath,
      filters: options.filters || [{ name: 'Todos os arquivos', extensions: ['*'] }],
    });
    if (result.canceled) return null;
    return result.filePath;
  });

  ipcMain.handle('fs:read-file', (_, filePath, encoding = 'utf8') => {
    try {
      if (encoding === 'auto') return readFileAutoDetect(filePath);
      return fs.readFileSync(filePath, encoding);
    } catch (e) {
      console.error('[IPC] read-file error:', e.message);
      return null;
    }
  });

  ipcMain.handle('fs:write-file', (_, filePath, data, encoding = 'utf8') => {
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, data, encoding);
      return true;
    } catch (e) {
      console.error('[IPC] write-file error:', e.message);
      return false;
    }
  });

  ipcMain.handle('fs:delete-file', (_, filePath) => {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      return true;
    } catch (e) {
      console.error('[IPC] delete-file error:', e.message);
      return false;
    }
  });

  ipcMain.handle('fs:read-dir', (_, dirPath) => {
    try {
      if (!fs.existsSync(dirPath)) return [];
      return fs.readdirSync(dirPath).map((name) => {
        const full = path.join(dirPath, name);
        const stat = fs.statSync(full);
        return { name, path: full, isDirectory: stat.isDirectory(), size: stat.size };
      });
    } catch (e) {
      console.error('[IPC] read-dir error:', e.message);
      return [];
    }
  });

  ipcMain.handle('fs:exists', (_, filePath) => {
    return fs.existsSync(filePath);
  });

  ipcMain.handle('fs:get-path', (_, name) => {
    const allowed = ['home', 'appData', 'userData', 'temp', 'downloads', 'documents', 'pictures', 'music', 'videos'];
    if (allowed.includes(name)) return app.getPath(name);
    return null;
  });

  // ── Identificação de monitores ────────────────────────────────────────────

  // Tamanho FÍSICO real (polegadas na diagonal) de cada monitor, via WMI —
  // o Electron não expõe isso em nenhuma propriedade de Display (só
  // resolução/scaleFactor, que não dizem nada sobre o tamanho físico: uma TV
  // de 70" e um monitor de 24" podem ter a mesma resolução 1920x1080). Sem
  // essa informação o cartão de identificação (abaixo) ficava minúsculo
  // numa tela de igreja grande, proporcional à tela, mas pequeno demais pra
  // ler à distância.
  //
  // root\wmi#WmiMonitorID dá o nome amigável do monitor (mesma string que
  // Electron expõe em display.label, os dois vêm do mesmo EDID) e
  // root\wmi#WmiMonitorBasicDisplayParams dá o tamanho físico em CENTÍMETROS
  // (MaxHorizontalImageSize/MaxVerticalImageSize) — junta os dois por
  // InstanceName e casa com os monitores do Electron pelo nome. Só Windows;
  // em qualquer falha (sem admin, classe não populada — comum em TVs/
  // projetores com EDID incompleto, monitor sem Plug-and-Play, etc.) volta
  // lista vazia e o cartão cai no tamanho físico fixo de sempre, sem quebrar
  // nada.
  async function getMonitorPhysicalSizes() {
    if (process.platform !== 'win32') return [];
    const script = [
      '$ids = Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorID -ErrorAction SilentlyContinue',
      '$params = Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBasicDisplayParams -ErrorAction SilentlyContinue',
      '$result = @()',
      'foreach ($id in $ids) {',
      "  $name = ($id.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ }) -join ''",
      '  $p = $params | Where-Object { $_.InstanceName -eq $id.InstanceName } | Select-Object -First 1',
      '  if ($p -and $p.MaxHorizontalImageSize -gt 0 -and $p.MaxVerticalImageSize -gt 0) {',
      '    $result += [PSCustomObject]@{ name = $name; widthCm = $p.MaxHorizontalImageSize; heightCm = $p.MaxVerticalImageSize }',
      '  }',
      '}',
      '$result | ConvertTo-Json -Compress',
    ].join('; ');

    const raw = await new Promise((resolve) => {
      require('child_process').execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true, timeout: 3000 },
        (err, stdout) => resolve(err ? '' : stdout)
      );
    });

    if (!raw || !raw.trim()) return [];
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((m) => m && m.name && m.widthCm > 0 && m.heightCm > 0)
        .map((m) => {
          const widthIn = m.widthCm / 2.54;
          const heightIn = m.heightCm / 2.54;
          return { name: String(m.name).trim(), diagonalInches: Math.sqrt(widthIn * widthIn + heightIn * heightIn) };
        });
    } catch (_) {
      return [];
    }
  }

  ipcMain.handle('screen:identify', async () => {
    const { BrowserWindow: BW } = require('electron');
    const allDisplays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const primaryScale = primary.scaleFactor || 1;
    const isLinux = process.platform === 'linux';
    const physicalSizes = await getMonitorPhysicalSizes();

    // Tamanho base do CARTÃO (não da janela) em pixels físicos (referência:
    // monitor primário) — fixo, não cresce com a resolução do monitor de
    // destino, pra o cartão parecer sempre igual ao que aparece no monitor
    // principal... EXCETO quando o monitor de destino é fisicamente muito
    // maior (telas de igreja, TV/projetor de 70"+): resolução sozinha não diz
    // nada sobre tamanho físico (uma TV de 70" e um monitor de 24" podem ter
    // a mesma resolução 1920x1080), então nesse caso o cartão precisa crescer
    // de verdade pra continuar legível à distância — ver getMonitorPhysicalSizes.
    const BASE_W_PHYS = 220;
    const BASE_H_PHYS = 140;
    const LARGE_SCREEN_THRESHOLD_IN = 70;
    const LARGE_SCREEN_REFERENCE_IN = 32; // tamanho "normal" onde BASE_W/H_PHYS já ficam certos
    const LARGE_SCREEN_MAX_MULTIPLIER = 3; // trava de bom-senso pra não virar um cartão absurdo em video walls

    let nonPrimaryIdx = 0;
    const wins = allDisplays.map((display) => {
      const { x, y, width, height } = display.bounds;
      const scale = display.scaleFactor || 1;

      // Casa esse monitor com o tamanho físico achado via WMI (mesmo nome
      // amigável de EDID que display.label também expõe) — sem correspondência
      // (TV/projetor sem EDID completo, outra plataforma, falha do WMI etc.),
      // sizeMultiplier fica 1 e o cartão usa o tamanho físico fixo de sempre.
      const matchedSize = display.label
        ? physicalSizes.find((m) => m.name.toLowerCase() === display.label.trim().toLowerCase())
        : null;
      const sizeMultiplier = (matchedSize && matchedSize.diagonalInches >= LARGE_SCREEN_THRESHOLD_IN)
        ? Math.min(matchedSize.diagonalInches / LARGE_SCREEN_REFERENCE_IN, LARGE_SCREEN_MAX_MULTIPLIER)
        : 1;

      // Converte pixels físicos (medidos na escala do monitor primário) para
      // DIP do monitor atual, mantendo o mesmo tamanho físico em qualquer tela
      // (ou o tamanho já ampliado por sizeMultiplier, numa tela grande).
      let cardW = Math.round(BASE_W_PHYS * sizeMultiplier * primaryScale / scale);
      let cardH = Math.round(BASE_H_PHYS * sizeMultiplier * primaryScale / scale);

      // Trava de segurança: o cartão nunca deve passar de metade do monitor
      // de destino (só entra em ação em monitores pequenos/incomuns).
      const maxW = width  / 2;
      const maxH = height / 2;
      const overflow = Math.max(cardW / maxW, cardH / maxH, 1);
      let fontScale = 1;
      if (overflow > 1) {
        cardW = Math.round(cardW / overflow);
        cardH = Math.round(cardH / overflow);
        fontScale = 1 / overflow;
      }

      const isPrimary = display.id === primary.id;
      const label = isPrimary ? 'Principal' : `Monitor ${++nonPrimaryIdx}`;
      const num   = isPrimary ? 0 : nonPrimaryIdx;
      // Nome/modelo real do monitor reportado pelo Windows (mesma fonte usada
      // em screen:get-all/deviceName, ver MonitorSelector.vue) — só aparece
      // quando o driver/EDID do monitor realmente expõe um nome; se não tiver,
      // o cartão mostra só número/papel/resolução como antes.
      const deviceName = display.label || '';

      // Fontes/borda/cantos no mesmo tamanho FÍSICO fixo do cartão do monitor
      // principal (ou ampliado por sizeMultiplier, numa tela grande) — como
      // cardW/cardH acima, precisam do mesmo fator primaryScale/scale (não só
      // o "fontScale" de segurança do overflow), senão em monitores com
      // scaleFactor bem diferente do principal (ex. TV/4K a 300% no Windows)
      // o texto/borda continuavam no tamanho DIP "cheio" enquanto o cartão em
      // volta encolhia pra caber no tamanho físico certo — cortando o texto
      // pra fora do cartão.
      const visualScale = (primaryScale / scale) * fontScale * sizeMultiplier;
      const fsNum   = Math.round(52  * visualScale);
      const fsLabel = Math.round(13  * visualScale);
      const fsRes   = Math.round(11  * visualScale);
      const fsDevice = Math.round(10.5 * visualScale);
      const border  = Math.max(1, Math.round(3  * visualScale));
      const radius  = Math.round(20  * visualScale);

      // No Linux, uma janela pequena flutuante não tem como pedir posição
      // global de forma confiável: no Wayland o protocolo simplesmente não dá
      // ao cliente controle sobre onde a janela aparece (o compositor decide
      // sozinho — normalmente centralizando no monitor com foco/cursor, daí o
      // 2º cartão "cascatear" do lado do 1º em vez de ir pro monitor certo); e
      // mesmo em X11 (GNOME/Mutter), o hint _NET_WM_WINDOW_TYPE_NOTIFICATION +
      // reforço de bounds não é suficiente pra todos os casos. A ÚNICA via já
      // comprovada nesse app pra cair no monitor certo no Linux é o mesmo
      // truque usado em createOutputWindow/createReturnWindow (electron/main.js):
      // pedir fullscreen NESSE monitor — o pedido de fullscreen carrega o
      // destino explicitamente, diferente de um simples setBounds/x/y. Por
      // isso, no Linux a janela cobre o monitor inteiro (transparente) e o
      // cartão pequeno fica centralizado dentro dela via CSS; no Windows/macOS
      // (onde o x/y do construtor já funciona) a janela continua do tamanho
      // exato do cartão, como antes.
      const winX = isLinux ? x : (x + Math.floor(width  / 2) - Math.floor(cardW / 2));
      const winY = isLinux ? y : (y + Math.floor(height / 2) - Math.floor(cardH / 2));
      const winW = isLinux ? width  : cardW;
      const winH = isLinux ? height : cardH;

      const win = new BW({
        x: winX, y: winY, width: winW, height: winH,
        frame: false, alwaysOnTop: true, skipTaskbar: true,
        transparent: true, backgroundColor: '#00000000',
        hasShadow: false, focusable: false,
        // No Linux, o tipo 'notification' (hint EWMH _NET_WM_WINDOW_TYPE_NOTIFICATION)
        // sinaliza pro WM (em sessões X11) que essa janela não deve entrar no
        // algoritmo normal de posicionamento/gerenciamento — mantido mesmo com
        // a janela agora cobrindo o monitor inteiro, pra continuar sem entrar
        // no alt-tab/gerenciamento normal (focusable:false, overlay efêmero).
        ...(isLinux ? { type: 'notification' } : {}),
        webPreferences: { nodeIntegration: false, contextIsolation: true },
        show: false,
      });

      win.once('ready-to-show', () => {
        if (win.isDestroyed()) return;
        win.setBounds({ x: winX, y: winY, width: winW, height: winH });
        if (isLinux) win.setFullScreen(true);
        win.show();
        // Linux: mesmo depois do setBounds/setFullScreen acima, o WM/compositor
        // pode reaplicar posição a qualquer momento após o show() (não num
        // delay previsível) — reforçamos em horários fixos E reagimos a
        // qualquer 'move' subsequente (mesmo padrão do nudgeBounds em
        // electron/main.js). A checagem de bounds atuais evita loop, só
        // reaplica quando a posição realmente divergiu do alvo.
        if (isLinux) {
          const target = { x: winX, y: winY, width: winW, height: winH };
          const matchesTarget = () => {
            if (win.isDestroyed()) return true;
            const b = win.getBounds();
            return b.x === target.x && b.y === target.y && b.width === target.width && b.height === target.height;
          };
          const reassert = () => {
            if (win.isDestroyed() || matchesTarget()) return;
            win.setBounds(target);
            win.setFullScreen(true);
          };
          for (const delay of [50, 150, 300, 600, 1000, 1500]) {
            setTimeout(reassert, delay);
          }
          win.on('move', reassert);
        }
      });

      const html = `<!DOCTYPE html>
<html style="margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;">
<body style="margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;
  display:flex;align-items:center;justify-content:center;">
  <div style="
    width:${cardW}px;height:${cardH}px;box-sizing:border-box;
    background:rgba(10,10,12,0.97);
    border:${border}px solid rgba(255,255,255,0.85);
    border-radius:${radius}px;
    box-shadow:0 0 0 ${Math.max(1, Math.round(1.5 * visualScale))}px rgba(0,0,0,0.7),inset 0 1px 0 rgba(255,255,255,0.1);
    display:flex;flex-direction:column;align-items:center;justify-content:center;
    color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
    <div style="font-size:${fsNum}px;font-weight:700;line-height:1;letter-spacing:-1px">${num}</div>
    <div style="font-size:${fsLabel}px;margin-top:${Math.round(8*visualScale)}px;opacity:0.85;font-weight:500">${label}</div>
    <div style="font-size:${fsRes}px;opacity:0.45;margin-top:${Math.round(4*visualScale)}px;letter-spacing:0.3px">${width}×${height}</div>
    ${deviceName ? `<div style="font-size:${fsDevice}px;opacity:0.6;margin-top:${Math.round(2*visualScale)}px;max-width:90%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${deviceName}</div>` : ''}
  </div>
</body></html>`;

      // cardW/cardH acima já convertem o tamanho físico-alvo (BASE_W_PHYS)
      // pra DIP correto de CADA monitor (ver comentário logo abaixo dessas
      // constantes) — o conteúdo HTML já nasce com esse mesmo tamanho em
      // width/height inline. Um setZoomFactor aqui em cima disso aplicaria a
      // MESMA correção de escala duas vezes: em monitores com scaleFactor
      // diferente do principal (ex. TVs/monitores 4K com 300% no Windows),
      // isso encolhia e cortava o cartão pro canto superior esquerdo da
      // janela (zoom não recentraliza o conteúdo, só escala a partir do
      // topo-esquerda) — só não aparecia no monitor principal porque ali o
      // zoom dava exatamente 1 (sem efeito). NÃO reintroduzir sem testar de
      // verdade num monitor com scaleFactor diferente do principal.
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      return win;
    });

    // Cada cartão criado aqui é uma janela alwaysOnTop nova (uma por monitor,
    // inclusive o do próprio painel do operador) — igual à saída/retorno (ver
    // nudgeRepaint/electron/main.js), isso perturba o compositor de GPU
    // compartilhado por todo o processo e pode deixar o painel do operador
    // com uma área do conteúdo presa num frame antigo/em branco. Reforça o
    // repaint tanto logo depois de mostrar os cartões quanto depois que eles
    // fecham sozinhos (mais uma perturbação, dessa vez de destruição).
    const nudgeMainRepaint = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      for (const delay of [0, 60, 150, 300]) {
        setTimeout(() => {
          if (!mainWindow.isDestroyed()) mainWindow.webContents.invalidate();
        }, delay);
      }
    };
    nudgeMainRepaint();

    setTimeout(() => {
      wins.forEach((w) => { if (!w.isDestroyed()) w.close(); });
      nudgeMainRepaint();
    }, 3000);

    return true;
  });

  // ── Banco de dados local ───────────────────────────────────────────────────
  const { net } = require('electron');

  // Localização de LEITURA: onde estão os arquivos originais do LouvorJA
  //   Dev       → userData
  //   Portátil  → PORTABLE_EXECUTABLE_DIR
  //   Instalado → pasta do .exe  (pode ser Program Files — read-only)
  const getInstallDir = () => {
    if (!app.isPackaged) return app.getPath('userData');
    if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
    return path.dirname(app.getPath('exe'));
  };

  // Base GRAVÁVEL — como o LouvorJA Delphi: usa a pasta do exe quando gravável.
  //   Dev       → userData
  //   Portátil  → PORTABLE_EXECUTABLE_DIR
  //   Instalado em qualquer local → pasta do exe (testa gravação em config/, não na raiz)
  //     O instalador NSIS concede acesso total a config/ mesmo em Program Files via icacls,
  //     então o teste correto é em exeDir/config/, não em exeDir/ diretamente.
  // Lazy singleton: calculado na primeira chamada, cacheado para evitar I/O repetido.
  // Pode ser limpo via ipc handler 'app:refresh-writable-base' se permissões mudarem.
  let _writableBaseCached = null;
  const getWritableBase = () => {
    if (_writableBaseCached) return _writableBaseCached;
    if (!app.isPackaged) return (_writableBaseCached = app.getPath('userData'));
    if (process.env.PORTABLE_EXECUTABLE_DIR) return (_writableBaseCached = process.env.PORTABLE_EXECUTABLE_DIR);
    const exeDir = path.dirname(app.getPath('exe'));
    try {
      // Testa escrita em exeDir/config/ — o NSIS concede acesso total a esta subpasta
      // mesmo quando exeDir é Program Files (onde a raiz é read-only para não-admins).
      const configDir = path.join(exeDir, 'config');
      if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true });
      const testFile = path.join(configDir, '.louvorja-write-test');
      fs.writeFileSync(testFile, '1');
      fs.unlinkSync(testFile);
      _writableBaseCached = exeDir;
    } catch (_) {
      _writableBaseCached = app.getPath('userData');
    }
    return _writableBaseCached;
  };

  ipcMain.handle('app:refresh-writable-base', () => {
    _writableBaseCached = null; // força reavaliação na próxima chamada
    return getWritableBase();
  });

  // Pasta de JSONs: sempre gravável (ou pasta customizada pelo usuário)
  const getDbDir = () => Store.get('db_local_folder') || path.join(getWritableBase(), 'db');

  // Catálogo em espanhol (Bíblia, músicas e álbuns; IDs na faixa 9xxx, ver
  // scripts/import-bible-es.js e scripts/import-albuns-es.mjs) -- só existe em
  // disco, nunca no SQLite nem na API.
  const isSpanishContentFile = (filename) =>
    /^(es_(bible_(book|version)|musics|categories|hymnal)|bible_10\d\d_|album_9\d{3,4}$|music_9\d{5,6}$)/.test(filename);

  const esCategoriesHasAlbums = (cats) =>
    Array.isArray(cats) && cats.some((c) => Array.isArray(c?.albums) && c.albums.length > 0);

  // Monta es_categories a partir dos album_9xxx.json do disco (coletâneas em
  // espanhol importadas por scripts/import-albuns-es.mjs). O hinário
  // (album_9000) não entra: tem módulo próprio.
  const buildEsCategoriesFromAlbums = (dbDir) => {
    try {
      // Mesmas categorias do catálogo em português: CDs anuais e a série
      // Adoradores (álbum com categories: ["collection.worshipers"]).
      const cats = {
        aym: { id_category: 90, name: 'CDs Oficiales/Año', slug: 'aym', order: 10, albums: [] },
        worshipers: { id_category: 91, name: 'Adoradores', slug: 'worshipers', order: 12, albums: [] },
      };
      for (const f of fs.readdirSync(dbDir)) {
        const m = /^album_(9\d{3,4})\.json$/.exec(f);
        if (!m || m[1] === '9000') continue;
        let a;
        try { a = JSON.parse(fs.readFileSync(path.join(dbDir, f), 'utf8')); } catch (_) { continue; }
        if (!a || !Array.isArray(a.musics) || !a.musics.length) continue;
        const slug = (a.categories || []).map((c) => String(c).replace(/^collection\./, '')).find((s) => cats[s]) || 'aym';
        // "es/2024 y 2025 - Maranata" → subtítulo "2024 y 2025", ordena pelo último ano
        const years = /(\d{4}(?:\s*y\s*\d{4})?)\s*-/.exec(a.folder_name || '')?.[1] || '';
        const year = years.slice(-4);
        const serie = Number(/(\d+)\s*$/.exec(a.name || '')?.[1] || 1);
        cats[slug].albums.push({
          id_album: a.id_album || Number(m[1]),
          name: a.name || '',
          color: a.color || '#385F73',
          url_image: a.url_image || '',
          subtitle: slug === 'aym' ? years : '',
          // CDs anuais: mais novos primeiro (mesma ordem do catálogo empacotado).
          // Adoradores: pela numeração do álbum (Adoradores, 2, 3…).
          order: slug === 'aym'
            ? (year ? 10000 - Number(year) : 10000 + Number(m[1]))
            : serie,
        });
      }
      const out = Object.values(cats).filter((c) => c.albums.length);
      return out.length ? out : null;
    } catch (e) {
      console.warn('[IPC] es_categories (reconstrução):', e.message);
      return null;
    }
  };

  // Busca e cacheia o JSON de uma música quando ele ainda não existe em disco.
  // Usado pela verificação de arquivos (files:scan-*): sem isso, uma música cujo
  // music_<id>.json nunca foi salvo localmente (comum com o Modo Offline ativo,
  // que só lê do disco e nunca busca/cacheia dados novos) é silenciosamente
  // ignorada pelo scan — os áudios/imagens dela nunca são reportados como
  // faltando. Aqui tentamos buscar da API (se houver dbBaseUrl/conexão); se
  // falhar, mantém o comportamento anterior de pular a música.
  const ensureMusicJsonCached = async (dbDir, dbBaseUrl, token, musicId) => {
    const mFile = path.join(dbDir, `music_${musicId}.json`);
    if (fs.existsSync(mFile)) {
      try { return JSON.parse(fs.readFileSync(mFile, 'utf8')); }
      catch (_) { /* cai para nova busca abaixo */ }
    }
    if (!dbBaseUrl) return null;
    try {
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const resp = await net.fetch(`${dbBaseUrl}/music_${musicId}?${date}`, {
        headers: token ? { 'Api-Token': token } : {},
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
      fs.writeFileSync(mFile, JSON.stringify(data), 'utf8');
      return data;
    } catch (_) {
      return null;
    }
  };

  // Lê o JSON de um álbum do cache local, ou busca na API como fallback (SEM
  // persistir em disco). Usado por files:check-albums-complete para avaliar
  // álbuns que nunca passaram pelo fluxo de download do app — um álbum com
  // todos os arquivos já presentes (ex: instalação legada do LouvorJA Delphi)
  // precisa ser reconhecido como completo mesmo sem o album_<id>.json em cache.
  // Não grava o JSON buscado em disco de propósito: isso faria o álbum
  // aparecer em "Meus Downloads" só por ter sido exibido na aba Coletâneas.
  const ensureAlbumJsonCached = async (dbDir, dbBaseUrl, token, albumId) => {
    const aFile = path.join(dbDir, `album_${albumId}.json`);
    if (fs.existsSync(aFile)) {
      try { return JSON.parse(fs.readFileSync(aFile, 'utf8')); }
      catch (_) { /* cai para busca na API abaixo */ }
    }
    if (!dbBaseUrl) return null;
    try {
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const resp = await net.fetch(`${dbBaseUrl}/album_${albumId}?${date}`, {
        headers: token ? { 'Api-Token': token } : {},
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    }
  };

  ipcMain.handle('db:get-local-folder', () => Store.get('db_local_folder', null));

  ipcMain.handle('db:set-local-folder', (_, folderPath) => {
    if (folderPath) {
      Store.set('db_local_folder', folderPath);
    } else {
      Store.remove('db_local_folder');
    }
    return true;
  });

  ipcMain.handle('db:local-exists', (_, filename) => {
    // SQLite aberto tem precedência sobre os JSON em disco
    if (sqliteReader.isOpen()) {
      const data = sqliteReader.get(filename);
      if (data !== null) return true;
    }
    return fs.existsSync(path.join(getDbDir(), `${filename}.json`));
  });

  ipcMain.handle('db:local-get', async (_, filename) => {
    // Auto-open do SQLite ainda em andamento (ver trySqliteAutoOpen acima) —
    // espera terminar antes de decidir a fonte, senão essa leitura cairia pro
    // JSON só por ter chegado alguns segundos cedo demais.
    if (!sqliteReader.isOpen() && _sqliteAutoOpenPromise) {
      await _sqliteAutoOpenPromise;
      _sqliteAutoOpenPromise = null; // já resolvida — próximas chamadas checam isOpen() direto
    }

    // 0. Bíblia em espanhol (importada por scripts/import-bible-es.js) vive só
    // em JSON -- antes do SQLite, que devolveria vazio pra IDs que não existem
    // nele.
    if (isSpanishContentFile(filename)) {
      let data = null;
      try {
        const fp = path.join(getDbDir(), `${filename}.json`);
        if (fs.existsSync(fp)) data = JSON.parse(fs.readFileSync(fp, 'utf8'));
      } catch (e) {
        console.error('[IPC] db:local-get JSON error:', e.message);
      }
      // Coletâneas em espanhol: se a lista vier sem álbuns (arquivo trocado
      // pela versão da API, que não tem os álbuns 9xxx), monta a partir dos
      // album_9xxx.json que estão no disco.
      if (filename === 'es_categories' && !esCategoriesHasAlbums(data)) {
        const rebuilt = buildEsCategoriesFromAlbums(getDbDir());
        if (rebuilt) return rebuilt;
      }
      if (data) return data;
    }

    // 1. Leitura direta do SQLite — fonte primária quando config/database.db está aberto
    if (sqliteReader.isOpen()) {
      try {
        const data = sqliteReader.get(filename);
        if (data !== null) return data;
      } catch (e) {
        console.warn('[IPC] db:local-get SQLite falhou para', filename, '—', e.message, '— tentando JSON');
      }
    }

    // 2. Fallback: arquivo JSON em disco (db/ — downloads da API ou importação manual)
    try {
      const fp = path.join(getDbDir(), `${filename}.json`);
      if (!fs.existsSync(fp)) return null;
      return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (e) {
      console.error('[IPC] db:local-get JSON error:', e.message);
      return null;
    }
  });

  ipcMain.handle('db:local-save', (_, filename, data) => {
    invalidateLocalList();
    try {
      const dir = getDbDir();
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${filename}.json`), JSON.stringify(data), 'utf8');
      return true;
    } catch (e) {
      console.error('[IPC] db:local-save error:', e.message);
      return false;
    }
  });

  // Versão do conteúdo já conhecida localmente (gravada por
  // 'sqlite:check-db-update' acima) — não faz nenhuma chamada de rede, ao
  // contrário do antigo `$database.get("config")` que dependia de uma rota
  // remota "/config" que não existe mais na API (só `/params?type=env`, ver
  // fetchRemoteDbVersion acima). Usado pelo rodapé só para exibição.
  ipcMain.handle('db:get-version', () => {
    return localDbVersion();
  });

  // Lista os JSONs da pasta db com o tamanho de cada um. A pasta passa de 15
  // mil arquivos (capítulos da Bíblia, músicas): o statSync um por um travava
  // o processo principal (~0,6 s, e todas as janelas junto) a cada abertura do
  // Centro de Download. Agora é assíncrono e reaproveita o resultado enquanto
  // a pasta não mudar (mtime da pasta — criar/apagar arquivo muda) por até 15 s.
  let localListCache = null; // { dir, mtimeMs, at, list }
  const invalidateLocalList = () => { localListCache = null; };
  ipcMain.handle('db:local-list', async () => {
    try {
      const dir = getDbDir();
      let dirStat;
      try { dirStat = await fs.promises.stat(dir); } catch (_) { return []; }
      const c = localListCache;
      if (c && c.dir === dir && c.mtimeMs === dirStat.mtimeMs && Date.now() - c.at < 15000) return c.list;
      const names = (await fs.promises.readdir(dir)).filter(f => f.endsWith('.json'));
      const list = new Array(names.length);
      let next = 0;
      const worker = async () => {
        while (next < names.length) {
          const i = next++;
          let size = 0;
          try { size = (await fs.promises.stat(path.join(dir, names[i]))).size; } catch (_) { /* sumiu */ }
          list[i] = { name: names[i].slice(0, -5), size };
        }
      };
      await Promise.all(Array.from({ length: 32 }, worker));
      localListCache = { dir, mtimeMs: dirStat.mtimeMs, at: Date.now(), list };
      return list;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('db:local-delete', (_, filename) => {
    invalidateLocalList();
    try {
      const fp = path.join(getDbDir(), `${filename}.json`);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      return true;
    } catch (e) {
      return false;
    }
  });

  ipcMain.handle('db:local-clear', () => {
    invalidateLocalList();
    try {
      const dir = getDbDir();
      if (fs.existsSync(dir)) {
        fs.readdirSync(dir).forEach(f => {
          try { fs.unlinkSync(path.join(dir, f)); } catch (_) {}
        });
      }
      return true;
    } catch (e) {
      return false;
    }
  });

  ipcMain.handle('db:local-download', async (_, filename, url, token) => {
    try {
      const response = await net.fetch(url, {
        headers: token ? { 'Api-Token': token } : {},
      });
      if (!response.ok) {
        console.error(`[IPC] db:local-download HTTP ${response.status} para ${filename}`);
        return false;
      }
      let data;
      try {
        data = await response.json();
      } catch (parseErr) {
        console.error(`[IPC] db:local-download resposta inválida (não-JSON) para ${filename}:`, parseErr.message);
        return false;
      }
      const dir = getDbDir();
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      // Catálogo em espanhol só existe no disco: a versão da API (ex.:
      // es_categories sem os álbuns 9xxx) não pode sobrescrever a local.
      if (isSpanishContentFile(filename) && fs.existsSync(path.join(dir, `${filename}.json`))) return true;
      fs.writeFileSync(path.join(dir, `${filename}.json`), JSON.stringify(data), 'utf8');
      return true;
    } catch (e) {
      console.error('[IPC] db:local-download error:', e.message);
      return false;
    }
  });

  // ── Estrutura de pastas config/ ───────────────────────────────────────────
  const CONFIG_SUBFOLDERS = ['capas', 'fontes', 'ico', 'imagens', 'musicas', 'server'];

  // config/ para LEITURA: instalação original (pode ser Program Files)
  const getConfigDir = () => path.join(getInstallDir(), 'config');

  // config/ para GRAVAÇÃO: sempre gravável (userData ou portátil)
  const getWritableConfigDir = () => path.join(getWritableBase(), 'config');

  // Sanitiza o nome do álbum para uso como nome de pasta no Windows
  const sanitizeDir = (name) =>
    (name || 'Desconhecido')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 80) || 'Desconhecido';

  // Músicas ficam em subpastas por álbum; capas e imagens são flat (estrutura LouvorJA Delphi)
  // writable=true → aponta para pasta gravável (userData); false → instalação original
  const getAutoMediaDir  = (albumName, writable = false) => {
    const base = writable ? getWritableConfigDir() : getConfigDir();
    if (albumName?.startsWith('es/')) {
      return path.join(base, 'musicas', 'es', sanitizeDir(albumName.slice(3)));
    }
    return albumName ? path.join(base, 'musicas', sanitizeDir(albumName)) : path.join(base, 'musicas');
  };
  const getAutoImagesDir = (writable = false) => path.join(writable ? getWritableConfigDir() : getConfigDir(), 'imagens');
  const getAutoCapasDir  = (writable = false) => path.join(writable ? getWritableConfigDir() : getConfigDir(), 'capas');

  // Verifica existência num ou mais diretórios (para encontrar arquivos tanto na instalação quanto no userData)
  const fileExistsIn = (filename, ...dirs) =>
    dirs.some(d => d && fs.existsSync(path.join(d, filename)));

  // Cria as subpastas base no diretório GRAVÁVEL (nunca Program Files)
  const initConfigFolders = () => {
    const configDir = getWritableConfigDir();
    for (const sub of CONFIG_SUBFOLDERS) {
      const p = path.join(configDir, sub);
      if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    }
  };
  initConfigFolders();

  // ── Helpers de mídia para SQLiteReader ────────────────────────────────────
  // Retorna a pasta config/ do banco Delphi aberto (ex: C:\LouvorJA\config).
  // É o parent do database.db que o usuário selecionou.
  const getSqliteConfigDir = () => {
    const p = sqliteReader.getPath();
    return p ? path.dirname(p) : null;
  };

  // Monta o objeto mediaDirs como arrays de diretórios por tipo, incluindo:
  //   • pasta gravável do app (downloads feitos pelo app)
  //   • pasta de instalação do app (fallback build anterior)
  //   • pasta config/ da instalação Delphi (config\capas, config\musicas, config\imagens)
  const buildSqliteMediaDirs = (dbPath) => {
    const configDir = dbPath ? path.dirname(dbPath) : getSqliteConfigDir();
    const delphiCapas   = configDir ? path.join(configDir, 'capas')   : null;
    const delphiMusicas = configDir ? path.join(configDir, 'musicas') : null;
    const delphiImagens = configDir ? path.join(configDir, 'imagens') : null;
    return {
      capasDirs:   [getAutoCapasDir(true),        getAutoCapasDir(false),        delphiCapas].filter(Boolean),
      musicasDirs: [getAutoMediaDir(null, true),   getAutoMediaDir(null, false),  delphiMusicas].filter(Boolean),
      imagensDirs: [getAutoImagesDir(true),        getAutoImagesDir(false),       delphiImagens].filter(Boolean),
    };
  };

  // Tenta abrir o SQLite configurado (persiste entre sessões via Store).
  // Na primeira execução sem caminho salvo, auto-detecta config/database.db do LouvorJA Delphi.
  // sql.js é assíncrono (carrega WASM) — dispara em background sem bloquear o IPC.
  const trySqliteAutoOpen = async () => {
    // 1. Caminho salvo em sessão anterior
    const saved = Store.get('sqlite_db_path');
    if (saved && fs.existsSync(saved)) {
      try {
        await sqliteReader.open(saved, buildSqliteMediaDirs(saved));
        console.log('[IPC] SQLite auto-aberto:', saved);
        return;
      } catch (e) {
        console.warn('[IPC] Falha ao auto-abrir SQLite salvo:', e.message);
      }
    }

    // 2. Primeira execução: detecta config/database.db do LouvorJA Delphi
    const autoCandidates = [
      path.join(getInstallDir(),   'config', 'database.db'),
      path.join(getWritableBase(), 'config', 'database.db'),
    ];
    for (const p of autoCandidates) {
      if (fs.existsSync(p)) {
        try {
          await sqliteReader.open(p, buildSqliteMediaDirs(p));
          Store.set('sqlite_db_path', p);
          console.log('[IPC] SQLite auto-detectado na inicialização:', p);
          return;
        } catch (e) {
          console.warn('[IPC] Falha ao auto-detectar SQLite em', p, ':', e.message);
        }
      }
    }
  };
  // db:local-get (abaixo) espera essa mesma Promise antes de cair pro JSON —
  // sem isso, os primeiros dbLocalGet do boot da renderer (categorias/músicas/
  // bíblia, disparados quase que imediatamente após a janela abrir) corriam na
  // frente do open() (sql.js carrega o WASM + lê um database.db de ~90MB pra
  // memória, o que pode levar alguns segundos) e liam pro JSON em db/ — que
  // pode nem existir ainda, ou ser um snapshot obsoleto de uma importação
  // anterior (ver 'sqlite:import') — mesmo com o SQLite prestes a ficar pronto.
  let _sqliteAutoOpenPromise = trySqliteAutoOpen().catch(() => {});

  // ── Handlers SQLite direto ────────────────────────────────────────────────

  /** Abre um arquivo .db SQLite como fonte primária de dados. */
  ipcMain.handle('sqlite:open-path', async (_, dbPath) => {
    if (!dbPath || !fs.existsSync(dbPath)) {
      return { success: false, error: 'Arquivo não encontrado: ' + dbPath };
    }
    try {
      await sqliteReader.open(dbPath, buildSqliteMediaDirs(dbPath));
      Store.set('sqlite_db_path', dbPath);
      return { success: true, path: dbPath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  /** Fecha o SQLite e remove da configuração. */
  ipcMain.handle('sqlite:unload', () => {
    sqliteReader.close();
    Store.remove('sqlite_db_path');
    return true;
  });

  /** Retorna estado atual do SQLiteReader. */
  ipcMain.handle('sqlite:status', () => ({
    available:    sqliteReader.isAvailable(),
    open:         sqliteReader.isOpen(),
    path:         sqliteReader.getPath(),
  }));

  /**
   * Auto-detecta um database.db em locais padrão do LouvorJA:
   *   1. config/database.db junto ao exe (instalação Delphi)
   *   2. database.db na pasta gravável
   *   3. userData/database.db
   */
  ipcMain.handle('sqlite:auto-detect', async () => {
    const candidates = [
      path.join(getInstallDir(),         'config', 'database.db'),
      path.join(getWritableBase(),       'config', 'database.db'),
      path.join(getWritableBase(),       'database.db'),
      path.join(app.getPath('userData'), 'database.db'),
    ];

    for (const p of candidates) {
      if (fs.existsSync(p)) {
        try {
          await sqliteReader.open(p, buildSqliteMediaDirs());
          Store.set('sqlite_db_path', p);
          console.log('[IPC] sqlite:auto-detect encontrou:', p);
          return { found: true, path: p };
        } catch (e) {
          console.warn('[IPC] sqlite:auto-detect falha em', p, ':', e.message);
        }
      }
    }
    return { found: false, reason: 'Nenhum database.db encontrado.' };
  });

  // Strip query params, decodifica URL encoding e sanitiza para caminho local.
  // Ex: "/musics/pt/2017%20-%20Eu%20Creio/Arquivo.mp3" → "Arquivo.mp3"
  const safeBasename = (raw) => {
    if (!raw) return '';
    let clean = raw.replace(/\\/g, '/').split('?')[0].split('#')[0];
    try { clean = decodeURIComponent(clean); } catch (_) { /* mantém original se decode falhar */ }
    return path.basename(clean).trim();
  };

  // Converte caminho absoluto para URL file:// com encoding de caracteres
  // especiais. Usa o pathToFileURL nativo do Node em vez de montar a string
  // na mão — a versão anterior prefixava 'file:///' incondicionalmente, o
  // que só dá certo no Windows (caminho não começa com "/"); em macOS/Linux
  // (caminho absoluto já começa com "/") o resultado ficava com 4 barras
  // ("file:////home/...", inválido) em vez de 3. pathToFileURL trata os dois
  // formatos corretamente.
  const toLocalFileUrl = (absPath) => pathToFileURL(absPath).href;

  // Busca recursiva por nome de arquivo em uma árvore de diretórios.
  // Usado para musicas que ficam em subpastas com nomes do SQLite
  // (ex: config/musicas/1992 - Brilha Jesus/) que podem diferir do nome do álbum no JSON.
  // Listagem de pasta com cache curto: a verificação de arquivos procura
  // milhares de nomes nas mesmas pastas em sequência — sem isto cada arquivo
  // faltando relia a árvore inteira do disco (era o que deixava a verificação
  // do catálogo em espanhol lenta). 1,5 s basta para uma varredura e não deixa
  // um download recém-terminado "invisível" por muito tempo.
  const _dirCache = new Map();
  const readDirCached = (dir) => {
    const now = Date.now();
    const hit = _dirCache.get(dir);
    if (hit && now - hit.at < 1500) return hit.entries;
    let entries = null;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { entries = null; }
    if (_dirCache.size > 5000) _dirCache.clear();
    _dirCache.set(dir, { at: now, entries });
    return entries;
  };

  const findFileInTree = (dir, filename) => {
    if (!filename || !dir) return null;
    const lower = filename.toLowerCase();
    try {
      const entries = readDirCached(dir);
      if (!entries) return null;
      // 1. Busca flat primeiro (mais rápido)
      for (const e of entries) {
        if (e.isFile() && e.name.toLowerCase() === lower) return path.join(dir, e.name);
      }
      // 2. Busca nas subpastas (ex: musicas/Hinário Adventista/)
      for (const e of entries) {
        if (e.isDirectory()) {
          const found = findFileInTree(path.join(dir, e.name), filename);
          if (found) return found;
        }
      }
    } catch (_) {}
    return null;
  };

  // Encontra arquivo por nome:
  // - Flat em writableDir (capas, imagens, ou musicas já baixadas)
  // - Recursivo em readOnlyTree (musicas da instalação original com subpastas do SQLite)
  const findLocalFile = (filename, writableDir, readOnlyDir, recursive = false) => {
    if (!filename) return null;
    // 1. Flat na pasta gravável
    const w = path.join(writableDir, filename);
    if (fs.existsSync(w)) return w;
    if (!readOnlyDir) return null;
    // 2. Flat ou recursivo na instalação original
    if (!recursive) {
      const r = path.join(readOnlyDir, filename);
      return fs.existsSync(r) ? r : null;
    }
    return findFileInTree(readOnlyDir, filename);
  };

  // ── Protocolo app-local:// ────────────────────────────────────────────────
  // Serve arquivos de config/ da instalação (capas, imagens, musicas) de forma
  // independente do caminho de instalação (E:\, C:\Program Files\, etc.)
  // Exemplo: app-local://capas/2026.bmp → config/capas/2026.bmp na instalação
  (() => {
    const { protocol: _p } = require('electron');
    const IMG_MIME = { '.bmp':'image/bmp','.jpg':'image/jpeg','.jpeg':'image/jpeg',
                       '.png':'image/png','.gif':'image/gif','.webp':'image/webp' };
    const AUD_MIME = { '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.aac':'audio/aac' };

    _p.handle('app-local', async (request) => {
      try {
        const url      = new URL(request.url);
        const folder   = url.hostname;                                    // 'capas', 'imagens', 'musicas'
        const filename = decodeURIComponent(url.pathname.replace(/^\//, '')); // '2026.bmp'
        const subpath  = path.join(folder, filename);
        const ext      = path.extname(filename).toLowerCase();
        const mime     = IMG_MIME[ext] || AUD_MIME[ext] || 'application/octet-stream';

        // 1. Arquivo local: pasta gravável (userData) ou instalação original.
        //    Inclui app.getPath('userData') como fallback para imagens baixadas em dev
        //    ou quando o exe foi movido para outro diretório após o download.
        //    Para musicas, usa busca recursiva pois ficam em subpastas (ANO - ALBUM).
        const userDataConfigDir = path.join(app.getPath('userData'), 'config');
        const delphiConfigDir   = getSqliteConfigDir(); // pasta config/ da instalação Delphi
        const baseDirs = [getWritableConfigDir(), userDataConfigDir, getConfigDir()];
        if (delphiConfigDir) baseDirs.push(delphiConfigDir);
        if (folder === 'musicas') {
          // 1. Caminho exato primeiro (com a subpasta do álbum, ex: "2024 - Maranata/Maranata.mp3")
          //    — mesma lógica usada abaixo pras outras pastas (capas/imagens).
          for (const base of baseDirs) {
            const p = path.join(base, subpath);
            if (fs.existsSync(p)) {
              return new Response(fs.readFileSync(p), { headers: { 'Content-Type': mime } });
            }
          }

          // 2. Fallback: a subpasta do álbum no disco pode divergir da do banco —
          //    busca recursiva, mas RESTRITA à própria subpasta do álbum esperada.
          //    Nunca varre a raiz de "musicas" inteira por nome de arquivo: títulos
          //    genéricos ("Maranata.mp3", "Prefixo de Louvor.mp3" etc.) se repetem em
          //    dezenas de álbuns diferentes no catálogo — uma busca ampla encontraria
          //    a primeira ocorrência de QUALQUER álbum, tocando a gravação errada
          //    (era exatamente isso que fazia o álbum "2024 - Maranata" tocar a
          //    "Maranata" de outro álbum).
          const albumFolder = path.dirname(filename);
          const baseName    = path.basename(filename);
          for (const base of baseDirs) {
            const musicasRoot = path.join(base, 'musicas');
            const scopedDir   = albumFolder && albumFolder !== '.' ? path.join(musicasRoot, albumFolder) : musicasRoot;
            const found = findFileInTree(scopedDir, baseName);
            if (found) {
              return new Response(fs.readFileSync(found), { headers: { 'Content-Type': mime } });
            }
          }
        } else {
          for (const base of baseDirs) {
            const p = path.join(base, subpath);
            if (fs.existsSync(p)) {
              return new Response(fs.readFileSync(p), { headers: { 'Content-Type': mime } });
            }
          }
        }

        // 2. Não encontrado localmente → busca na API.
        //    Mapeamento: capas→covers | imagens→images | musicas→musics/pt
        {
          const apiFolder = folder === 'capas'   ? 'covers'   :
                            folder === 'imagens' ? 'images'   :
                            folder === 'musicas' ? 'musics/pt' : folder;
          // filename pode ter subpasta: "2017 - Eu Creio/Arquivo.mp3"
          const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
          const filesBase   = (_remoteFilesBaseUrl || process.env.VITE_URL_FILES || 'https://files.louvorja.com.br').replace(/\/$/, '');
          const apiUrl      = `${filesBase}/${apiFolder}/${encodedPath}`;
          const resp = await net.fetch(apiUrl).catch(() => null);
          if (resp?.ok) return resp;
        }
      } catch (_) {}
      return new Response('Not Found', { status: 404 });
    });
  })();

  // Verifica se uma URL local (file:// ou app-local://) aponta para arquivo válido
  const fileUrlExists = (url) => {
    if (!url) return false;
    if (url.startsWith('app-local://')) {
      try {
        const rel = url.slice('app-local://'.length).split('?')[0].split('#')[0];
        const slash = rel.indexOf('/');
        if (slash < 0) return false;
        const folder = rel.slice(0, slash);
        const restPath = decodeURIComponent(rel.slice(slash + 1)); // ex: "2017 - Eu Creio/Arquivo.mp3"
        const name = path.basename(restPath);
        if (!name) return false;
        const userDataConfigDir2 = path.join(app.getPath('userData'), 'config');
        const delphiConfigDir2   = getSqliteConfigDir();
        const baseDirs2 = [getWritableConfigDir(), userDataConfigDir2, getConfigDir()];
        if (delphiConfigDir2) baseDirs2.push(delphiConfigDir2);
        if (folder === 'imagens' || folder === 'capas') {
          for (const base of baseDirs2) {
            if (fs.existsSync(path.join(base, folder, name))) return true;
          }
          return false;
        }
        if (folder === 'musicas') {
          // Subpasta do álbum (ex: "2017 - Eu Creio") — restringe a busca a ela,
          // nunca varre a raiz de "musicas" inteira por nome de arquivo (mesmo
          // motivo do media:resolve-file/syncLocalFileUrls: títulos genéricos se
          // repetem em dezenas de álbuns diferentes no catálogo).
          const albumFolder = path.dirname(restPath);
          const scopedExists = (root) => {
            if (albumFolder && albumFolder !== '.') {
              return !!findFileInTree(path.join(root, albumFolder), name);
            }
            return !!findFileInTree(root, name);
          };
          // Pasta customizada do usuário (mesma prioridade do media:resolve-file)
          const userMediaFolder = Store.get('media_base_folder');
          if (userMediaFolder && scopedExists(userMediaFolder)) return true;
          for (const base of baseDirs2) {
            if (scopedExists(path.join(base, 'musicas'))) return true;
          }
          return false;
        }
        return false;
      } catch (_) { return false; }
    }
    if (!url.startsWith('file:///')) return false;
    try {
      const p = decodeURIComponent(url.slice(8)).replace(/\//g, path.sep);
      return fs.existsSync(p);
    } catch (_) { return false; }
  };

  // Extrai a subpasta do álbum (ANO - ALBUM) do URL de uma música.
  // Ex: "https://api.louvorja.com.br/file/musics/pt/2017 - Eu Creio/Arquivo.mp3"
  //     → "2017 - Eu Creio"
  const extractFolderFromMusicUrl = (url) => {
    if (!url) return null;
    const norm = url.replace(/\\/g, '/');
    const m = norm.match(/\/musics?(?:\/[a-z]{2})?\/([^/?#]+)\//i);
    return m ? decodeURIComponent(m[1]) : null;
  };

  // Áudio das releases do GitHub (tiagoadv7/louvorja-audios, tag "es-2004" ou
  // "es-2022-2023") → subpasta local do álbum em espanhol ("es/2004 - …",
  // "es/2022 y 2023 - …"). Restringe a busca do arquivo a ela: nomes genéricos
  // ("Maranata.mp3") existem também nos álbuns em português.
  const _ghFolderCache = new Map();
  const githubReleaseFolder = (url) => {
    const m = /louvorja-audios\/releases\/download\/es-(\d{4}(?:-\d{4})*)\//i.exec(String(url || ''));
    if (!m) return null;
    if (_ghFolderCache.has(m[1])) return _ghFolderCache.get(m[1]);
    const prefix = m[1].split('-').join(' y ') + ' -';
    let found = null;
    for (const base of [getAutoMediaDir(null, true), getAutoMediaDir()]) {
      try {
        const dir = fs.readdirSync(path.join(base, 'es')).find((d) => d.startsWith(prefix));
        if (dir) { found = `es/${dir}`; break; }
      } catch (_) { /* pasta inexistente */ }
    }
    // Sem a pasta ainda: devolve um nome que não existe, para a busca não cair
    // na varredura ampla (que acharia o arquivo de mesmo nome de outro álbum)
    const result = found || `es/${prefix}`;
    if (found) _ghFolderCache.set(m[1], result);
    return result;
  };

  // Após downloads, re-escaneia e atualiza URLs file:// nos JSONs do db/.
  // Capas e imagens → flat em config/capas/ e config/imagens/
  // Músicas → busca recursiva em config/musicas/ (subpastas com nomes do SQLite Delphi,
  //           ex: "1992 - Brilha Jesus/", "Hinário Adventista/", "Adoradores 2/")
  // onlyAlbumFiles (opcional): só esses album_*.json — a verificação de arquivos
  // passa os álbuns que acabou de varrer (ex.: só os 23 em espanhol), em vez de
  // reprocessar o banco inteiro (milhares de JSON, ~10 s com o app parado).
  // musicCache (opcional): Map id_music → JSON já lido pela verificação, para não ler de novo.
  async function syncLocalFileUrls(dbDir, onlyAlbumFiles = null, musicCache = null) {
    if (!fs.existsSync(dbDir)) return;
    // Mesmo endereço checado uma vez só por execução (os slides do hinário
    // repetem as mesmas imagens de fundo em centenas de músicas)
    const _memo = new Map();
    const existsMemo = (url) => {
      if (!url) return false;
      if (!_memo.has(url)) _memo.set(url, fileUrlExists(url));
      return _memo.get(url);
    };

    const capasW  = getAutoCapasDir(true);             // writable flat (userData)
    const capasR  = getAutoCapasDir();                  // read-only flat (install)
    const imgsW   = getAutoImagesDir(true);             // writable flat
    const imgsR   = getAutoImagesDir();                 // read-only flat
    const musicasW = getAutoMediaDir(null, true);       // writable musicas root
    const musicasR = getAutoMediaDir();                 // read-only musicas root (Delphi structure)

    const albumFiles = Array.isArray(onlyAlbumFiles)
      ? onlyAlbumFiles
      : fs.readdirSync(dbDir).filter(f => f.startsWith('album_') && f.endsWith('.json'));
    for (const af of albumFiles) {
      // Cede a vez entre um álbum e outro: o processo principal continua
      // respondendo às janelas durante a atualização
      await new Promise(resolve => setImmediate(resolve));
      const afPath = path.join(dbDir, af);
      let albumData;
      try { albumData = JSON.parse(fs.readFileSync(afPath, 'utf8')); } catch (_) { continue; }

      let changed = false;

      // ── Capa do álbum: usa app-local:// para ser independente do caminho ──
      // Só grava se o endereço mudar de fato: o arquivo faltando já estava como
      // app-local:// e era regravado igual a cada verificação (centenas de JSON
      // no catálogo em espanhol — boa parte da lentidão)
      if (!existsMemo(albumData.url_image)) {
        const capaName = safeBasename(albumData.url_image);
        const next = capaName ? `app-local://capas/${encodeURIComponent(capaName)}` : null;
        if (next && next !== albumData.url_image) {
          albumData.url_image = next;
          changed = true;
        }
      }

      // ── Músicas ────────────────────────────────────────────────────────────
      for (const m of (albumData.musics || [])) {
        const mPath = path.join(dbDir, `music_${m.id_music}.json`);
        let md = musicCache?.get(String(m.id_music)) || null;
        if (!md) {
          if (!fs.existsSync(mPath)) continue;
          try { md = JSON.parse(fs.readFileSync(mPath, 'utf8')); } catch (_) { continue; }
        }
        let mChanged = false;

        // url_music — se encontrado localmente: file:// (acesso direto, mais rápido).
        // Se não encontrado: app-local://musicas/folder/nome — protocolo serve ou busca na API.
        const resolveAudioUrl = (rawUrl) => {
          if (!rawUrl || rawUrl.startsWith('app-local://musicas/') || existsMemo(rawUrl)) return rawUrl; // já é local
          const name = safeBasename(rawUrl);
          if (!name) return rawUrl;
          const folder = extractFolderFromMusicUrl(rawUrl);

          // 1. Tenta a subpasta do álbum específica primeiro — evita pegar por engano
          //    o arquivo de mesmo nome de OUTRO álbum (títulos genéricos como
          //    "Maranata.mp3"/"Prefixo de Louvor.mp3" se repetem em dezenas de álbuns
          //    diferentes no catálogo).
          if (folder) {
            const scopedW = path.join(musicasW, folder, name);
            const scopedR = path.join(musicasR, folder, name);
            if (fs.existsSync(scopedW)) return toLocalFileUrl(scopedW);
            if (fs.existsSync(scopedR)) return toLocalFileUrl(scopedR);
          }

          // 2. Fallback: busca recursiva, mas RESTRITA à própria subpasta do álbum
          //    esperada (pode ter sido reorganizada no disco) — nunca varre a raiz
          //    de "musicas" inteira por nome de arquivo. Títulos genéricos
          //    ("Maranata.mp3", "Prefixo de Louvor.mp3" etc.) se repetem em dezenas
          //    de álbuns diferentes; uma busca ampla gravaria permanentemente no JSON
          //    o file:// de OUTRO álbum, e como o topo desta função (fileUrlExists)
          //    passaria a considerar isso "já local", o erro nunca se corrigiria sozinho.
          if (folder) {
            const found = findFileInTree(path.join(musicasW, folder), name)
                       || findFileInTree(path.join(musicasR, folder), name);
            if (found) return toLocalFileUrl(found);
          }

          // 3. Não encontrado localmente — app-local:// com a subpasta conhecida
          if (folder) return `app-local://musicas/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`;
          return rawUrl; // mantém API URL
        };

        const nextMusic = resolveAudioUrl(md.url_music);
        if (md.url_music !== nextMusic) { md.url_music = nextMusic; mChanged = true; }
        const nextInstr = resolveAudioUrl(md.url_instrumental_music);
        if (md.url_instrumental_music !== nextInstr) { md.url_instrumental_music = nextInstr; mChanged = true; }

        // url_image do topo da música (imagem padrão usada quando slide não tem imagem própria)
        if (md.url_image && !existsMemo(md.url_image)) {
          const imgName = safeBasename(md.url_image);
          const next = imgName ? `app-local://imagens/${encodeURIComponent(imgName)}` : null;
          if (next && next !== md.url_image) {
            md.url_image = next;
            mChanged = true;
          }
        }

        // url_image dos slides/letras: suporta AMBAS as estruturas da API:
        //   • md.slides  → formato interno (gerado pelo sqlite-reader / gerar-banco-json)
        //   • md.lyric   → formato direto da API (array com {url_image, lyric, time, ...})
        // app-local:// → protocolo serve do disco ou busca na API (transparente).
        const slideItems = Array.isArray(md.slides) ? md.slides
                         : Array.isArray(md.lyric)  ? md.lyric
                         : (md.lyric && typeof md.lyric === 'object' ? Object.values(md.lyric) : []);

        for (const s of slideItems) {
          if (s?.url_image && !existsMemo(s.url_image)) {
            const imgName = safeBasename(s.url_image);
            const next = imgName ? `app-local://imagens/${encodeURIComponent(imgName)}` : null;
            if (next && next !== s.url_image) {
              s.url_image = next;
              mChanged = true;
            }
          }
        }

        if (mChanged) {
          try { fs.writeFileSync(mPath, JSON.stringify(md), 'utf8'); } catch (_) {}
        }
      }

      if (changed) {
        try { fs.writeFileSync(afPath, JSON.stringify(albumData), 'utf8'); } catch (_) {}
      }
    }

    // ── Atualiza pt_categories.json: substitui URLs relativas (/covers/...) ──
    // por file:// locais quando o arquivo existe (para funcionar em modo offline)
    const catFile = path.join(dbDir, 'pt_categories.json');
    if (fs.existsSync(catFile)) {
      try {
        const cats = JSON.parse(fs.readFileSync(catFile, 'utf8'));
        let catChanged = false;
        cats.forEach(cat => {
          (cat.albums || []).forEach(album => {
            if (!existsMemo(album.url_image)) {
              const coverName = safeBasename(album.url_image);
              // Converte para app-local:// → independente do caminho de instalação
              const next = coverName ? `app-local://capas/${encodeURIComponent(coverName)}` : null;
              if (next && next !== album.url_image) {
                album.url_image = next;
                catChanged = true;
              }
            }
          });
        });
        if (catChanged) fs.writeFileSync(catFile, JSON.stringify(cats), 'utf8');
      } catch (_) {}
    }
  }

  // overwrite=false → skip existing files (returns 'skipped'); overwrite=true → always write
  const downloadBinary = async (url, destPath, hdrs = {}, overwrite = false) => {
    try {
      if (!overwrite && fs.existsSync(destPath)) return 'skipped';
      const resp = await net.fetch(url, Object.keys(hdrs).length ? { headers: hdrs } : {});
      if (!resp.ok) { console.warn('[IPC] downloadBinary HTTP', resp.status, url); return false; }
      const buffer = Buffer.from(await resp.arrayBuffer());
      if (!buffer.length) { console.warn('[IPC] downloadBinary empty body:', url); return false; }
      const dir = path.dirname(destPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(destPath, buffer);
      return true;
    } catch (e) {
      console.error('[IPC] downloadBinary error:', e.message, '| url:', url);
      return false;
    }
  };

  const resolveFileUrl = (raw, filesBaseUrl) => {
    if (!raw) return null;
    const cleanRaw = raw.split('?')[0].split('#')[0];
    if (cleanRaw.startsWith('http://') || cleanRaw.startsWith('https://')) return cleanRaw;

    const base = (filesBaseUrl || '').replace(/\/$/, '');

    // Mapeamento de pastas locais → pastas da API (FileController.php do servidor)
    // capas   → covers  |  imagens → images  |  musicas → musics/pt
    const mapFolder = (f) => {
      if (f === 'capas')   return 'covers';
      if (f === 'imagens') return 'images';
      if (f === 'musicas') return 'musics/pt';
      return f;
    };

    // app-local://folder/filename → ${filesBaseUrl}/apiFolder/filename
    if (cleanRaw.startsWith('app-local://')) {
      const rel = cleanRaw.slice('app-local://'.length);
      const slash = rel.indexOf('/');
      if (slash >= 0) {
        const folder = rel.slice(0, slash);
        const file   = rel.slice(slash + 1);
        return `${base}/${mapFolder(folder)}/${file}`;
      }
      return `${base}/${rel}`;
    }

    // file:// caminho local → extrai config/pasta/... → mapeia pasta → monta URL da API
    if (cleanRaw.startsWith('file:')) {
      try {
        const noProto = cleanRaw.replace(/^file:\/+/i, '');
        const m = noProto.match(/\/config\/([^/?#]+)\/(.+)$/i);
        if (m) return `${base}/${mapFolder(m[1])}/${m[2]}`;
      } catch (_) {}
      return null;
    }

    return base + (cleanRaw.startsWith('/') ? '' : '/') + cleanRaw;
  };

  // overwrite=true → replace existing binary files; overwrite=false → skip them
  ipcMain.handle('album:download-full', async (event, albumId, dbBaseUrl, filesBaseUrl, token, overwrite = false) => {
    const headers = token ? { 'Api-Token': token } : {};
    const dbDir   = getDbDir();
    const date    = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const stats   = { json: 0, audio: 0, images: 0, skipped: 0, errors: 0 };
    let   folderName = null; // definido após ler o JSON do álbum; declarado aqui para ficar visível no closure `dl` abaixo

    const send = (current, total, message, step = 'progress') => {
      try { event.sender.send('album:download-progress', { albumId, step, total, current, message }); } catch (_) {}
    };

    // Helper que identifica o tipo de pasta destino para busca local
    const detectFileType = (destDir) => {
      const d = destDir.replace(/\\/g, '/').toLowerCase();
      if (d.includes('/capas'))   return 'cover';
      if (d.includes('/imagens')) return 'image';
      if (d.includes('/musicas')) return 'audio';
      return 'other';
    };

    const dl = async (raw, destDir) => {
      const name = safeBasename(raw);
      if (!name) return 'skip-noname';

      const destPath = path.join(destDir, name);

      // 1. Já existe no destino gravável → pula
      if (!overwrite && fs.existsSync(destPath)) return 'skipped';

      // 2. Já existe na instalação original (config/ do Delphi) → pula
      //    Evita re-baixar arquivos que já estão localmente em outra pasta.
      if (!overwrite) {
        const type = detectFileType(destDir);
        let foundLocal = false;
        if (type === 'audio') {
          // Busca recursiva em musicas/ gravável e somente-leitura, mas restrita à
          // subpasta do PRÓPRIO álbum (mesma lógica de files:scan-missing, ver
          // comentário em fileExists logo abaixo em ipc.js): títulos genéricos
          // ("Maranata.mp3" etc.) se repetem em dezenas de álbuns diferentes — buscar
          // no musicas/ inteiro fazia o download pular a música do álbum atual só
          // porque uma faixa de MESMO NOME já existia baixada de outro álbum.
          foundLocal = !!findFileInTree(getAutoMediaDir(folderName, true), name)
                    || !!findFileInTree(getAutoMediaDir(folderName), name);
        } else if (type === 'cover') {
          foundLocal = fs.existsSync(path.join(getAutoCapasDir(), name))
                    || fs.existsSync(path.join(getAutoCapasDir(true), name));
        } else if (type === 'image') {
          foundLocal = fs.existsSync(path.join(getAutoImagesDir(), name))
                    || fs.existsSync(path.join(getAutoImagesDir(true), name));
        }
        if (foundLocal) return 'skipped';
      }

      const url = resolveFileUrl(raw, filesBaseUrl);
      if (!url) return false;
      return downloadBinary(url, destPath, headers, overwrite);
    };

    // Álbuns em espanhol (ids 9000+): só existem no banco local — o servidor
    // não os conhece. Os áudios cantados estão nas releases do GitHub
    // (tiagoadv7/louvorja-audios, tag es-ANO) e os playbacks vêm do servidor
    // em português. Baixa cada arquivo para a pasta que a URL dele indica,
    // sem reescrever os JSON (a URL do GitHub continua valendo como reserva).
    const localAlbumPath = path.join(dbDir, `album_${albumId}.json`);
    if (Number(albumId) >= 9000 && fs.existsSync(localAlbumPath)) {
      try {
        const albumData = JSON.parse(fs.readFileSync(localAlbumPath, 'utf8'));
        folderName = albumData.folder_name || albumData.name || `album_${albumId}`;
        const albumAudioDir = getAutoMediaDir(folderName, true);
        const musics = albumData.musics || [];
        const grandTotal = 1 + musics.length;
        let done = 1;
        send(done, grandTotal, `Baixando ${musics.length} músicas...`);
        if (albumData.url_image && !fileUrlExists(albumData.url_image)) {
          const r = await dl(albumData.url_image, getAutoCapasDir(true));
          if (r === true) stats.images++;
          else if (r === 'skipped') stats.skipped++;
        }

        // Pasta de destino de um áudio: release do GitHub → pasta do álbum em
        // espanhol; servidor/app-local → a subpasta que a própria URL indica
        // (é onde media:resolve-file e a verificação de álbum procuram).
        const audioTarget = (raw) => {
          const clean = String(raw).split('?')[0].split('#')[0];
          if (/^https?:\/\//i.test(clean) && !/louvorja\.com\.br/i.test(clean)) {
            return { dir: albumAudioDir, url: clean, hdrs: {} };
          }
          let sub = extractFolderFromMusicUrl(clean);
          if (!sub && clean.startsWith('app-local://musicas/')) {
            const rest = clean.slice('app-local://musicas/'.length).split('/');
            if (rest.length > 1) sub = rest.slice(0, -1).map((s) => decodeURIComponent(s)).join('/');
          }
          const dir = sub ? path.join(getAutoMediaDir(null, true), ...sub.split('/')) : albumAudioDir;
          return { dir, url: resolveFileUrl(clean, filesBaseUrl), hdrs: headers };
        };

        for (let i = 0; i < musics.length; i++) {
          const m = musics[i];
          send(done, grandTotal, `[${i + 1}/${musics.length}] ${m.name || `Música ${m.id_music}`}`);
          let md = null;
          try { md = JSON.parse(fs.readFileSync(path.join(dbDir, `music_${m.id_music}.json`), 'utf8')); } catch (_) { /* */ }
          if (!md) { stats.errors++; done++; continue; }
          // Imagens (fundo da música e dos slides) que faltam: tenta o servidor.
          // As geradas para o espanhol (es_*.jpg) não estão lá — ficam como
          // estão (o slide usa o fundo padrão).
          const slideList = Array.isArray(md.slides) ? md.slides
            : (md.lyric && typeof md.lyric === 'object' ? Object.values(md.lyric) : []);
          for (const raw of new Set([md.url_image, ...slideList.map((s) => s?.url_image)].filter(Boolean))) {
            if (fileUrlExists(raw) || /\/es_[0-9a-f]+\.\w+$/i.test(String(raw).split('?')[0])) continue;
            const r = await dl(raw, getAutoImagesDir(true));
            if (r === true) stats.images++;
            else if (r === 'skipped') stats.skipped++;
          }
          for (const key of ['url_music', 'url_instrumental_music']) {
            const raw = md[key];
            if (!raw) continue;
            // Já tem o arquivo (em qualquer pasta que o player encontre)
            if (!overwrite && (fileUrlExists(raw) || resolveLocalAudioFile(raw))) { stats.skipped++; continue; }
            const t = audioTarget(raw);
            const name = safeBasename(raw);
            if (!t.url || !name) { stats.errors++; continue; }
            const r = await downloadBinary(t.url, path.join(t.dir, name), t.hdrs, overwrite);
            if (r === true) stats.audio++;
            else if (r === 'skipped') stats.skipped++;
            else stats.errors++;
          }
          done++;
        }
        const resumo = `${stats.audio} áudios, ${stats.skipped} já existentes, ${stats.errors} indisponíveis`;
        send(grandTotal, grandTotal, `Concluído! (${resumo})`, 'done');
        return { success: true, stats, albumName: folderName };
      } catch (e) {
        console.error('[IPC] album:download-full (local) error:', e.message);
        return { success: false, error: e.message };
      }
    }

    try {
      // 1. Album JSON
      const albumResp = await net.fetch(`${dbBaseUrl}/album_${albumId}?${date}`, { headers });
      if (!albumResp.ok) return { success: false, error: `HTTP ${albumResp.status}` };
      const albumData = await albumResp.json();
      if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
      fs.writeFileSync(path.join(dbDir, `album_${albumId}.json`), JSON.stringify(albumData), 'utf8');
      stats.json++;

      // Pastas específicas por álbum
      const albumName = albumData.name || `album_${albumId}`;

      // Tenta extrair "ANO - ALBUM" do URL da primeira música (campo url_music ou similar)
      // Formato típico: "/musics/pt/2017 - Eu Creio/Arquivo.mp3"
      const extractFolderFromUrl = (url) => {
        if (!url) return null;
        const norm = url.replace(/\\/g, '/');
        const m = norm.match(/\/musics?(?:\/[a-z]{2})?\/([^/]+)\//i);
        return m ? decodeURIComponent(m[1]) : null;
      };

      // Determina folderName: folder_name com ano > banco > URL das músicas > albumName
      folderName = resolveAlbumFolder(albumData, dbDir) || albumName;
      // Se folderName parece não ter ano (não começa com 4 dígitos), tenta extrair da URL
      if (!/^\d{4}\s*-/.test(folderName) && albumData.musics?.length) {
        // Verifica nos url_music das músicas (se já tiver no album JSON)
        for (const m of albumData.musics) {
          const extracted = extractFolderFromUrl(m.url_music || m.url);
          if (extracted && /^\d{4}\s*-/.test(extracted)) { folderName = extracted; break; }
        }
      }
      // Destinos sempre graváveis (userData/config/..., nunca Program Files)
      const capasDir  = getAutoCapasDir(true);               // flat, writable
      let   audioDir  = getAutoMediaDir(folderName, true);   // subpasta "ANO - ALBUM" (atualizada na 1ª música)
      const imagesDir = getAutoImagesDir(true);              // flat, writable

      const musics     = albumData.musics || [];
      const hasCover   = !!albumData.url_image;
      const grandTotal = 1 + (hasCover ? 1 : 0) + musics.length;
      let done = 1;

      send(done, grandTotal, hasCover ? 'Baixando capa do álbum...' : `Baixando ${musics.length} músicas...`);

      // 2. Capa do álbum → config/capas/ (flat, writable)
      if (albumData.url_image) {
        const r = await dl(albumData.url_image, capasDir);
        if (r === true)       stats.images++;
        else if (r === 'skipped') stats.skipped++;
        else {
          // 'skip-noname' (URL sem basename) ou false (erro HTTP/rede)
          console.warn('[IPC] album:download-full capa falhou:', albumData.url_image, '| result:', r);
          stats.errors++;
        }
        done++;
        send(done, grandTotal, `Baixando ${musics.length} músicas...`);
      }

      // 3. Músicas → config/musicas/{albumName}/ e config/imagens/{albumName}/
      const total = musics.length;
      for (let i = 0; i < total; i++) {
        const m = musics[i];
        send(done, grandTotal, `[${i + 1}/${total}] ${m.name || `Música ${m.id_music}`}`);

        const musicResp = await net.fetch(`${dbBaseUrl}/music_${m.id_music}?${date}`, { headers });
        if (!musicResp.ok) { stats.errors++; done++; continue; }

        const md = await musicResp.json();
        fs.writeFileSync(path.join(dbDir, `music_${m.id_music}.json`), JSON.stringify(md), 'utf8');
        stats.json++;

        // Na 1ª música: detecta a pasta real (ANO - ALBUM) a partir de url_music.
        // O álbum JSON só tem {id,track,name} — o url_music está no music JSON individual.
        // Ex: "https://api.louvorja.com.br/file/musics/pt/2017 - Eu Creio/Arquivo.mp3"
        if (i === 0 && md.url_music) {
          const detected = extractFolderFromUrl(md.url_music);
          if (detected && detected !== folderName) {
            folderName = detected;
            audioDir   = getAutoMediaDir(folderName, true);
            console.log(`[IPC] album:download-full pasta corrigida para "${folderName}"`);
          }
        }

        // Áudio
        for (const key of ['url_music', 'url_instrumental_music']) {
          if (!md[key]) continue;
          const r = await dl(md[key], audioDir);
          if (r === true) stats.audio++;
          else if (r === 'skipped') stats.skipped++;
          else if (r === false) stats.errors++;
        }

        // Imagens de slide (suporta 'slides' array e 'lyric' objeto)
        const slideList = Array.isArray(md.slides)
          ? md.slides
          : (md.lyric && typeof md.lyric === 'object' ? Object.values(md.lyric) : []);
        const allImages = [md.url_image, ...slideList.map(s => s?.url_image)].filter(Boolean);
        for (const raw of allImages) {
          const r = await dl(raw, imagesDir);
          if (r === true) stats.images++;
          else if (r === 'skipped') stats.skipped++;
          else if (r === false) stats.errors++;
        }

        done++;
      }

      const resumo = `${stats.json} json, ${stats.images} imagens, ${stats.audio} áudios, ${stats.skipped} ignorados, ${stats.errors} erros`;
      send(grandTotal, grandTotal, `Concluído! (${resumo})`, 'done');

      // Converte URLs HTTP nos JSONs para app-local:// após o download,
      // garantindo acesso offline independente do caminho de instalação.
      try { await syncLocalFileUrls(dbDir); } catch (_) {}

      return { success: true, stats, albumName: folderName };
    } catch (e) {
      console.error('[IPC] album:download-full error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // ── Diálogos ───────────────────────────────────────────────────────────────
  ipcMain.handle('dialog:message', async (_, options) => {
    const result = await dialog.showMessageBox(mainWindow, {
      type: options.type || 'info',
      title: options.title || 'LouvorJA',
      message: options.message || '',
      detail: options.detail || '',
      buttons: options.buttons || ['OK'],
      defaultId: 0,
      cancelId: options.buttons ? options.buttons.length - 1 : 0,
    });
    return result.response;
  });

  // ── Arquivos de mídia locais ──────────────────────────────────────────────
  const AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.aac', '.m4a', '.flac', '.wma'];

  function scanMediaFolder(dir, maxDepth = 2, depth = 0) {
    let results = [];
    try {
      for (const item of fs.readdirSync(dir)) {
        const full = path.join(dir, item);
        const stat = fs.statSync(full);
        if (stat.isDirectory() && depth < maxDepth) {
          results = results.concat(scanMediaFolder(full, maxDepth, depth + 1));
        } else if (AUDIO_EXTS.includes(path.extname(item).toLowerCase())) {
          results.push(item);
        }
      }
    } catch (_) {}
    return results;
  }

  ipcMain.handle('media:get-base-folder', () => Store.get('media_base_folder', null));

  ipcMain.handle('media:set-base-folder', (_, folderPath) => {
    Store.set('media_base_folder', folderPath || null);
    resolveFileCache.clear();
    return true;
  });

  ipcMain.handle('media:scan-folder', (_, folderPath) => {
    if (!folderPath || !fs.existsSync(folderPath)) return { count: 0 };
    const files = scanMediaFolder(folderPath);
    return { count: files.length };
  });

  // Converte path absoluto em file:// URL — mesmo motivo de toLocalFileUrl
  // acima (pathToFileURL nativo em vez de montar a string na mão, que dava
  // "file:////..." com 4 barras em macOS/Linux). Vira o src de <audio> pra
  // tocar música local (ver src/helpers/Media.js), então um path errado
  // aqui silenciosamente não tocava nada em vez de dar erro óbvio.
  const toFileUrl = (absPath) => pathToFileURL(absPath).href;

  // Cacheia só resolucões que ACHARAM o arquivo — nunca "não encontrado", pra
  // um download que termina no meio da sessão continuar sendo resolvido
  // certo na próxima chamada, sem precisar invalidar o cache manualmente.
  // Sem isso, tocar a mesma música de novo (comum numa liturgia, indo e
  // voltando entre itens) repetia a varredura recursiva de pastas inteira
  // a cada play — no modo offline, sem stream pra "esconder" essa demora
  // atrás do carregamento de rede, ficava bem perceptível.
  const resolveFileCache = new Map();

  const resolveLocalAudioFile = (filename) => {
    if (!filename) return null;
    if (resolveFileCache.has(filename)) return resolveFileCache.get(filename);

    // Se já chegou um file:// resolvido (ex: sqlite-reader.js já achou o arquivo
    // certo, dentro da subpasta certa do álbum) e ele realmente existe, usa direto
    // — sem isso, a busca por basename abaixo (que ignora de qual álbum é o
    // arquivo) podia SOBRESCREVER um resultado já correto com o arquivo de mesmo
    // nome de OUTRO álbum. Era exatamente isso que fazia o álbum "2024 - Maranata"
    // tocar a "Maranata" de outro álbum mesmo com sqlite-reader.js já certo.
    if (filename.startsWith('file://')) {
      if (fileUrlExists(filename)) return filename;
    }

    const name = safeBasename(filename);
    if (!name) return null;
    // Pasta do álbum, se dá pra extrair da URL (ex: API .../musics/pt/2017 - Eu Creio/...)
    // — usada pra priorizar a busca na subpasta certa antes de cair pra busca ampla.
    const folder = extractFolderFromMusicUrl(filename) || githubReleaseFolder(filename);

    const search = (dir, depth) => {
      if (!dir || !fs.existsSync(dir)) return null;
      try {
        // withFileTypes: sem um statSync por arquivo (a pasta tem centenas de músicas)
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, item.name);
          if (item.isDirectory() && depth < 2) {
            const r = search(full, depth + 1);
            if (r) return r;
          } else if (item.name.toLowerCase() === name.toLowerCase()) {
            return full;
          }
        }
      } catch (_) {}
      return null;
    };

    // Busca restrita à subpasta do álbum esperada, quando conhecida — NUNCA cai
    // pra busca ampla em "baseDir" inteiro nesse caso. Títulos genéricos
    // ("Maranata.mp3"/"Prefixo de Louvor.mp3") se repetem em dezenas de álbuns
    // diferentes no catálogo; uma busca ampla pegaria a primeira ocorrência de
    // QUALQUER álbum, tocando a gravação errada (era exatamente isso que fazia o
    // álbum "2024 - Maranata" tocar a "Maranata" de outro álbum). Só faz a busca
    // ampla como último recurso quando a URL não permite identificar o álbum.
    const searchScoped = (baseDir) => {
      if (!baseDir) return null;
      if (folder) {
        const scopedDir = path.join(baseDir, folder);
        const exact = path.join(scopedDir, name);
        if (fs.existsSync(exact)) return exact;
        return search(scopedDir, 0);
      }
      return search(baseDir, 0);
    };

    const cacheAndReturn = (absPath) => {
      const url = toFileUrl(absPath);
      resolveFileCache.set(filename, url);
      return url;
    };

    // Caminho file:// que não existe nesta máquina (ex.: banco do instalador com o
    // caminho de quem gerou o pacote): procura o mesmo caminho relativo a
    // "config/musicas" da instalação atual, depois o nome dentro da pasta do álbum.
    if (filename.startsWith('file://')) {
      try {
        const local = decodeURIComponent(new URL(filename).pathname).replace(/^\/([A-Za-z]:)/, '$1');
        const rel = local.replace(/\\/g, '/').match(/\/musicas\/(.+)$/i);
        if (rel) {
          const base = getAutoMediaDir(null, true);
          const exact = path.join(base, ...rel[1].split('/'));
          if (fs.existsSync(exact)) return cacheAndReturn(exact);
          const found = search(path.dirname(exact), 0);
          if (found) return cacheAndReturn(found);
        }
      } catch (_) { /* caminho inválido: segue sem arquivo local */ }
      return null;
    }

    // 1. Pasta configurada pelo usuário
    const userFolder = Store.get('media_base_folder');
    if (userFolder) {
      const found = searchScoped(userFolder);
      if (found) return cacheAndReturn(found);
    }

    // 2. Pasta gravável (getWritableBase()/config/musicas/) — downloads do app
    const writableFound = searchScoped(getAutoMediaDir(null, true));
    if (writableFound) return cacheAndReturn(writableFound);

    // 3. userData/config/musicas/ — fallback para downloads feitos em dev ou build anterior
    const userDataMusicDir = path.join(app.getPath('userData'), 'config', 'musicas');
    if (userDataMusicDir !== getAutoMediaDir(null, true)) {
      const userDataFound = searchScoped(userDataMusicDir);
      if (userDataFound) return cacheAndReturn(userDataFound);
    }

    // 4. Pasta da instalação original (config/musicas/ com subpastas do Delphi)
    const installFound = searchScoped(getAutoMediaDir());
    if (installFound) return cacheAndReturn(installFound);

    // 5. Pasta config/ da instalação Delphi (config\musicas\ com subpastas por álbum)
    const delphiCfg = getSqliteConfigDir();
    if (delphiCfg) {
      const delphiFound = searchScoped(path.join(delphiCfg, 'musicas'));
      if (delphiFound) return cacheAndReturn(delphiFound);
    }

    return null;
  };
  ipcMain.handle('media:resolve-file', (_, filename) => resolveLocalAudioFile(filename));

  // Pasta "ANO - Álbum" de uma música baixada avulsa — mesma convenção do
  // download do álbum inteiro (resolveAlbumFolder). O renderer só conhece o
  // nome do álbum (sem o ano): usado direto, a música ia para
  // "musicas/Eu Creio/" em vez de "musicas/2017 - Eu Creio/", e o álbum
  // baixado depois ficava espalhado em duas pastas.
  const YEAR_OR_ES_FOLDER_RE = /^(es\/)?\d{4}/;
  function downloadFolderFromUrl(url) {
    const norm = String(url || '').replace(/\\/g, '/').split(/[?#]/)[0];
    const m = norm.match(/\/musics\/(pt|es)\/([^/]+)\//i)
      || norm.match(/^app-local:\/\/musicas\/((?:es\/)?)([^/]+)\//i)
      || norm.match(/\/config\/musicas\/((?:es\/)?)([^/]+)\//i);
    if (!m) return null;
    let folder = m[2];
    try { folder = decodeURIComponent(folder); } catch (_) { /* mantém */ }
    return (/^es\/?$/i.test(m[1]) ? 'es/' : '') + folder;
  }
  function readAlbumData(albumId) {
    if (!albumId) return null;
    try {
      const fp = path.join(getDbDir(), `album_${albumId}.json`);
      if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (_) { /* */ }
    try { if (sqliteReader.isOpen()) return sqliteReader.get(`album_${albumId}`) || null; } catch (_) { /* */ }
    return null;
  }
  // Ordem: pasta do álbum no banco (com ano) → pasta com ano na URL da música
  // (modo online, álbum fora do banco local) → nome do álbum (como antes).
  function resolveDownloadFolder({ url, albumId, albumName }) {
    const album = readAlbumData(albumId);
    const fromAlbum = album ? resolveAlbumFolder(album) : '';
    if (YEAR_OR_ES_FOLDER_RE.test(fromAlbum)) return fromAlbum;
    const fromUrl = downloadFolderFromUrl(url);
    if (fromUrl && YEAR_OR_ES_FOLDER_RE.test(fromUrl)) return fromUrl;
    return fromAlbum || albumName || null;
  }

  // Baixa um único arquivo de música (áudio/instrumental) sob demanda — usado pelo
  // prompt "Baixar Música" no modo online, sem precisar escanear o álbum inteiro.
  // Reaproveita resolveFileUrl/downloadBinary (mesmas usadas em files:download-missing)
  // e a mesma pasta do download do álbum inteiro ("ANO - Álbum", ver resolveDownloadFolder).
  ipcMain.handle('media:download-file', async (_, { url, albumId, albumName, filesBaseUrl, token } = {}) => {
    if (!url) return null;
    const name = safeBasename(url);
    if (!name) return null;
    try {
      const resolvedUrl = resolveFileUrl(url, filesBaseUrl);
      if (!resolvedUrl) return null;
      const folder = resolveDownloadFolder({ url, albumId, albumName });
      const dest = path.join(getAutoMediaDir(folder, true), name);
      const hdrs = token ? { 'Api-Token': token } : {};
      const ok = await downloadBinary(resolvedUrl, dest, hdrs, false);
      if (!ok) return null;
      try { await syncLocalFileUrls(getDbDir()); } catch (_) {}
      return toFileUrl(dest);
    } catch (e) {
      console.error('[IPC] media:download-file error:', e.message);
      return null;
    }
  });

  // Converte uma URL "app-local://…" (usada por músicas lidas do banco local/
  // SQLite legado, ver sqlite-reader.js) na URL remota real correspondente na
  // API, reaproveitando o mesmo mapeamento de pastas do download (resolveFileUrl)
  // — sem baixar nada, só pra tocar via streaming quando o arquivo local não
  // foi encontrado e o operador escolheu "Ouvir Online" (ver Media.js). Uma URL
  // já http(s):// volta inalterada (resolveFileUrl já trata esse caso).
  ipcMain.handle('media:resolve-remote-url', (_, url, filesBaseUrl) => resolveFileUrl(url, filesBaseUrl));

  // Áudio que o player do app não lê (ex.: AAC/WMA/ALAC): converte com o ffmpeg
  // instalado no computador (PATH ou o do WinGet) e guarda o resultado em cache.
  // Sem ffmpeg, devolve null e o SoundMaster mostra o aviso de formato.
  let ffmpegBin;
  const findFfmpeg = () => {
    if (ffmpegBin !== undefined) return ffmpegBin;
    const candidates = ['ffmpeg',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe') : null,
      'C:\\ffmpeg\\bin\\ffmpeg.exe'].filter(Boolean);
    ffmpegBin = null;
    for (const c of candidates) {
      try {
        if (spawnSync(c, ['-version'], { timeout: 5000, windowsHide: true }).status === 0) { ffmpegBin = c; break; }
      } catch (_) { /* tenta o próximo */ }
    }
    return ffmpegBin;
  };
  ipcMain.handle('audio:transcode', async (_e, filePath) => {
    const ff = findFfmpeg();
    if (!ff || !filePath) return null;
    let src = filePath;
    if (src.startsWith('file://')) { try { src = fileURLToPath(src); } catch (_) { return null; } }
    if (!fs.existsSync(src)) return null;
    const dir = path.join(app.getPath('userData'), 'cache', 'audio');
    fs.mkdirSync(dir, { recursive: true });
    const key = crypto.createHash('sha1').update(src + '|' + fs.statSync(src).mtimeMs).digest('hex');
    const out = path.join(dir, key + '.ogg');
    if (fs.existsSync(out)) return pathToFileURL(out).href;
    const ok = await new Promise((resolve) => {
      execFile(ff, ['-y', '-v', 'error', '-i', src, '-vn', '-c:a', 'libopus', '-b:a', '192k', out],
        { timeout: 180000, windowsHide: true }, (err) => resolve(!err));
    });
    if (!ok) { try { fs.unlinkSync(out); } catch (_) { /* */ } return null; }
    return pathToFileURL(out).href;
  });

  // ── Pasta de imagens locais ───────────────────────────────────────────────
  ipcMain.handle('media:get-images-folder', () => Store.get('media_images_folder', null));

  ipcMain.handle('media:set-images-folder', (_, folderPath) => {
    Store.set('media_images_folder', folderPath || null);
    return true;
  });

  ipcMain.handle('media:resolve-image', (_, filename) => {
    if (!filename) return null;
    const name = safeBasename(filename);
    if (!name) return null;

    // Retorna app-local:// em vez de file:// para evitar bloqueios do webSecurity
    // em produção. O protocolo app-local:// é privilegiado e acessa disco diretamente.
    const asAppLocal = (folder) => `app-local://${folder}/${encodeURIComponent(name)}`;

    function searchDir(dir, depth) {
      if (!dir || !fs.existsSync(dir)) return null;
      try {
        for (const item of fs.readdirSync(dir)) {
          const full = path.join(dir, item);
          const stat = fs.statSync(full);
          if (stat.isDirectory() && depth < 3) {
            const r = searchDir(full, depth + 1);
            if (r) return r;
          } else if (item.toLowerCase() === name.toLowerCase()) {
            return full;
          }
        }
      } catch (_) {}
      return null;
    }

    // Inclui userData como fallback para imagens baixadas em dev ou em build anterior.
    const userDataImgsDir  = path.join(app.getPath('userData'), 'config', 'imagens');
    const userDataCapasDir = path.join(app.getPath('userData'), 'config', 'capas');
    const delphiCfgImg    = getSqliteConfigDir();
    const delphiImgsDir   = delphiCfgImg ? path.join(delphiCfgImg, 'imagens') : null;
    const delphiCapasDir  = delphiCfgImg ? path.join(delphiCfgImg, 'capas')   : null;

    // Caminhos diretos O(1): imagens primeiro, depois capas
    const imgsDirs  = [getAutoImagesDir(true), userDataImgsDir, getAutoImagesDir(), delphiImgsDir].filter(Boolean);
    const capasDirs = [getAutoCapasDir(true),  userDataCapasDir, getAutoCapasDir(),  delphiCapasDir].filter(Boolean);
    for (const dir of imgsDirs) {
      if (fs.existsSync(path.join(dir, name))) return asAppLocal('imagens');
    }
    for (const dir of capasDirs) {
      if (fs.existsSync(path.join(dir, name))) return asAppLocal('capas');
    }

    // Pastas configuradas pelo usuário
    const imagesFolder = Store.get('media_images_folder');
    if (imagesFolder && searchDir(imagesFolder, 0)) return asAppLocal('imagens');

    const mediaFolder = Store.get('media_base_folder');
    if (mediaFolder && searchDir(mediaFolder, 0)) return asAppLocal('imagens');

    // Scan recursivo: imagens depois capas
    for (const dir of imgsDirs) {
      if (searchDir(dir, 0)) return asAppLocal('imagens');
    }
    for (const dir of capasDirs) {
      if (searchDir(dir, 0)) return asAppLocal('capas');
    }

    return null;
  });

  // ── Importação SQLite ─────────────────────────────────────────────────────
  ipcMain.handle('sqlite:import', async (event, { dbPath, capasPath }) => {
    const results = { categories: 0, musics: 0, lyrics: 0, images: 0, errors: [] };
    try {
      // ── Inicializa sql.js ────────────────────────────────────────────────
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs({ locateFile: () => resolveSqlWasm() });

      const buffer = fs.readFileSync(dbPath);
      const db = new SQL.Database(new Uint8Array(buffer));

      // Pastas de saída (sempre graváveis — nunca Program Files)
      const dbDir    = getDbDir();
      const capasDir = getAutoCapasDir(true);    // writable flat
      const imgsDir  = getAutoImagesDir(true);   // writable flat
      const musicDir = getAutoMediaDir(null, true); // writable base (sem álbum)
      for (const d of [dbDir, capasDir, imgsDir, musicDir]) {
        if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      }

      // helper: convert query to array of objects
      const query = (sql) => {
        const res = db.exec(sql);
        if (!res[0]) return [];
        const { columns, values } = res[0];
        return values.map(row => Object.fromEntries(columns.map((c, i) => [c, row[i]])));
      };

      // helper: get column names of a table
      const cols = (table) => {
        const res = db.exec(`PRAGMA table_info(${table})`);
        return res[0] ? res[0].values.map(r => r[1]) : [];
      };

      // helper: check if a table exists
      const hasTable = (table) => {
        const res = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`);
        return !!(res[0] && res[0].values.length);
      };

      // ── Valida tabelas obrigatórias ──────────────────────────────────────
      for (const t of ['categories', 'musics', 'lyrics']) {
        if (!hasTable(t)) throw new Error(`Banco inválido: tabela '${t}' não encontrada.`);
      }

      const hasCatAlbumsT   = hasTable('categories_albums');
      const hasAlbumsT      = hasTable('albums');
      const hasAlbumsMusicT = hasTable('albums_musics');

      const cCols  = cols('categories');
      const caCols = hasCatAlbumsT   ? cols('categories_albums') : [];
      const aCols  = hasAlbumsT      ? cols('albums')            : [];
      const mCols  = cols('musics');
      const amCols = hasAlbumsMusicT ? cols('albums_musics')     : [];
      const fCols  = cols('files');
      const lCols  = cols('lyrics');

      // ── 1. Categorias + Álbuns ───────────────────────────────────────────
      event.sender.send('sqlite:progress', { percent: 5, message: 'Lendo categorias e coletâneas...' });

      const hasCatLang  = cCols.includes('id_language');
      const hasCatOrder = cCols.includes('order');
      const hasCatSlug  = cCols.includes('slug');
      const hasCaOrder  = caCols.includes('order');
      const hasAColor   = aCols.includes('color');
      const hasAFileImg = aCols.includes('id_file_image');
      const hasFilesT   = hasTable('files');

      const cats = query(`
        SELECT c.id_category, c.name,
               ${hasCatOrder ? 'c."order"' : '0'} AS cat_order,
               ${hasCatSlug  ? 'c.slug'    : "NULL"} AS slug,
               ${hasCatAlbumsT ? 'ca.id_album, ca.name AS ca_name' : 'NULL AS id_album, NULL AS ca_name'},
               ${hasCatAlbumsT && hasCaOrder ? 'ca."order"' : '0'} AS album_order,
               ${hasAlbumsT ? 'a.name AS a_name' : "NULL AS a_name"},
               ${hasAlbumsT && hasAColor ? 'a.color' : "NULL"} AS color
               ${hasFilesT && hasAlbumsT && hasAFileImg ? ', f.file_name AS img_name' : ", NULL AS img_name"}
        FROM   categories c
        ${hasCatAlbumsT ? `LEFT JOIN categories_albums ca ON ca.id_category = c.id_category ${hasCatLang ? "AND ca.id_language = 'pt'" : ''}` : ''}
        ${hasAlbumsT    ? `LEFT JOIN albums a ON a.id_album = ${hasCatAlbumsT ? 'ca.id_album' : '0'} ${aCols.includes('id_language') ? "AND a.id_language = 'pt'" : ''}` : ''}
        ${hasFilesT && hasAlbumsT && hasAFileImg ? 'LEFT JOIN files f ON f.id_file = a.id_file_image' : ''}
        ${hasCatLang ? "WHERE c.id_language = 'pt'" : ''}
        ORDER BY cat_order, album_order
      `);

      // albumMap: id_album → { id_album, name, url_image, order } para gerar album_{id}.json depois
      const albumMap = {};
      const catMap = {};
      cats.forEach(r => {
        if (!catMap[r.id_category]) {
          catMap[r.id_category] = { id_category: r.id_category, name: r.name, order: r.cat_order || 0, slug: r.slug || '', albums: [] };
        }
        if (r.id_album) {
          const imgFile  = r.img_name || '';
          // Procura a capa na pasta gravável (userData) E na instalação original
          const imgFullW = imgFile ? path.join(capasDir, imgFile) : '';           // writable
          const imgFullR = imgFile ? path.join(getAutoCapasDir(), imgFile) : '';  // read-only
          // Usa app-local:// → independente do caminho de instalação
          // O protocolo handler resolve config/capas/{imgFile} na pasta correta em tempo real
          const imgUrl = imgFile ? `app-local://capas/${encodeURIComponent(imgFile)}` : '';

          const albumEntry = {
            id_album:  r.id_album,
            name:      r.a_name || r.ca_name,
            subtitle:  r.ca_name || '',
            color:     r.color || '#555555',
            url_image: imgUrl,
            order:     r.album_order || 0,
          };
          catMap[r.id_category].albums.push(albumEntry);

          if (!albumMap[r.id_album]) {
            albumMap[r.id_album] = { id_album: r.id_album, name: albumEntry.name, url_image: imgUrl, musics: [] };
          }
        }
      });
      fs.writeFileSync(path.join(dbDir, 'pt_categories.json'), JSON.stringify(Object.values(catMap)), 'utf8');
      results.categories = Object.keys(catMap).length;

      // ── 2. Músicas ───────────────────────────────────────────────────────
      event.sender.send('sqlite:progress', { percent: 25, message: 'Lendo músicas...' });

      const hasMInstr  = mCols.includes('id_file_instrumental_music');
      const hasMFileMu = mCols.includes('id_file_music');
      const hasAmTrack = amCols.includes('track');
      const hasFDir    = fCols.includes('dir');
      const hasMuLang  = mCols.includes('id_language');

      const mRows = query(`
        SELECT m.id_music, m.name,
               ${hasMInstr ? 'm.id_file_instrumental_music' : '0 AS id_file_instrumental_music'},
               ${hasAlbumsMusicT ? 'am.id_album' : 'NULL AS id_album'},
               ${hasAlbumsMusicT && hasAmTrack ? 'am.track' : '0 AS track'},
               ${hasAlbumsT ? 'a.name AS a_name' : "NULL AS a_name"}
               ${hasFilesT && hasMFileMu           ? ', f.file_name AS aud_name'   : ", NULL AS aud_name"}
               ${hasFilesT && hasMFileMu && hasFDir ? ', f.dir AS aud_dir'          : ", NULL AS aud_dir"}
               ${hasFilesT && hasMInstr            ? ', fi.file_name AS instr_name' : ", NULL AS instr_name"}
               ${hasFilesT && hasMInstr && hasFDir  ? ', fi.dir AS instr_dir'        : ", NULL AS instr_dir"}
        FROM musics m
        ${hasAlbumsMusicT ? 'LEFT JOIN albums_musics am ON am.id_music = m.id_music' : ''}
        ${hasAlbumsT ? `LEFT JOIN albums a ON a.id_album = ${hasAlbumsMusicT ? 'am.id_album' : '0'} ${aCols.includes('id_language') ? "AND a.id_language = 'pt'" : ''}` : ''}
        ${hasFilesT && hasMFileMu ? 'LEFT JOIN files f ON f.id_file = m.id_file_music' : ''}
        ${hasFilesT && hasMInstr  ? 'LEFT JOIN files fi ON fi.id_file = m.id_file_instrumental_music' : ''}
        ${hasMuLang ? "WHERE m.id_language = 'pt'" : ''}
        ORDER BY m.id_music
      `);

      // Extrai o nome de pasta do álbum a partir do campo files.dir.
      // Suporta formato Delphi (config\musicas\2010 - Geração Esperança\)
      // e formato API (/musics/pt/2010 - Geração Esperança).
      const getAudioFolder = (audDir) => {
        if (!audDir) return null;
        const last = audDir.replace(/[/\\]+$/, '').split(/[/\\]/).pop();
        if (!last || /^(pt|en|es|musics|musicas|config)$/i.test(last)) return null;
        return last;
      };

      // Monta URL file:// usando config/musicas/{folder}/{file} na instalação.
      // folder vem do último segmento de files.dir: "2010 - Geração Esperança"
      const buildAudioUrl = (audDir, audName) => {
        if (!audName) return '';
        const folder = getAudioFolder(audDir);
        const full   = folder
          ? path.join(getAutoMediaDir(folder, false), audName)
          : path.join(musicDir, audName);
        return toLocalFileUrl(full);
      };

      const musicMap = {};
      mRows.forEach(r => {
        if (!musicMap[r.id_music]) {
          musicMap[r.id_music] = {
            id_music:               r.id_music,
            name:                   r.name,
            has_instrumental_music: !!r.id_file_instrumental_music,
            lyric:                  '',
            albums_names:           '',
            albums:                 [],
            url_music:              buildAudioUrl(r.aud_dir,   r.aud_name),
            url_instrumental_music: buildAudioUrl(r.instr_dir, r.instr_name),
          };
        }
        if (r.id_album && !musicMap[r.id_music].albums.find(a => a.id_album === r.id_album)) {
          musicMap[r.id_music].albums.push({ id_album: r.id_album, name: r.a_name, pivot: { track: r.track || 0 } });
          // Adiciona música na lista do álbum
          if (albumMap[r.id_album] && !albumMap[r.id_album].musics.find(m => m.id_music === r.id_music)) {
            albumMap[r.id_album].musics.push({ id_music: r.id_music, name: r.name, track: r.track || 0 });
            // Registra nome de pasta correto: "2010 - Geração Esperança" do files.dir
            if (!albumMap[r.id_album].folder_name) {
              const fn = getAudioFolder(r.aud_dir);
              if (fn) albumMap[r.id_album].folder_name = fn;
            }
          }
        }
      });
      Object.values(musicMap).forEach(m => {
        m.albums_names = m.albums.map(a => a.name).join(', ');
      });
      fs.writeFileSync(path.join(dbDir, 'pt_musics.json'), JSON.stringify(Object.values(musicMap)), 'utf8');
      results.musics = Object.keys(musicMap).length;

      // Atualiza subtítulo dos álbuns em pt_categories.json usando o ano do folder_name.
      // A API serve subtitle="1992" mas o SQLite exportado tem ca_name="" para álbuns clássicos.
      // Extrai o ano do início de folder_name: "1992 - Brilha Jesus" → "1992"
      let categoriesUpdated = false;
      Object.values(catMap).forEach(cat => {
        cat.albums.forEach(album => {
          if (!album.subtitle) {
            const fn = albumMap[album.id_album]?.folder_name || '';
            const m = fn.match(/^(\d{4})\s*[-–]/);
            if (m) { album.subtitle = m[1]; categoriesUpdated = true; }
          }
        });
      });
      if (categoriesUpdated) {
        fs.writeFileSync(path.join(dbDir, 'pt_categories.json'), JSON.stringify(Object.values(catMap)), 'utf8');
      }

      // ── 3. Letras por música (slides) ────────────────────────────────────
      const hasLFileImg    = lCols.includes('id_file_image');
      const hasLImgPos     = lCols.includes('image_position');
      const hasLAuxLyric   = lCols.includes('aux_lyric');
      const hasLShowSlide  = lCols.includes('show_slide');
      const hasLOrder      = lCols.includes('order');
      const hasLLang       = lCols.includes('id_language');
      const hasLTime       = lCols.includes('time');
      const hasLInstrTime  = lCols.includes('instrumental_time');

      const lyricRows = query(`
        SELECT l.id_music, l.lyric,
               ${hasLAuxLyric  ? 'l.aux_lyric'         : "'' AS aux_lyric"},
               ${hasLOrder     ? 'l."order"'            : '0 AS "order"'},
               ${hasLShowSlide ? 'l.show_slide'         : '1 AS show_slide'},
               ${hasLTime      ? 'l.time'               : "'00:00' AS time"},
               ${hasLInstrTime ? 'l.instrumental_time'  : "'00:00' AS instrumental_time"}
               ${hasFilesT && hasLFileImg ? ', f.file_name AS img_name' : ", NULL AS img_name"}
               ${hasLImgPos    ? ', l.image_position' : ", 4 AS image_position"}
        FROM lyrics l
        ${hasFilesT && hasLFileImg ? 'LEFT JOIN files f ON f.id_file = l.id_file_image' : ''}
        ${hasLLang ? "WHERE l.id_language = 'pt'" : ''}
        ORDER BY l.id_music ${hasLOrder ? ', l."order"' : ''}
      `);

      const slidesMap = {};
      lyricRows.forEach(r => {
        if (!slidesMap[r.id_music]) slidesMap[r.id_music] = [];
        let imgUrl = '';
        if (r.img_name) {
          const imgFull = path.join(imgsDir, r.img_name);
          imgUrl = toLocalFileUrl(imgFull);
        }
        slidesMap[r.id_music].push({
          cover:             r.order === 0 || r.order === null,
          lyric:             r.lyric              || '',
          aux_lyric:         r.aux_lyric          || '',
          url_image:         imgUrl,
          // ?? (não ||): 0 é "topo-esquerda", posição válida — com ||, uma
          // linha configurada de propósito pra 0 caía no fallback por 0 ser
          // falsy em JS, perdendo a posição real definida para esse slide.
          image_position:    r.image_position     ?? 4,
          time:              r.time               || '00:00',
          instrumental_time: r.instrumental_time  || '00:00',
        });
      });

      let lCount = 0;
      const totalL = Object.keys(slidesMap).length;
      for (const [id_music, slides] of Object.entries(slidesMap)) {
        const musicInfo = musicMap[id_music] || {};
        fs.writeFileSync(
          path.join(dbDir, `music_${id_music}.json`),
          JSON.stringify({
            id_music:               parseInt(id_music),
            name:                   musicInfo.name || '',
            has_instrumental_music: musicInfo.has_instrumental_music || false,
            url_music:              musicInfo.url_music || '',
            url_instrumental_music: musicInfo.url_instrumental_music || '',
            slides,
          }),
          'utf8'
        );
        lCount++;
        if (lCount % 200 === 0) {
          const pct = totalL > 0 ? Math.round(40 + (lCount / totalL) * 45) : 85;
          event.sender.send('sqlite:progress', { percent: pct, message: `Salvando letras... ${lCount}/${totalL}` });
        }
      }
      results.lyrics = lCount;

      // Atualiza o lyric da capa em pt_musics
      Object.entries(slidesMap).forEach(([id_music, slides]) => {
        if (musicMap[id_music]) {
          const cover = slides.find(s => s.cover);
          musicMap[id_music].lyric = cover ? cover.lyric : (slides[0]?.lyric || '');
        }
      });
      fs.writeFileSync(path.join(dbDir, 'pt_musics.json'), JSON.stringify(Object.values(musicMap)), 'utf8');

      // ── Gera album_{id}.json para cada álbum ─────────────────────────────
      event.sender.send('sqlite:progress', { percent: 87, message: 'Salvando dados dos álbuns...' });
      let albumCount = 0;
      for (const [id_album, album] of Object.entries(albumMap)) {
        fs.writeFileSync(
          path.join(dbDir, `album_${id_album}.json`),
          JSON.stringify(album),
          'utf8'
        );
        albumCount++;
      }
      results.albums = albumCount;

      db.close();

      // ── 4. Imagens das capas ─────────────────────────────────────────────
      if (capasPath && fs.existsSync(capasPath)) {
        event.sender.send('sqlite:progress', { percent: 88, message: 'Copiando imagens de capas...' });
        const imgs = fs.readdirSync(capasPath).filter(f => /\.(jpg|jpeg|png|bmp)$/i.test(f));
        for (const img of imgs) {
          try {
            fs.copyFileSync(path.join(capasPath, img), path.join(capasDir, img));
            results.images++;
          } catch (_) {}
        }
      }

      // ── 5. Salva metadados da importação ─────────────────────────────────
      Store.set('sqlite_import', {
        date:       new Date().toISOString(),
        dbPath,
        capasPath,
        categories: results.categories,
        albums:     results.albums || 0,
        musics:     results.musics,
      });

      // Sincroniza URLs locais: capas/músicas já presentes ganham file:// correto
      event.sender.send('sqlite:progress', { percent: 98, message: 'Sincronizando arquivos locais...' });
      try { await syncLocalFileUrls(dbDir); } catch (_) {}

      event.sender.send('sqlite:progress', { percent: 100, message: 'Importação concluída!' });
      return { success: true, ...results };
    } catch (e) {
      console.error('[IPC] sqlite:import error:', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('sqlite:get-import-info', () => {
    return Store.get('sqlite_import', null);
  });

  // Verifica se o auto-import do SQLite local é necessário:
  // database.db presente + db/ sem pt_categories.json (banco vazio)
  ipcMain.handle('sqlite:check-auto-import', () => {
    const dbPath = path.join(getConfigDir(), 'database.db');
    const catFile = path.join(getDbDir(), 'pt_categories.json');
    const available = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 100;
    const needed    = available && !fs.existsSync(catFile);
    return { needed, available, dbPath };
  });

  ipcMain.handle('sqlite:clear', () => {
    Store.remove('sqlite_import');
    return true;
  });

  // net.fetch não tem timeout embutido — uma conexão que aceita e nunca
  // responde (proxy/firewall capenga, servidor travado) deixava a consulta
  // pendurada pra sempre. AbortController é o mesmo mecanismo do fetch
  // padrão; net.fetch do Electron aceita "signal" normalmente.
  function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return net.fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  // Consulta a versão do conteúdo publicado na API. NÃO existe um arquivo
  // único "database.db" baixável por HTTP na API real (confirmado: HEAD/GET
  // em `${dbBaseUrl}/database.db` sempre voltam 404) — o contrato real é
  // `${origin}/params?type=env`, que devolve um texto "chave=valor" por linha
  // incluindo `https_db_version=<inteiro>` (ver o parser abaixo). Deriva o "origin" a partir de
  // dbBaseUrl (que aponta pra .../json_db) em vez de um novo env var.
  //
  // Reexecuta algumas vezes antes de desistir: updater.log mostrado em
  // produção tinha vários AbortError (timeout de 15s) e até um
  // ERR_CERT_AUTHORITY_INVALID isolado nesse mesmo endpoint — sintoma de
  // handshake TLS instável do lado do servidor (renegociação em pleno
  // handshake, observado direto com curl), não de indisponibilidade real da
  // API. Uma falha passageira aqui fazia o app achar que não havia
  // atualização de conteúdo nenhuma (ver sqlite:check-db-update abaixo, que
  // trata "api-unavailable" como "sem novidade") — igual ao problema já
  // corrigido no download nativo do instalador (ver _downloadUpdateWithRetry
  // em electron/updater.js), só que sem nenhuma tentativa extra até agora.
  const DB_VERSION_RETRY_DELAYS_MS = [2000, 5000, 10000];
  // ── Pasta do álbum ("ANO - Álbum") ────────────────────────────────────
  // O catálogo da API (/db/catalog-bundle) traz os álbuns SEM folder_name e com
  // o nome sem o ano ("Somos a Igreja") — a pasta real é "2027 - Somos a
  // Igreja" (files.dir do banco, e o caminho das músicas no servidor). Usar só
  // o nome criava/verificava a pasta errada (sem o ano) para TODOS os álbuns.
  // Ordem: folder_name com ano → banco SQLite → pasta tirada da URL das
  // músicas (no JSON do álbum ou no music_<id>.json em cache) → nome.
  const YEAR_FOLDER_RE = /^\d{4}\s*-/;
  function folderFromMusicUrl(url) {
    if (!url || typeof url !== 'string') return null;
    const norm = url.replace(/\\/g, '/');
    const m = norm.match(/\/musics?(?:\/[a-z]{2})?\/([^/]+)\//i);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  }
  function resolveAlbumFolder(albumData, dbDir = getDbDir()) {
    if (!albumData) return '';
    const name = albumData.name || '';
    if (albumData.folder_name && YEAR_FOLDER_RE.test(albumData.folder_name)) return albumData.folder_name;
    if (YEAR_FOLDER_RE.test(name)) return name;
    const id = albumData.id_album;
    if (id && sqliteReader.isOpen()) {
      try {
        const fn = sqliteReader.get(`album_${id}`)?.folder_name;
        if (fn && YEAR_FOLDER_RE.test(fn)) return fn;
      } catch (_) { /* */ }
    }
    for (const m of albumData.musics || []) {
      let fn = folderFromMusicUrl(m.url_music || m.url || m.url_instrumental_music);
      if (!fn && m.id_music && dbDir) {
        try {
          const fp = path.join(dbDir, `music_${m.id_music}.json`);
          if (fs.existsSync(fp)) {
            const md = JSON.parse(fs.readFileSync(fp, 'utf8'));
            fn = folderFromMusicUrl(md.url_music || md.url_instrumental_music);
          }
        } catch (_) { /* */ }
      }
      if (fn && YEAR_FOLDER_RE.test(fn)) return fn;
    }
    return albumData.folder_name || name;
  }
  // Grava folder_name nos album_<id>.json que vieram sem (depois de baixar o
  // catálogo), para todo o app (Centro de Downloads, verificação) usar a pasta certa.
  async function fillAlbumFolderNames(dbDir) {
    let fixed = 0;
    const files = (await fs.promises.readdir(dbDir)).filter((f) => /^album_\d+\.json$/.test(f));
    for (const f of files) {
      try {
        const fp = path.join(dbDir, f);
        const data = JSON.parse(await fs.promises.readFile(fp, 'utf8'));
        if (data.folder_name && YEAR_FOLDER_RE.test(data.folder_name)) continue;
        const fn = resolveAlbumFolder(data, dbDir);
        if (fn && YEAR_FOLDER_RE.test(fn) && fn !== data.folder_name) {
          data.folder_name = fn;
          await fs.promises.writeFile(fp, JSON.stringify(data), 'utf8');
          fixed++;
        }
      } catch (_) { /* álbum ilegível: segue */ }
    }
    return fixed;
  }

  // Versão do conteúdo local: a do database.db aberto (VERSAO.VERSAO_BD) ou,
  // sem SQLite (só os JSON da API), a última sincronizada.
  function localDbVersion() {
    return sqliteReader.getDbVersion() || Store.get('content_db_version', 0);
  }

  async function fetchRemoteDbVersion(dbBaseUrl) {
    const origin = new URL(dbBaseUrl).origin;
    const url = `${origin}/params?type=env`;
    const maxAttempts = DB_VERSION_RETRY_DELAYS_MS.length + 1;
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const resp = await fetchWithTimeout(url, {}, 15000).catch((e) => { lastErr = e; return null; });
      if (resp && resp.ok) {
        const text = await resp.text();
        // https_db_version é a versão do database.db publicado: é a mesma chave que
        // o LouvorJA Delphi compara (configweb.ja guarda https_db_version=185 e avisa
        // quando o servidor passa disso). db_version fica só de fallback.
        const match = text.match(/^https_db_version=(\d+)/m) || text.match(/^db_version=(\d+)/m);
        if (match) return { ok: true, version: parseInt(match[1], 10) };
        lastErr = new Error('https_db_version/db_version não encontrado na resposta');
      } else if (resp) {
        lastErr = new Error(`HTTP ${resp.status}`);
      }
      logDbUpdateError(`GET ${url} (tentativa ${attempt}/${maxAttempts})`, lastErr);
      const delayMs = DB_VERSION_RETRY_DELAYS_MS[attempt - 1];
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return { ok: false };
  }

  // Verifica se há uma nova versão do banco de dados publicada (número de
  // versão só cresce) —
  // não baixa nada aqui, só compara com o que já foi visto (ver
  // 'sqlite:apply-db-update' abaixo, chamado quando o usuário aceita
  // sincronizar). A sincronização de verdade reaproveita o fluxo de
  // arquivo-por-arquivo já existente (scanAlbumsFiles/downloadMissingFiles,
  // ver FileCheckDialog.vue) em vez de um banco único — mais simples e já
  // testado, dado que não há um arquivo de banco baixável de fato.
  ipcMain.handle('sqlite:check-db-update', async (_, { dbBaseUrl }) => {
    try {
      if (!dbBaseUrl) return { updateAvailable: false, reason: 'no-url' };
      const remote = await fetchRemoteDbVersion(dbBaseUrl);
      if (!remote.ok) return { updateAvailable: false, reason: 'api-unavailable' };

      // Versão de referência: a que está DENTRO do database.db aberto
      // (VERSAO.VERSAO_BD). Antes era só um número salvo nas configurações,
      // marcado como "visto" sem o banco ser trocado — o app ficava com um
      // banco antigo (ex.: 181, sem o CD 2027) achando que estava na 186.
      const sqliteVersion = sqliteReader.getDbVersion();
      const storedVersion = sqliteVersion || Store.get('content_db_version', 0);

      // Primeira verificação de todas nesse perfil (instalação nova, ou um
      // perfil de antes desse recurso existir) — sem uma versão de
      // referência conhecida, "remote.version > 0" sempre seria verdade e o
      // diálogo apareceria em TODO início do app até o operador clicar em
      // "Sincronizar arquivos" (clicar "Agora não" não marca como visto, de
      // propósito — ver dismiss() em DbUpdateDialog.vue). Sem uma versão
      // antiga real pra comparar, não existe "nova versão" de fato — grava a
      // atual como linha de base silenciosamente; só a PRÓXIMA publicação
      // além dela conta como atualização de verdade.
      if (storedVersion === 0 && !sqliteReader.isOpen()) {
        Store.set('content_db_version', remote.version);
        return { updateAvailable: false, reason: 'baseline-set' };
      }

      if (remote.version <= storedVersion) {
        if (sqliteVersion) Store.set('content_db_version', sqliteVersion);
        return { updateAvailable: false, reason: 'up-to-date' };
      }

      return {
        updateAvailable: true,
        currentVersion: String(storedVersion || '?'),
        newVersion: String(remote.version),
        rawVersion: remote.version,
      };
    } catch (e) {
      console.warn('[IPC] sqlite:check-db-update error:', e.message);
      logDbUpdateError('check-db-update', e);
      return { updateAvailable: false, reason: e.message };
    }
  });

  // Marca a versão como "vista" — chamado depois que o usuário opta por
  // sincronizar (ver DbUpdateDialog.vue), que então delega o download de
  // verdade pro FileCheckDialog. Não baixa nada aqui.
  ipcMain.handle('sqlite:apply-db-update', (_, { version }) => {
    if (!sqliteReader.isOpen() && typeof version === 'number' && version > 0) Store.set('content_db_version', version);
    return { updated: true };
  });

  // ── Atualização REAL do banco de conteúdo ────────────────────────────────
  // Antes, "nova versão do banco" só levava ao Sincronizar arquivos (áudios e
  // capas) — o catálogo em si (álbuns, músicas, hinários) nunca era renovado
  // no modo offline, que lê só o que está no disco. Agora:
  //   1. baixa o pacote do catálogo (/db/catalog-bundle, ZIP de ~4 MB) e troca
  //      os JSON da pasta db/ — menos o conteúdo em espanhol importado
  //      localmente (es_*, álbuns 9xxx), que a API não tem completo;
  //   2. se o app usa o database.db (SQLite do Delphi), baixa o novo publicado
  //      (https_db_pt / https_db_es em /params?type=env), confere que é um
  //      SQLite válido, guarda o atual como database.db.bak e troca.
  // Progresso em 'db:update-progress' ({ step, percent }).
  async function downloadWithProgress(url, onProgress, timeoutMs = 600000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status} em ${url}`);
      const total = parseInt(resp.headers.get('content-length') || '0', 10);
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        received += value.length;
        if (total > 0) onProgress(received / total);
      }
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timer);
    }
  }

  // Versão publicada do banco (só consulta) — Centro de Downloads > Banco de dados
  ipcMain.handle('db:remote-version', async (_, { dbBaseUrl } = {}) => {
    try {
      const r = await fetchRemoteDbVersion(dbBaseUrl || 'https://api.louvorja.com.br/json_db');
      return r.ok ? r.version : 0;
    } catch (_) {
      return 0;
    }
  });
  ipcMain.handle('db:content-info', () => ({
    version: localDbVersion(),
    sqlitePath: sqliteReader.getPath() || Store.get('sqlite_db_path') || '',
    updating: _contentUpdating,
  }));

  let _contentUpdating = false;
  ipcMain.handle('db:update-content', async (event, { dbBaseUrl, lang, version } = {}) => {
    if (_contentUpdating) return { ok: false, error: 'busy' };
    _contentUpdating = true;
    const send = (step, percent) => {
      try { if (!event.sender.isDestroyed()) event.sender.send('db:update-progress', { step, percent }); } catch (_) { /* */ }
    };
    const result = { ok: false, catalog: 0, sqlite: 'none' };
    try {
      const origin = new URL(dbBaseUrl || 'https://api.louvorja.com.br/json_db').origin;

      // 1. Catálogo (JSON)
      send('catalog-download', 2);
      const zipBuf = await downloadWithProgress(`${origin}/db/catalog-bundle`, (p) => send('catalog-download', 2 + Math.round(p * 18)));
      send('catalog-extract', 20);
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(zipBuf);
      const dir = getDbDir();
      fs.mkdirSync(dir, { recursive: true });
      const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir && /^[^/\\_][^/\\]*\.json$/.test(n));
      if (names.length < 10) throw new Error(`pacote do catálogo incompleto (${names.length} arquivos)`);
      let done = 0;
      for (const n of names) {
        done++;
        const key = n.replace(/\.json$/, '');
        const dest = path.join(dir, n);
        if (isSpanishContentFile(key) && fs.existsSync(dest)) continue;
        const data = await zip.files[n].async('nodebuffer');
        const tmp = `${dest}.tmp`;
        await fs.promises.writeFile(tmp, data);
        await fs.promises.rename(tmp, dest);
        result.catalog++;
        if (done % 100 === 0) send('catalog-extract', 20 + Math.round((done / names.length) * 15));
      }
      invalidateLocalList();
      send('catalog-extract', 35);

      // 2. Banco SQLite (só se o app estiver usando um)
      const dbPath = sqliteReader.getPath() || Store.get('sqlite_db_path');
      if (dbPath && fs.existsSync(dbPath)) {
        const envText = await (await fetchWithTimeout(`${origin}/params?type=env`, {}, 15000)).text();
        const key = lang === 'es' ? 'https_db_es' : 'https_db_pt';
        const m = envText.match(new RegExp(`^${key}=(\\S+)`, 'm'));
        if (m) {
          send('sqlite-download', 36);
          const dbBuf = await downloadWithProgress(m[1], (p) => send('sqlite-download', 36 + Math.round(p * 54)));
          if (dbBuf.length < 1024 * 1024 || dbBuf.subarray(0, 15).toString('latin1') !== 'SQLite format 3') {
            throw new Error('o banco baixado não é um SQLite válido');
          }
          send('sqlite-install', 92);
          const tmp = `${dbPath}.download`;
          await fs.promises.writeFile(tmp, dbBuf);
          const wasOpen = sqliteReader.isOpen();
          sqliteReader.close();
          try {
            await fs.promises.copyFile(dbPath, `${dbPath}.bak`);
            await fs.promises.rename(tmp, dbPath);
            result.sqlite = 'updated';
          } catch (e) {
            // Arquivo em uso (ex.: LouvorJA Delphi aberto) — mantém o atual
            fs.promises.unlink(tmp).catch(() => {});
            result.sqlite = 'locked';
            logDbUpdateError('update-content (troca do database.db)', e);
          }
          if (wasOpen || result.sqlite === 'updated') {
            await sqliteReader.open(dbPath, buildSqliteMediaDirs(dbPath));
          }
        }
      }

      try {
        result.folders = await fillAlbumFolderNames(getDbDir());
      } catch (e) {
        logDbUpdateError('update-content (folder_name)', e);
      }

      const realVersion = sqliteReader.getDbVersion();
      if (realVersion) {
        Store.set('content_db_version', realVersion);
        result.version = realVersion;
      } else if (typeof version === 'number' && version > 0 && result.sqlite !== 'locked') {
        Store.set('content_db_version', version);
      }
      send('done', 100);
      result.ok = true;
      return result;
    } catch (e) {
      logDbUpdateError('update-content', e);
      // Banco fechado no meio da troca: reabre o que estiver no disco
      const p = Store.get('sqlite_db_path');
      if (!sqliteReader.isOpen() && p && fs.existsSync(p)) {
        await sqliteReader.open(p, buildSqliteMediaDirs(p)).catch(() => {});
      }
      return { ...result, ok: false, error: e.message };
    } finally {
      _contentUpdating = false;
    }
  });

  // ── Servidor de registro (QR Code) ────────────────────────────────────────
  let regServer    = null;
  let regPort      = 0;
  let regLocalIp   = '127.0.0.1';
  let registrations = [];
  let regFwRule    = null;
  let regFwStatus  = null;

  function getLocalIps() {
    const os = require('os');
    const nets = os.networkInterfaces();
    // Adapters that are clearly virtual/VPN — will be deprioritized but still included
    const VIRTUAL_RE = /vmware|vmnet|virtualbox|vethernet|docker|hamachi|zerotier|nordlynx|mullvad|wireguard|tap\d|tun\d|vbox|pseudo/i;
    // Adapters typically used for real network connections
    const REAL_RE    = /wi.?fi|wlan|ethernet|local area connection|eth\d|en\d/i;
    const seen = new Set();
    const p1 = [], p2 = [], p3 = [];

    for (const [name, addrs] of Object.entries(nets)) {
      for (const addr of addrs) {
        if (addr.family !== 'IPv4' || addr.internal || seen.has(addr.address)) continue;
        seen.add(addr.address);
        const isLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr.address);
        if (REAL_RE.test(name) && isLan)       p1.push(addr.address); // Wi-Fi/Ethernet, LAN → best
        else if (!VIRTUAL_RE.test(name) && isLan) p2.push(addr.address); // unknown adapter, LAN
        else if (!VIRTUAL_RE.test(name))          p2.push(addr.address); // unknown, non-LAN
        else                                      p3.push(addr.address); // virtual/VPN → last resort
      }
    }
    return [...p1, ...p2, ...p3];
  }

  ipcMain.handle('regserver:start', async (event) => {
    if (regServer) return { port: regPort, ip: regLocalIp, ips: getLocalIps(), firewall: regFwStatus };
    const http = require('http');
    const allIps = getLocalIps();
    regLocalIp    = allIps[0] || '127.0.0.1';
    registrations = [];
    regFwStatus   = null;

    const form = `<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inscrição</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  background:linear-gradient(135deg,#1b2a41 0%,#0d1b2a 100%);
  min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.card{background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.12);
  border-radius:22px;padding:40px 32px;width:100%;max-width:380px;text-align:center}
.icon{font-size:52px;margin-bottom:12px}
h1{color:#fff;font-size:22px;margin-bottom:6px}
p{color:rgba(255,255,255,0.55);font-size:13px;margin-bottom:28px}
input{width:100%;padding:14px 16px;
  background:rgba(255,255,255,0.09);border:1px solid rgba(255,255,255,0.18);
  border-radius:12px;color:#fff;font-size:16px;margin-bottom:14px;outline:none;
  transition:border-color .2s,background .2s}
input::placeholder{color:rgba(255,255,255,0.35)}
input:focus{border-color:rgba(255,255,255,0.45);background:rgba(255,255,255,0.13)}
button{width:100%;padding:14px;
  background:linear-gradient(90deg,#3498db,#2980b9);border:none;
  border-radius:12px;color:#fff;font-size:16px;font-weight:700;cursor:pointer;
  transition:opacity .2s,transform .1s}
button:active{transform:scale(0.98)}
button:disabled{opacity:.5;cursor:not-allowed}
.ok{display:none;margin-top:20px}
.ok-icon{font-size:48px;animation:pop .5s cubic-bezier(.34,1.56,.64,1)}
@keyframes pop{from{transform:scale(0)}to{transform:scale(1)}}
.ok p{color:#2ecc71;font-size:17px;font-weight:600;margin-top:8px}
</style>
</head>
<body>
<div class="card">
  <div class="icon">🎲</div>
  <h1>Participar do Sorteio</h1>
  <p>Digite seu nome para entrar na roleta</p>
  <form id="f">
    <input id="name" type="text" placeholder="Seu nome completo" maxlength="80" required autocomplete="off"/>
    <button type="submit" id="btn">Participar</button>
  </form>
  <div class="ok" id="ok">
    <div class="ok-icon">✅</div>
    <p>Inscrito com sucesso!</p>
  </div>
</div>
<script>
document.getElementById('f').onsubmit=async(e)=>{
  e.preventDefault();
  const n=document.getElementById('name').value.trim();
  if(!n)return;
  const btn=document.getElementById('btn');
  btn.disabled=true;btn.textContent='Enviando...';
  try{
    const r=await fetch('/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:n})});
    if(r.ok){document.getElementById('f').style.display='none';document.getElementById('ok').style.display='block';}
  }catch{btn.disabled=false;btn.textContent='Participar';}
};
<\/script>
</body>
</html>`;

    regServer = require('http').createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

      if (req.method === 'POST' && req.url === '/register') {
        let body = '';
        req.on('data', c => body += c.toString());
        req.on('end', () => {
          try {
            const { name } = JSON.parse(body);
            const clean = String(name || '').trim().slice(0, 80);
            if (clean) {
              registrations.push(clean);
              try { event.sender.send('regserver:registration', clean); } catch (_) {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (_) { res.writeHead(400); res.end(); }
        });
        return;
      }

      if (req.method === 'GET' && req.url === '/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(registrations));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(form);
    });

    await new Promise((resolve, reject) => {
      regServer.listen(0, '0.0.0.0', () => { regPort = regServer.address().port; resolve(); });
      regServer.on('error', reject);
    });

    // Abre a porta no Firewall do Windows — exige elevação; sem admin falha em
    // silêncio (Access is denied) e o celular não consegue conectar mesmo na
    // mesma rede. Aguarda o resultado (como em remote_server.js#start) pra
    // poder avisar a UI em vez de deixar o QR code parecer quebrado.
    if (process.platform === 'win32') {
      regFwRule = `LouvorJA-Sorteio-${regPort}`;
      await new Promise((resolve) => {
        require('child_process').exec(
          `netsh advfirewall firewall add rule name="${regFwRule}" dir=in action=allow protocol=TCP localport=${regPort} profile=any`,
          { windowsHide: true },
          (err, stdout, stderr) => {
            regFwStatus = err ? { ok: false, message: (stderr || err.message || '').trim() } : { ok: true };
            resolve();
          },
        );
      });
    } else {
      regFwStatus = null;
    }

    return { port: regPort, ip: regLocalIp, ips: getLocalIps(), firewall: regFwStatus };
  });

  ipcMain.handle('regserver:stop', () => {
    if (regServer) { regServer.close(); regServer = null; regPort = 0; }
    registrations = [];
    regFwStatus = null;
    if (process.platform === 'win32' && regFwRule) {
      const rule = regFwRule;
      regFwRule = null;
      require('child_process').exec(
        `netsh advfirewall firewall delete rule name="${rule}"`,
        { windowsHide: true },
        () => {}
      );
    }
    return true;
  });

  ipcMain.handle('regserver:get-list', () => registrations);

  ipcMain.handle('regserver:clear', () => { registrations = []; return true; });

  // ── Servidor de Controle Remoto (API com token + transmissão/mirror) ───────
  const remoteServer = require('./remote_server');
  remoteServer.setMainWindow(mainWindow);

  // Reabre sozinho se "Transmitir" estava ligado quando o app fechou da
  // última vez — sem isso, o servidor sempre voltava desligado a cada
  // abertura, mesmo tendo sido deixado ativado de propósito (ver stop()/
  // stopServer() em remote_server.js sobre como essa preferência é mantida).
  if (Store.get('remote_server.enabled', false)) {
    remoteServer.start().catch((e) => console.error('[IPC] Falha ao reabrir servidor de transmissão:', e.message));
  }

  ipcMain.handle('remote-server:start',  () => remoteServer.start());
  ipcMain.handle('remote-server:stop',   () => remoteServer.stop());
  ipcMain.handle('remote-server:status', () => remoteServer.status());
  ipcMain.handle('remote-server:regenerate-token', () => remoteServer.regenerateToken());

  // Resposta do renderer a um 'remote:request' (busca/abrir música/teclado)
  ipcMain.on('remote:response', (_, payload) => remoteServer.resolveResponse(payload));

  // ── Geração de QR Code ────────────────────────────────────────────────────
  ipcMain.handle('qrcode:generate', async (_, text, opts = {}) => {
    try {
      const QRCode = require('qrcode');
      return await QRCode.toDataURL(text, {
        width:  opts.width  || 240,
        margin: opts.margin || 2,
        color: {
          dark:  opts.dark  || '#000000',
          light: opts.light || '#ffffff',
        },
        errorCorrectionLevel: 'M',
      });
    } catch (e) {
      console.error('[IPC] qrcode:generate error:', e.message);
      return null;
    }
  });

  // ── Pasta config/ ─────────────────────────────────────────────────────────
  // Retorna a pasta GRAVÁVEL (userData ou portátil) — é para lá que vão os downloads.
  // getConfigDir() (pasta do exe / instalação original) é usada internamente
  // apenas para localizar arquivos existentes do LouvorJA Delphi.
  ipcMain.handle('config:get-dir', () => getWritableConfigDir());

  // Retorna o caminho real usado para os arquivos JSON (default ou customizado)
  ipcMain.handle('db:get-actual-dir', () => getDbDir());

  // Abre uma pasta no Explorer (shell.openPath)
  ipcMain.handle('shell:open-folder', (_, folderPath) => {
    const { shell } = require('electron');
    return shell.openPath(folderPath);
  });

  // ── Verificação e download de arquivos em falta ───────────────────────────
  ipcMain.handle('files:scan-missing', async (_event, dbBaseUrl, token) => {
    try {
      const dbDir = getDbDir();
      if (!fs.existsSync(dbDir)) return { total: 0, missing: [], counts: {} };

      const missing = [];
      const seen    = new Set();

      const capasW   = getAutoCapasDir(true);          const capasR  = getAutoCapasDir();
      const imgsW    = getAutoImagesDir(true);         const imgsR   = getAutoImagesDir();

      // Verifica existência: já tem URL válida, ou está em alguma pasta (recursiva p/ áudio,
      // mas restrita à subpasta do PRÓPRIO álbum — nunca varre "musicas" inteira por nome:
      // títulos genéricos ("Maranata.mp3" etc.) se repetem em dezenas de álbuns diferentes,
      // e um falso-positivo aqui faz o app achar que já tem o arquivo certo baixado quando na
      // verdade é o de OUTRO álbum, deixando o correto sem baixar).
      const fileExists = (rawUrl, destWritable, type, folderName) => {
        if (fileUrlExists(rawUrl)) return true;
        const name = safeBasename(rawUrl);
        if (!name) return false;
        if (fs.existsSync(path.join(destWritable, name))) return true;
        // Áudio: busca recursiva só dentro da subpasta do álbum (config/musicas/1992 - Brilha Jesus/ etc.)
        // getAutoMediaDir aplica o mesmo sanitizeDir() usado para calcular "destWritable"/audioW,
        // então a subpasta lida aqui é exatamente a mesma que o restante do código espera.
        if (type === 'audio') return !!(folderName && findFileInTree(getAutoMediaDir(folderName), name));
        // Capas e imagens: flat na instalação original
        if (type === 'cover') return fs.existsSync(path.join(capasR, name));
        if (type === 'image') return fs.existsSync(path.join(imgsR, name));
        return false;
      };

      const addMissing = (rawUrl, destWritable, type, folderName) => {
        if (!rawUrl) return;
        const name = safeBasename(rawUrl);
        if (!name) return;
        const dest = path.join(destWritable, name);
        if (seen.has(dest)) return;
        seen.add(dest);
        if (!fileExists(rawUrl, destWritable, type, folderName)) missing.push({ url: rawUrl, dest, type, name });
      };

      const albumFiles = fs.readdirSync(dbDir).filter(f => f.startsWith('album_') && f.endsWith('.json'));

      for (const albumFile of albumFiles) {
        let albumData;
        try { albumData = JSON.parse(fs.readFileSync(path.join(dbDir, albumFile), 'utf8')); }
        catch (_) { continue; }

        const albumName = albumData.name || albumFile.replace('.json', '');
        // Usa folder_name (ex: "2010 - Geração Esperança") quando disponível,
        // pois é o nome real da subpasta em config/musicas/
        const folderName = resolveAlbumFolder(albumData, dbDir) || albumName;
        const audioW = getAutoMediaDir(folderName, true);

        addMissing(albumData.url_image, capasW, 'cover');

        for (const music of (albumData.musics || [])) {
          const md = await ensureMusicJsonCached(dbDir, dbBaseUrl, token, music.id_music);
          if (!md) continue;

          addMissing(md.url_music, audioW, 'audio', folderName);
          addMissing(md.url_instrumental_music, audioW, 'audio', folderName);
          addMissing(md.url_image, imgsW, 'image');

          const slideList = Array.isArray(md.slides)
            ? md.slides
            : (md.lyric && typeof md.lyric === 'object' ? Object.values(md.lyric) : []);
          for (const slide of slideList) addMissing(slide?.url_image, imgsW, 'image');
        }
      }

      const counts = missing.reduce((acc, m) => { acc[m.type] = (acc[m.type] || 0) + 1; return acc; }, {});
      return { total: missing.length, missing, counts };
    } catch (e) {
      console.error('[IPC] files:scan-missing error:', e.message);
      return { total: 0, missing: [], counts: {}, error: e.message };
    }
  });

  // Retorna álbuns com arquivos faltando + lista flat de todos os itens.
  // Igual ao ARQUIVOS_SISTEMA do LouvorJA Delphi: Arquivo | Diretório | Status
  // scope 'es' = só álbuns/hinários em espanhol (ids 9xxx, ver scripts/import-*-es);
  // 'pt' (padrão) = o resto, pela tabela Delphi quando existe, senão pelos JSON.
  // ── Biblioteca: espaço usado pelos downloads e espaço livre no disco ─────────
  // Tamanho de cada pasta pedida (mesma regra de nome dos downloads, via
  // getAutoMediaDir) e do conjunto de músicas baixadas. O disco é o volume
  // onde fica a pasta gravável de config (statfs).
  const sumDirBytes = async (dir) => {
    let total = 0;
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      const parts = await Promise.all(entries.map(async (entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sumDirBytes(full);
        if (entry.isFile()) return (await fs.promises.stat(full)).size;
        return 0;
      }));
      total = parts.reduce((x, y) => x + y, 0);
    } catch (_) { /* pasta inexistente = 0 bytes */ }
    return total;
  };
  ipcMain.handle('library:storage', async (_e, folders = []) => {
    const perFolder = {};
    for (const name of Array.isArray(folders) ? folders : []) {
      if (typeof name !== 'string' || !name) continue;
      perFolder[name] = await sumDirBytes(getAutoMediaDir(name, true));
    }
    const usedBytes = await sumDirBytes(path.join(getWritableConfigDir(), 'musicas'));
    let disk = null;
    try {
      const s = await fs.promises.statfs(getWritableConfigDir());
      disk = { freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
    } catch (_) { /* volume sem statfs: a UI mostra só o uso */ }
    return { usedBytes, perFolder, disk };
  });

  // Excluir / abrir a pasta de uma coletânea baixada. Só mexe dentro de config/musicas
  // (checado abaixo). Com albumId, remove também o JSON do álbum e das músicas dele.
  ipcMain.handle('library:delete-folder', async (_e, folder, albumId) => {
    invalidateLocalList();
    if (typeof folder !== 'string' || !folder.trim()) return { ok: false };
    const base = path.resolve(path.join(getWritableConfigDir(), 'musicas'));
    const dir = path.resolve(getAutoMediaDir(folder, true));
    if (!dir.startsWith(base + path.sep)) return { ok: false };
    await fs.promises.rm(dir, { recursive: true, force: true });
    if (albumId) {
      const dbDir = getDbDir();
      const albumFile = path.join(dbDir, `album_${albumId}.json`);
      try {
        const album = JSON.parse(await fs.promises.readFile(albumFile, 'utf8'));
        for (const m of album.musics || []) {
          await fs.promises.rm(path.join(dbDir, `music_${m.id_music}.json`), { force: true });
        }
      } catch (_) { /* álbum sem JSON local */ }
      await fs.promises.rm(albumFile, { force: true });
    }
    return { ok: true };
  });

  ipcMain.handle('library:open-folder', async (_e, folder) => {
    if (typeof folder !== 'string' || !folder.trim()) return false;
    const dir = getAutoMediaDir(folder, true);
    return (await shell.openPath(dir)) === '';
  });

  let lastHymnalEsRefresh = 0;
  ipcMain.handle('files:scan-albums', async (event, dbBaseUrl, token, scope = 'pt') => {
    const emptyStats = () => ({ audio: { found: 0, missing: 0 }, cover: { found: 0, missing: 0 }, image: { found: 0, missing: 0 } });
    const emptyResult = () => ({ total: 0, totalFiles: 0, foundFiles: 0, albums: [], allAlbums: [], allMissing: [], stats: emptyStats() });
    const isSpanishAlbumFile = (f) => /^album_9\d{3,4}\.json$/.test(f);

    // Hinário em espanhol: antes de varrer, atualiza o catálogo a partir da API
    // (ver electron/hymnal-es-sync.js). Falha de rede não impede a verificação.
    // No máximo a cada 30 min: buscar na API a cada verificação somava 1-2 s
    // de espera antes de começar, só no espanhol.
    if (scope === 'es' && dbBaseUrl && Date.now() - (lastHymnalEsRefresh || 0) > 30 * 60 * 1000) {
      lastHymnalEsRefresh = Date.now();
      try {
        const sync = await refreshHymnalEs({
          dbDir: getDbDir(),
          apiDbBase: `${new URL(dbBaseUrl).origin}/db`,
          token,
          fetch: (url, init) => require('electron').net.fetch(url, init),
        });
        if (!sync.ok) console.warn('[IPC] catálogo espanhol não atualizado:', sync.error);
        else if (sync.changed) console.log(`[IPC] catálogo espanhol atualizado: ${sync.changed} hino(s)`);
      } catch (e) {
        console.warn('[IPC] catálogo espanhol:', e.message);
      }
    }

    // ── Emite progresso e cede controle ────────────────────────────────────
    const sendProgress = async (current, total, albumName) => {
      try {
        if (!event.sender.isDestroyed())
          event.sender.send('files:scan-progress', { current, total, albumName });
      } catch (_) {}
      await new Promise(resolve => setImmediate(resolve));
    };

    // ── Scan via ARQUIVOS_SISTEMA (fonte Delphi — contagem idêntica ao Delphi) ──
    if (scope !== 'es' && sqliteReader.isOpen() && sqliteReader.hasArquivosSistema()) {
      try {
        const rows = sqliteReader.getArquivosSistema();
        if (rows.length > 0) {
          const configDir    = getSqliteConfigDir();
          const installRoot  = configDir ? path.dirname(configDir) : null;
          const writableRoot = getWritableBase();
          const userMedia    = Store.get('media_base_folder') || null;

          // Mapeia TIPO Delphi → tipo interno
          const tipoMap = {
            MUSICA: 'audio', MUSICA_PB: 'audio',
            IMAGEM_ALBUM: 'cover',
            IMAGEM_FUNDO: 'image', IMAGEM_FUNDO_CAPA: 'image',
          };

          // Pré-conta álbuns de áudio únicos para barra de progresso
          const uniqueAudioAlbums = new Set();
          for (const r of rows) {
            if (r.TIPO === 'MUSICA' || r.TIPO === 'MUSICA_PB') {
              const chave = (r.CHAVE || '').replace(/\\/g, '/');
              const slash = chave.indexOf('/');
              if (slash > 0) uniqueAudioAlbums.add(chave.slice(0, slash));
            }
          }
          const totalAlbums = uniqueAudioAlbums.size;

          const typeStats   = emptyStats();
          const albumMap    = new Map(); // key → { name, totalFiles, foundFiles, items[] }
          const seen        = new Set();
          let totalFiles    = 0;
          let foundFiles    = 0;
          let currentAlbum  = '';
          let albumProgress = 0;
          let delphiYield   = 0;

          // Pré-constrói índices de nomes de arquivo em disco (uma varredura por diretório)
          // em vez de chamar findFileInTree (busca recursiva síncrona) para cada linha do
          // ARQUIVOS_SISTEMA — em coletâneas grandes isso travava o processo main inteiro.
          const buildDirIndex = (dirs, maxDepth = 4) => {
            const index = new Set();
            const addDir = (dir, depth = 0) => {
              if (!dir || !fs.existsSync(dir)) return;
              try {
                for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                  if (entry.isFile()) index.add(entry.name.toLowerCase());
                  else if (entry.isDirectory() && depth < maxDepth) addDir(path.join(dir, entry.name), depth + 1);
                }
              } catch (_) {}
            };
            for (const d of dirs) addDir(d);
            return index;
          };
          const audioIndex = buildDirIndex([userMedia, getAutoMediaDir(null, true), getAutoMediaDir()]);
          const coverIndex = buildDirIndex([getAutoCapasDir(), getAutoCapasDir(true)]);
          const imageIndex = buildDirIndex([getAutoImagesDir(), getAutoImagesDir(true)]);
          // Índice por nome (case-insensitive) do install/writable root, igual aos
          // três acima — a checagem por caminho exato logo abaixo
          // (fs.existsSync(path.join(installRoot, urlNorm))) compara contra o
          // "URL" gravado no ARQUIVOS_SISTEMA do Delphi SEM normalizar
          // maiúsculas/minúsculas, ao contrário de todo o resto desta função. Em
          // Windows/macOS (filesystem case-insensitive) isso nunca dava
          // problema; em Linux, uma diferença de caixa entre o nome gravado
          // pelo app Delphi original e o nome real no disco fazia um arquivo
          // que EXISTE ser reportado como "faltando" (e baixado de novo,
          // duplicado, numa pasta diferente).
          const installRootIndex  = installRoot  ? buildDirIndex([installRoot])  : null;
          const writableRootIndex = writableRoot ? buildDirIndex([writableRoot]) : null;

          const getGroup = (key, name) => {
            if (!albumMap.has(key)) albumMap.set(key, { name, totalFiles: 0, foundFiles: 0, items: [] });
            return albumMap.get(key);
          };

          for (const row of rows) {
            const type = tipoMap[row.TIPO];
            if (!type) continue; // ignora ARQUIVOS_ADICIONAIS

            const urlNorm = (row.URL || '').replace(/\\/g, path.sep);
            const dedupKey = urlNorm.toLowerCase();
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            totalFiles++;
            typeStats[type]; // acesso para garantir init (já feito no emptyStats)

            // Determina grupo
            let groupKey, groupName;
            if (type === 'audio') {
              const chave = (row.CHAVE || '').replace(/\\/g, '/');
              const slash = chave.indexOf('/');
              groupKey  = slash > 0 ? chave.slice(0, slash) : 'Sem álbum';
              groupName = groupKey;
              // Emite progresso ao mudar de álbum
              if (groupKey !== currentAlbum) {
                currentAlbum = groupKey;
                albumProgress++;
                await sendProgress(albumProgress, totalAlbums, groupName);
              }
            } else if (type === 'cover') {
              groupKey = '__capas__'; groupName = 'Capas de álbuns';
            } else {
              groupKey = '__imagens__'; groupName = 'Imagens de fundo';
            }

            // Verifica existência do arquivo (índices pré-construídos — sem busca recursiva por linha)
            let exists = false;
            const fileName = row.ARQUIVO || path.basename(urlNorm);
            const fileNameLower = fileName.toLowerCase();
            if (installRoot)  exists = fs.existsSync(path.join(installRoot, urlNorm)) || installRootIndex.has(fileNameLower);
            if (!exists)      exists = fs.existsSync(path.join(writableRoot, urlNorm)) || (writableRootIndex?.has(fileNameLower) ?? false);
            if (!exists && type === 'audio')  exists = audioIndex.has(fileNameLower);
            if (!exists && type === 'cover')  exists = coverIndex.has(fileNameLower);
            if (!exists && type === 'image')  exists = imageIndex.has(fileNameLower);

            // Cede o event loop a cada 10 entradas para não travar a UI
            if (++delphiYield % 10 === 0) await new Promise(resolve => setImmediate(resolve));

            const group = getGroup(groupKey, groupName);
            group.totalFiles++;
            if (exists) {
              foundFiles++;
              typeStats[type].found++;
              group.foundFiles++;
            } else {
              typeStats[type].missing++;
              // URL para download (formato app-local:// compatível com files:download-missing)
              let dlUrl = '';
              const chaveNorm = (row.CHAVE || '').replace(/\\/g, '/');
              const slash = chaveNorm.indexOf('/');
              if (type === 'audio' && slash > 0) {
                dlUrl = `app-local://musicas/${encodeURIComponent(chaveNorm.slice(0, slash))}/${encodeURIComponent(fileName)}`;
              } else if (type === 'audio') {
                dlUrl = `app-local://musicas/${encodeURIComponent(fileName)}`;
              } else if (type === 'cover') {
                dlUrl = `app-local://capas/${encodeURIComponent(fileName)}`;
              } else {
                dlUrl = `app-local://imagens/${encodeURIComponent(fileName)}`;
              }
              group.items.push({
                url:     dlUrl,
                dest:    path.join(writableRoot, urlNorm),
                type,
                name:    fileName,
                relPath: row.URL || urlNorm,
              });
            }
          }

          // Monta allAlbums (álbuns reais primeiro, grupos virtuais por último)
          const isVirtual = (k) => k === '__capas__' || k === '__imagens__';
          const allAlbums   = [];
          const withMissing = [];
          for (const [key, grp] of albumMap) {
            const entry = {
              id_album:   null,
              name:       isVirtual(key) ? grp.name : key,
              url_image:  '',
              totalFiles: grp.totalFiles,
              foundFiles: grp.foundFiles,
              missing:    grp.items.length,
              items:      grp.items,
            };
            allAlbums.push(entry);
            if (grp.items.length > 0) withMissing.push(entry);
          }
          withMissing.sort((a, b) => {
            const av = a.name === 'Capas de álbuns' || a.name === 'Imagens de fundo';
            const bv = b.name === 'Capas de álbuns' || b.name === 'Imagens de fundo';
            if (av !== bv) return av ? 1 : -1;
            return b.missing - a.missing || a.name.localeCompare(b.name);
          });
          const allMissing = withMissing.flatMap(a => a.items)
            .sort((a, b) => a.name.localeCompare(b.name));

          // Persiste nos album_*.json/music_*.json os arquivos que este scan
          // encontrou (mesma função rodada após um download, ver
          // syncLocalFileUrls acima) — sem isso, o Centro de Downloads
          // (files:check-albums-complete, que lê fileUrlExists nesses JSONs)
          // continuava achando os mesmos arquivos "faltando" mesmo depois do
          // "Localizar Arquivos" já ter confirmado que eles existem no disco
          // (ex.: instalação legada do LouvorJA Delphi, nunca baixada pelo
          // app), porque os dois nunca compartilhavam esse resultado.
          if (foundFiles > 0) {
            try { await syncLocalFileUrls(getDbDir()); } catch (_) {}
          }

          return {
            total:      uniqueAudioAlbums.size,  // álbuns de áudio únicos (igual ao Delphi)
            totalFiles,
            foundFiles,
            albums:     withMissing,
            allAlbums,
            allMissing,
            stats:      typeStats,
            source:     'delphi',
          };
        }
      } catch (e) {
        console.error('[IPC] files:scan-albums (delphi) error:', e.message);
        // cai no scan JSON abaixo
      }
    }

    // ── Scan via JSON (fallback quando banco Delphi não está disponível) ────
    try {
      const dbDir = getDbDir();
      if (!fs.existsSync(dbDir)) return emptyResult();

      const albumFiles = fs.readdirSync(dbDir)
        .filter(f => f.startsWith('album_') && f.endsWith('.json'))
        .filter(f => (scope === 'es') === isSpanishAlbumFile(f));
      if (!albumFiles.length) return emptyResult();

      const seen        = new Set();
      const withMissing = [];
      const allAlbums   = [];
      const typeStats   = emptyStats();
      const musicCache  = new Map(); // reaproveitado pelo syncLocalFileUrls no fim
      let totalFiles = 0;
      let foundFiles = 0;

      const toRelPath = (destAbs) => {
        for (const base of [getWritableBase(), getInstallDir()]) {
          if (destAbs.toLowerCase().startsWith(base.toLowerCase() + path.sep) ||
              destAbs.toLowerCase().startsWith(base.toLowerCase() + '/')) {
            return destAbs.slice(base.length + 1);
          }
        }
        const idx = destAbs.search(/config[/\\]/i);
        return idx >= 0 ? destAbs.slice(idx) : path.basename(destAbs);
      };

      // Pré-constrói índice de nomes de arquivos de áudio em todos os diretórios conhecidos.
      // Evita chamar findFileInTree (busca recursiva lenta) para cada arquivo individualmente.
      const buildAudioIndex = () => {
        const index = new Set();
        const delphiCfg = getSqliteConfigDir();
        const dirs = [
          Store.get('media_base_folder'),
          getAutoMediaDir(null, true),
          getAutoMediaDir(),
          delphiCfg ? path.join(delphiCfg, 'musicas') : null,
        ].filter(Boolean);
        const addDir = (dir, depth = 0) => {
          if (!dir || !fs.existsSync(dir)) return;
          try {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              if (entry.isFile()) {
                const lower = entry.name.toLowerCase();
                index.add(lower);
                index.add(lower.replace(/\.[^.]+$/, ''));
              } else if (entry.isDirectory() && depth < 3) {
                addDir(path.join(dir, entry.name), depth + 1);
              }
            }
          } catch (_) {}
        };
        for (const d of dirs) addDir(d);
        return index;
      };
      const audioIndex = buildAudioIndex();

      const delphiCfgAlbum = getSqliteConfigDir();
      const capasR         = getAutoCapasDir();
      const imgsR          = getAutoImagesDir();
      const delphiCapasR   = delphiCfgAlbum ? path.join(delphiCfgAlbum, 'capas')   : null;
      const delphiImgsR    = delphiCfgAlbum ? path.join(delphiCfgAlbum, 'imagens') : null;

      for (let i = 0; i < albumFiles.length; i++) {
        const af = albumFiles[i];
        let albumData;
        try { albumData = JSON.parse(fs.readFileSync(path.join(dbDir, af), 'utf8')); }
        catch (_) { continue; }

        const albumName = albumData.name || af.replace(/\.json$/, '');
        await sendProgress(i + 1, albumFiles.length, albumName);

        const capasW   = getAutoCapasDir(true);
        const audioW   = getAutoMediaDir(resolveAlbumFolder(albumData, dbDir) || albumName, true);
        const imgsW    = getAutoImagesDir(true);

        const missingItems    = [];
        const albumStartTotal = totalFiles;
        const albumStartFound = foundFiles;

        const chk = (rawUrl, destW, type) => {
          if (!rawUrl) return;
          const name = safeBasename(rawUrl);
          if (!name) return;
          const dest = path.join(destW, name);
          if (seen.has(dest)) return;
          seen.add(dest);
          totalFiles++;
          let exists = fileUrlExists(rawUrl) || fs.existsSync(dest);
          if (!exists) {
            if (type === 'audio') {
              const lower = name.toLowerCase();
              exists = audioIndex.has(lower) || audioIndex.has(lower.replace(/\.[^.]+$/, ''));
            } else if (type === 'cover') {
              exists = fs.existsSync(path.join(capasR, name))
                    || !!(delphiCapasR && fs.existsSync(path.join(delphiCapasR, name)));
            } else if (type === 'image') {
              exists = fs.existsSync(path.join(imgsR, name))
                    || !!(delphiImgsR && fs.existsSync(path.join(delphiImgsR, name)));
            }
          }
          if (exists) {
            foundFiles++;
            typeStats[type].found++;
          } else {
            typeStats[type].missing++;
            missingItems.push({ url: rawUrl, dest, type, name, relPath: toRelPath(dest) });
          }
        };

        chk(albumData.url_image, capasW, 'cover');
        let musicIdx = 0;
        for (const music of (albumData.musics || [])) {
          const md = await ensureMusicJsonCached(dbDir, dbBaseUrl, token, music.id_music);
          if (!md) continue;
          musicCache.set(String(music.id_music), md);
          chk(md.url_music, audioW, 'audio');
          chk(md.url_instrumental_music, audioW, 'audio');
          chk(md.url_image, imgsW, 'image');
          const slides = Array.isArray(md.slides) ? md.slides : [];
          for (const s of slides) chk(s?.url_image, imgsW, 'image');
          // Cede o event loop a cada 5 músicas para manter a UI responsiva
          if (++musicIdx % 5 === 0) await new Promise(resolve => setImmediate(resolve));
        }

        const albumTotal = totalFiles - albumStartTotal;
        const albumFound = foundFiles - albumStartFound;
        allAlbums.push({
          id_album: albumData.id_album, name: albumName, url_image: albumData.url_image || '',
          totalFiles: albumTotal, foundFiles: albumFound, missing: missingItems.length, items: missingItems,
        });
        if (missingItems.length > 0) {
          withMissing.push({
            id_album: albumData.id_album, name: albumName, url_image: albumData.url_image || '',
            missing: missingItems.length, items: missingItems,
          });
        }
      }

      withMissing.sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
      const allMissing = withMissing.flatMap(a => a.items).sort((a, b) => a.name.localeCompare(b.name));

      // Mesmo motivo do branch Delphi acima — persiste o que este scan achou,
      // pro Centro de Downloads (files:check-albums-complete) enxergar. Só os
      // álbuns varridos agora (os do idioma escolhido).
      if (foundFiles > 0) {
        try { await syncLocalFileUrls(dbDir, albumFiles, musicCache); } catch (_) {}
      }

      return {
        total: albumFiles.length, totalFiles, foundFiles,
        albums: withMissing, allAlbums, allMissing, stats: typeStats, source: 'json',
      };
    } catch (e) {
      console.error('[IPC] files:scan-albums error:', e.message);
      return { ...emptyResult(), error: e.message };
    }
  });

  // Verifica completude de álbuns específicos por id (usa ensureAlbumJsonCached,
  // que busca o album_<id>.json na API quando ainda não está em cache — assim
  // um álbum nunca baixado pelo app, mas com todos os arquivos já presentes
  // (ex: instalação legada do LouvorJA Delphi), também é avaliado corretamente).
  // Diferente de files:scan-albums, sempre lê os JSONs diretamente por id — não
  // usa o ARQUIVOS_SISTEMA do SQLite Delphi, cujas entradas têm id_album nulo e
  // não dá pra casar com os ids pedidos.
  ipcMain.handle('files:check-albums-complete', async (_event, albumIds, dbBaseUrl, token) => {
    const result = {};
    if (!Array.isArray(albumIds) || !albumIds.length) return result;

    // Nomes de arquivo de cada pasta de álbum, lidos uma vez por chamada. Antes cada
    // áudio ausente percorria a árvore inteira de músicas, o que deixava a tela lenta.
    const folderIndex = new Map();
    const namesIn = (dir) => {
      if (!folderIndex.has(dir)) {
        const names = new Set();
        const walk = (d, depth = 0) => {
          if (depth > 3 || !fs.existsSync(d)) return;
          try {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
              else names.add(e.name.toLowerCase());
            }
          } catch (_) { /* pasta sem leitura */ }
        };
        walk(dir);
        folderIndex.set(dir, names);
      }
      return folderIndex.get(dir);
    };

    const dbDir = getDbDir();

    const capasR = getAutoCapasDir();
    const capasW = getAutoCapasDir(true);
    const imgsR  = getAutoImagesDir();
    const imgsW  = getAutoImagesDir(true);

    for (const id of albumIds) {
      const albumData = await ensureAlbumJsonCached(dbDir, dbBaseUrl, token, id);
      if (!albumData) continue;

      const albumName = albumData.name || `album_${id}`;
      const albumFolder = resolveAlbumFolder(albumData, dbDir) || albumName;
      const audioW = getAutoMediaDir(albumFolder, true);
      const audioR = getAutoMediaDir(albumFolder, false);

      let totalFiles = 0, foundFiles = 0, missing = 0;

      const check = (rawUrl, dirW, dirR, type) => {
        if (!rawUrl) return;
        // Fundos gerados para os álbuns em espanhol (es_*.jpg) não estão em
        // nenhum servidor: não dá para baixá-los, então não contam como
        // "faltando" (o slide usa o fundo padrão sem eles).
        if (type === 'image' && Number(id) >= 9000 && /\/es_[0-9a-f]+\.\w+$/i.test(String(rawUrl).split('?')[0]) && !fileUrlExists(rawUrl)) return;
        totalFiles++;
        if (fileUrlExists(rawUrl)) { foundFiles++; return; }
        const name = safeBasename(rawUrl);
        if (!name) { missing++; return; }
        let exists = fs.existsSync(path.join(dirW, name));
        if (!exists && dirR) exists = fs.existsSync(path.join(dirR, name));
        if (!exists && type === 'audio') exists = namesIn(dirR).has(name.toLowerCase()) || namesIn(dirW).has(name.toLowerCase());
        if (exists) foundFiles++; else missing++;
      };

      check(albumData.url_image, capasW, capasR, 'cover');

      for (const music of (albumData.musics || [])) {
        const md = await ensureMusicJsonCached(dbDir, dbBaseUrl, token, music.id_music);
        // Sem o JSON da música (comum em álbum instalado do LouvorJA Delphi legado,
        // ou offline sem conexão pra buscar) não dá pra saber o nome esperado do
        // arquivo — contar como "faltando" aqui inflava o aviso em "Meus Downloads"
        // mesmo quando o áudio de fato existe em disco. Mesmo critério tolerante já
        // usado em files:scan-missing (ver ensureMusicJsonCached acima).
        if (!md) continue;
        check(md.url_music, audioW, audioR, 'audio');
        check(md.url_instrumental_music, audioW, audioR, 'audio');
        check(md.url_image, imgsW, imgsR, 'image');
        const slideList = Array.isArray(md.slides) ? md.slides
          : (md.lyric && typeof md.lyric === 'object' ? Object.values(md.lyric) : []);
        for (const s of slideList) check(s?.url_image, imgsW, imgsR, 'image');
      }

      result[String(id)] = { missing, totalFiles, foundFiles };
    }

    return result;
  });

  ipcMain.handle('files:download-missing', async (event, missingList, filesBaseUrl, token) => {
    try {
      const hdrs  = token ? { 'Api-Token': token } : {};
      const total = missingList.length;
      let downloaded = 0, errors = 0;
      let totalBytesDownloaded = 0;
      const startTime = Date.now();

      const formatSize = (bytes) => {
        if (!bytes || bytes <= 0) return '';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      };

      const send = (current, message, fileSize = 0, fileBytes = 0) => {
        const elapsed = (Date.now() - startTime) / 1000;
        const speed   = elapsed > 0 ? totalBytesDownloaded / elapsed : 0; // bytes/s
        const speedStr = speed > 0 ? `${formatSize(speed)}/s` : '';
        try {
          event.sender.send('files:download-progress', {
            current, total, message,
            fileSize:  formatSize(fileSize),
            speed:     speedStr,
          });
        } catch (_) {}
      };

      // Versão de downloadBinary que retorna o tamanho do arquivo baixado
      const downloadBinaryWithSize = async (url, destPath) => {
        try {
          if (fs.existsSync(destPath)) {
            const existing = fs.statSync(destPath).size;
            return { ok: true, size: existing, skipped: true };
          }
          const resp = await net.fetch(url, Object.keys(hdrs).length ? { headers: hdrs } : {});
          if (!resp.ok) return { ok: false, size: 0 };
          const contentLength = parseInt(resp.headers.get('content-length') || '0', 10);
          const buffer = Buffer.from(await resp.arrayBuffer());
          if (!buffer.length) return { ok: false, size: 0 };
          const dir = path.dirname(destPath);
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(destPath, buffer);
          return { ok: true, size: buffer.length || contentLength };
        } catch (e) {
          console.error('[IPC] downloadBinaryWithSize error:', e.message, '| url:', url);
          return { ok: false, size: 0 };
        }
      };

      for (let i = 0; i < missingList.length; i++) {
        const item = missingList[i];
        if (!item || !item.dest) {
          console.warn('[IPC] files:download-missing item inválido no índice', i, item);
          errors++;
          continue;
        }

        send(i, `[${i + 1}/${total}] ${item.name || path.basename(item.dest)}`);
        const url = resolveFileUrl(item.url, filesBaseUrl);
        if (!url) {
          console.warn('[IPC] files:download-missing URL não resolvida:', item.url);
          errors++;
          continue;
        }

        const { ok, size } = await downloadBinaryWithSize(url, item.dest);
        if (ok) {
          downloaded++;
          totalBytesDownloaded += size;
          send(i + 1, `[${i + 1}/${total}] ${item.name}`, size);
        } else {
          errors++;
          console.warn('[IPC] files:download-missing falhou:', item.url);
          send(i + 1, `[${i + 1}/${total}] Erro: ${item.name}`);
        }
      }

      send(total, `Concluído! ${downloaded} baixado(s), ${errors} erro(s).`);

      // Após os downloads, sincroniza os JSONs locais com os novos file:// URLs
      try { await syncLocalFileUrls(getDbDir()); } catch (_) {}

      return { success: true, downloaded, errors };
    } catch (e) {
      console.error('[IPC] files:download-missing error:', e.message);
      return { success: false, error: e.message };
    }
  });

  console.log('[IPC] Handlers registrados com sucesso');
}

module.exports = { setupIpc };
