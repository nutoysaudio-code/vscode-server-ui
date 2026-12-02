import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { ServerManager } from './server/server';

interface ServerState {
  running: boolean;
  pid?: number;
  port: number;
  uptime?: number;
  startTime?: string;
  connections: number;
  errors: string[];
  logs: LogEntry[];
}

interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  source?: string;
}

interface Config {
  serverPath: string;
  port: number;
  pollInterval: number;
  autoStart: boolean;
}

interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  pid?: number;
  error?: string;
}

export function activate(context: vscode.ExtensionContext): void {
  console.log('Server UI extension activated');

  // Configuration
  const getConfig = (): Config => {
    const config = vscode.workspace.getConfiguration('serverUI');
    return {
      serverPath: config.get<string>('serverPath', '${workspaceFolder}/server.js'),
      port: config.get<number>('port', 3000),
      pollInterval: config.get<number>('pollInterval', 2000),
      autoStart: config.get<boolean>('autoStart', false)
    };
  };

  let config = getConfig();
  let panel: vscode.WebviewPanel | undefined;
  let pollingInterval: NodeJS.Timeout | undefined;
  let serverManager: ServerManager | undefined;
  let currentPort = config.port;

  // Resolve server path with workspace folder
  const resolveServerPath = (serverPath: string): string => {
    return serverPath.replace('${workspaceFolder}', vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || '');
  };

  // Create or show the webview panel
  const createOrShowPanel = (): vscode.WebviewPanel => {
    if (panel) {
      panel.reveal(vscode.ViewColumn.One);
      return panel;
    }

    panel = vscode.window.createWebviewPanel(
      'serverUI',
      'Server UI',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.file(path.join(context.extensionPath, 'dist', 'webview')),
          vscode.Uri.file(context.extensionPath)
        ]
      }
    );

    panel.webview.html = getWebviewContent(panel.webview, context.extensionUri);

    panel.onDidDispose(() => {
      panel = undefined;
      stopPolling();
    }, null, context.subscriptions);

    // Handle messages from webview
    panel.webview.onDidReceiveMessage(async (message) => {
      switch (message.command) {
        case 'start':
          await startServer();
          break;
        case 'stop':
          await stopServer();
          break;
        case 'restart':
          await restartServer();
          break;
        case 'changePort':
          await changePort(message.port);
          break;
        case 'clearLogs':
          clearLogs();
          break;
        case 'ready':
          // Webview is ready, send initial state
          await fetchAndSendState();
          break;
      }
    }, null, context.subscriptions);

    return panel;
  };

  // Get webview HTML content
  const getWebviewContent = (webview: vscode.Webview, extensionUri: vscode.Uri): string => {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'dashboard.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'dashboard.css'));
    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src http: https: ws:;">
  <link rel="stylesheet" href="${styleUri}">
  <title>Server UI Dashboard</title>
</head>
<body>
  <div class="dashboard">
    <header class="header">
      <div class="header-left">
        <h1>🖥️ Server UI</h1>
        <span class="status-badge" id="statusBadge">Detenido</span>
      </div>
      <div class="header-right">
        <div class="port-control">
          <label for="portInput">Puerto:</label>
          <input type="number" id="portInput" value="${currentPort}" min="1" max="65535">
          <button id="applyPort" class="btn btn-secondary">Aplicar</button>
        </div>
        <div class="button-group">
          <button id="btnStart" class="btn btn-success" title="Iniciar (Ctrl+Alt+S)">▶ Iniciar</button>
          <button id="btnStop" class="btn btn-danger" title="Detener (Ctrl+Alt+X)" disabled>■ Detener</button>
          <button id="btnRestart" class="btn btn-warning" title="Reiniciar (Ctrl+Alt+R)" disabled>↻ Reiniciar</button>
        </div>
      </div>
    </header>

    <div class="metrics">
      <div class="metric-card">
        <span class="metric-value" id="uptime">0s</span>
        <span class="metric-label">Uptime</span>
      </div>
      <div class="metric-card">
        <span class="metric-value" id="connections">0</span>
        <span class="metric-label">Conexiones WS</span>
      </div>
      <div class="metric-card">
        <span class="metric-value" id="logCount">0</span>
        <span class="metric-label">Logs</span>
      </div>
      <div class="metric-card">
        <span class="metric-value" id="errorCount">0</span>
        <span class="metric-label">Errores</span>
      </div>
    </div>

    <div class="tabs">
      <button class="tab-btn active" data-tab="logs">📋 Logs</button>
      <button class="tab-btn" data-tab="errors">❌ Errores</button>
      <button class="tab-btn" data-tab="connections">🔌 Conexiones</button>
    </div>

    <div class="tab-content">
      <div class="tab-panel active" id="logsPanel">
        <div class="panel-header">
          <h3>Logs del Servidor</h3>
          <div class="log-controls">
            <select id="logLevelFilter">
              <option value="">Todos</option>
              <option value="info">Info</option>
              <option value="warn">Warn</option>
              <option value="error">Error</option>
              <option value="debug">Debug</option>
            </select>
            <button id="clearLogs" class="btn btn-ghost">Limpiar</button>
          </div>
        </div>
        <div class="log-container" id="logsContainer"></div>
      </div>

      <div class="tab-panel" id="errorsPanel">
        <div class="panel-header">
          <h3>Errores</h3>
          <button id="clearErrors" class="btn btn-ghost">Limpiar</button>
        </div>
        <div class="log-container" id="errorsContainer"></div>
      </div>

      <div class="tab-panel" id="connectionsPanel">
        <div class="panel-header">
          <h3>Conexiones Activas</h3>
        </div>
        <div class="connections-list" id="connectionsContainer">
          <p class="empty-state">No hay conexiones activas</p>
        </div>
      </div>
    </div>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  };

  // Send state to webview
  const sendStateToWebview = (state: ServerState): void => {
    if (panel) {
      panel.webview.postMessage({ command: 'updateState', state });
    }
  };

  // Fetch state from server API
  const fetchState = async (): Promise<ServerState | null> => {
    try {
      const response = await fetch(`http://localhost:${currentPort}/api/status`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      return null;
    }
  };

  // Fetch and send state to webview
  const fetchAndSendState = async (): Promise<void> => {
    const state = await fetchState();
    if (state) {
      sendStateToWebview(state);
    } else if (serverManager) {
      // Fallback to local server manager state
      const managerStatus = (serverManager as any).status;
      if (managerStatus) {
        sendStateToWebview({
          running: managerStatus.running || false,
          port: currentPort,
          connections: managerStatus.connections || 0,
          errors: managerStatus.errors || [],
          logs: managerStatus.logs || []
        });
      }
    }
  };

  // Start polling
  const startPolling = (): void => {
    stopPolling();
    pollingInterval = setInterval(fetchAndSendState, config.pollInterval);
  };

  // Stop polling
  const stopPolling = (): void => {
    if (pollingInterval) {
      clearInterval(pollingInterval);
      pollingInterval = undefined;
    }
  };

  // Start server
  const startServer = async (): Promise<void> => {
    const serverPath = resolveServerPath(config.serverPath);
    
    if (!fs.existsSync(serverPath)) {
      vscode.window.showErrorMessage(`Servidor no encontrado: ${serverPath}`);
      return;
    }

    try {
      const response = await fetch(`http://localhost:${currentPort}/api/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptPath: serverPath })
      });
      
      const result = await response.json() as ApiResponse;
      if (result.success) {
        vscode.window.showInformationMessage('Servidor iniciado');
        startPolling();
      } else {
        vscode.window.showErrorMessage(`Error: ${result.message || 'Unknown error'}`);
      }
    } catch (err) {
      // If API not available, start local manager
      if (!serverManager) {
        serverManager = new ServerManager(currentPort);
        await serverManager.listen();
      }
      // Access the public method via the class instance
      const result = (serverManager as any).startServer(serverPath);
      if (result.success) {
        vscode.window.showInformationMessage('Servidor iniciado (local)');
        startPolling();
      } else {
        vscode.window.showErrorMessage(`Error: ${result.message}`);
      }
    }
  };

  // Stop server
  const stopServer = async (): Promise<void> => {
    try {
      const response = await fetch(`http://localhost:${currentPort}/api/stop`, {
        method: 'POST'
      });
      const result = await response.json() as ApiResponse;
      if (result.success) {
        vscode.window.showInformationMessage('Servidor detenido');
        stopPolling();
      }
    } catch (err) {
      if (serverManager) {
        const result = (serverManager as any).stopServer();
        if (result.success) {
          vscode.window.showInformationMessage('Servidor detenido (local)');
          stopPolling();
        }
      }
    }
  };

  // Restart server
  const restartServer = async (): Promise<void> => {
    const serverPath = resolveServerPath(config.serverPath);
    
    try {
      const response = await fetch(`http://localhost:${currentPort}/api/restart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptPath: serverPath })
      });
      const result = await response.json() as ApiResponse;
      if (result.success) {
        vscode.window.showInformationMessage('Servidor reiniciado');
      }
    } catch (err) {
      await stopServer();
      await new Promise(r => setTimeout(r, 500));
      await startServer();
    }
  };

  // Change port
  const changePort = async (newPort: number): Promise<void> => {
    if (newPort < 1 || newPort > 65535) {
      vscode.window.showErrorMessage('Puerto inválido (1-65535)');
      return;
    }

    // Check if server is running using local manager
    if (serverManager) {
      const managerStatus = (serverManager as any).status;
      if (managerStatus?.running) {
        vscode.window.showErrorMessage('Detén el servidor antes de cambiar el puerto');
        return;
      }
    }

    try {
      const response = await fetch(`http://localhost:${currentPort}/api/port`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: newPort })
      });
      const result = await response.json() as ApiResponse;
      if (result.success) {
        currentPort = newPort;
        config.port = newPort;
        vscode.window.showInformationMessage(`Puerto cambiado a ${newPort}`);
        if (panel) {
          panel.webview.postMessage({ command: 'portChanged', port: newPort });
        }
      }
    } catch (err) {
      if (serverManager) {
        const result = (serverManager as any).changePort(newPort);
        if (result.success) {
          currentPort = newPort;
          config.port = newPort;
          vscode.window.showInformationMessage(`Puerto cambiado a ${newPort}`);
          if (panel) {
            panel.webview.postMessage({ command: 'portChanged', port: newPort });
          }
        }
      }
    }
  };

  // Clear logs
  const clearLogs = async (): Promise<void> => {
    try {
      await fetch(`http://localhost:${currentPort}/api/logs/clear`, { method: 'POST' });
    } catch (err) {
      // Ignore
    }
  };

  // Commands
  const openDashboard = vscode.commands.registerCommand('serverUI.openDashboard', () => {
    createOrShowPanel();
  });

  const startCmd = vscode.commands.registerCommand('serverUI.start', async () => {
    createOrShowPanel();
    await startServer();
  });

  const stopCmd = vscode.commands.registerCommand('serverUI.stop', async () => {
    await stopServer();
  });

  const restartCmd = vscode.commands.registerCommand('serverUI.restart', async () => {
    createOrShowPanel();
    await restartServer();
  });

  const changePortCmd = vscode.commands.registerCommand('serverUI.changePort', async () => {
    const newPort = await vscode.window.showInputBox({
      prompt: 'Nuevo puerto',
      value: currentPort.toString(),
      validateInput: (value) => {
        const port = parseInt(value, 10);
        if (isNaN(port) || port < 1 || port > 65535) {
          return 'Puerto debe ser entre 1 y 65535';
        }
        return null;
      }
    });
    if (newPort) {
      await changePort(parseInt(newPort, 10));
    }
  });

  const clearLogsCmd = vscode.commands.registerCommand('serverUI.clearLogs', () => {
    clearLogs();
  });

  // Configuration change listener
  const configChangeListener = vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('serverUI')) {
      config = getConfig();
      currentPort = config.port;
    }
  });

  // Auto-start if configured
  if (config.autoStart) {
    setTimeout(() => {
      createOrShowPanel();
      startServer();
    }, 1000);
  }

  context.subscriptions.push(
    openDashboard,
    startCmd,
    stopCmd,
    restartCmd,
    changePortCmd,
    clearLogsCmd,
    configChangeListener
  );
}

export function deactivate(): void {
  console.log('Server UI extension deactivated');
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}