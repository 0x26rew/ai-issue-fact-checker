const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');

let mainWindow;

async function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url + '/api/status');
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('本機服務啟動逾時。');
}

function makeWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 650,
    title: 'AI Issue Fact Checker',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) shell.openExternal(target);
    return { action: 'deny' };
  });
  mainWindow.loadURL(url);
  mainWindow.on('closed', () => { mainWindow = null; });
}

function installMenu() {
  const template = [
    {
      label: 'AI Issue Fact Checker',
      submenu: [
        { label: '開啟 API 設定資料夾', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: '結束' }
      ]
    },
    { label: '編輯', submenu: [{ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '檢視', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
  try {
    const userData = app.getPath('userData');
    await fs.mkdir(path.join(userData, 'reports'), { recursive: true });
    const envPath = path.join(userData, '.env');
    try { await fs.access(envPath); }
    catch { await fs.copyFile(path.join(__dirname, '../.env.example'), envPath); }
    process.chdir(userData);
    process.env.DATA_DIR = path.join(userData, 'reports');
    process.env.PORT = String(await findAvailablePort());
    const url = 'http://127.0.0.1:' + process.env.PORT;
    require('../src/server');
    await waitForServer(url);
    installMenu();
    makeWindow(url);
  } catch (error) {
    dialog.showErrorBox('啟動失敗', error.message + '\n\n請重新啟動應用程式。');
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) app.quit();
});

app.on('window-all-closed', () => app.quit());
