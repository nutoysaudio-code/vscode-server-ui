// Server UI Dashboard - Webview Script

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

interface VsCodeApi {
  postMessage: (message: any) => void;
  getState: () => any;
  setState: (state: any) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

class Dashboard {
  private vscode: VsCodeApi;
  private state: ServerState = {
    running: false,
    port: 3000,
    connections: 0,
    errors: [],
    logs: []
  };
  private currentTab = 'logs';
  private logLevelFilter = '';
  private maxLogEntries = 500;

  // DOM Elements
  private statusBadge!: HTMLElement;
  private uptimeEl!: HTMLElement;
  private connectionsEl!: HTMLElement;
  private logCountEl!: HTMLElement;
  private errorCountEl!: HTMLElement;
  private portInput!: HTMLInputElement;
  private btnStart!: HTMLButtonElement;
  private btnStop!: HTMLButtonElement;
  private btnRestart!: HTMLButtonElement;
  private btnApplyPort!: HTMLButtonElement;
  private logsContainer!: HTMLElement;
  private errorsContainer!: HTMLElement;
  private connectionsContainer!: HTMLElement;
  private logLevelFilterEl!: HTMLSelectElement;
  private tabButtons!: NodeListOf<HTMLButtonElement>;
  private tabPanels!: NodeListOf<HTMLElement>;

  constructor() {
    this.vscode = acquireVsCodeApi();
    this.init();
  }

  private init(): void {
    this.cacheElements();
    this.bindEvents();
    this.requestInitialState();
  }

  private cacheElements(): void {
    this.statusBadge = document.getElementById('statusBadge')!;
    this.uptimeEl = document.getElementById('uptime')!;
    this.connectionsEl = document.getElementById('connections')!;
    this.logCountEl = document.getElementById('logCount')!;
    this.errorCountEl = document.getElementById('errorCount')!;
    this.portInput = document.getElementById('portInput') as HTMLInputElement;
    this.btnStart = document.getElementById('btnStart') as HTMLButtonElement;
    this.btnStop = document.getElementById('btnStop') as HTMLButtonElement;
    this.btnRestart = document.getElementById('btnRestart') as HTMLButtonElement;
    this.btnApplyPort = document.getElementById('applyPort') as HTMLButtonElement;
    this.logsContainer = document.getElementById('logsContainer')!;
    this.errorsContainer = document.getElementById('errorsContainer')!;
    this.connectionsContainer = document.getElementById('connectionsContainer')!;
    this.logLevelFilterEl = document.getElementById('logLevelFilter') as HTMLSelectElement;
    this.tabButtons = document.querySelectorAll('.tab-btn');
    this.tabPanels = document.querySelectorAll('.tab-panel');
  }

  private bindEvents(): void {
    // Buttons
    this.btnStart.addEventListener('click', () => this.sendCommand('start'));
    this.btnStop.addEventListener('click', () => this.sendCommand('stop'));
    this.btnRestart.addEventListener('click', () => this.sendCommand('restart'));
    this.btnApplyPort.addEventListener('click', () => this.applyPort());

    // Port input - Enter key
    this.portInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') this.applyPort();
    });

    // Log level filter
    this.logLevelFilterEl.addEventListener('change', (e: Event) => {
      this.logLevelFilter = (e.target as HTMLSelectElement).value;
      this.renderLogs();
    });

    // Clear logs
    document.getElementById('clearLogs')?.addEventListener('click', () => {
      this.sendCommand('clearLogs');
    });

    document.getElementById('clearErrors')?.addEventListener('click', () => {
      this.state.errors = [];
      this.renderErrors();
      this.updateMetrics();
    });

    // Tabs
    this.tabButtons.forEach(btn => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.tab!));
    });

    // Listen for messages from extension
    window.addEventListener('message', (event: MessageEvent) => {
      const message = event.data;
      switch (message.command) {
        case 'updateState':
          this.updateState(message.state);
          break;
        case 'portChanged':
          this.portInput.value = message.port.toString();
          this.state.port = message.port;
          break;
      }
    });
  }

  private requestInitialState(): void {
    this.sendCommand('ready');
  }

  private sendCommand(command: string, data?: any): void {
    this.vscode.postMessage({ command, ...data });
  }

  private applyPort(): void {
    const port = parseInt(this.portInput.value, 10);
    if (!isNaN(port) && port >= 1 && port <= 65535) {
      this.sendCommand('changePort', { port });
    }
  }

  private switchTab(tab: string): void {
    this.currentTab = tab;
    
    this.tabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    
    this.tabPanels.forEach(panel => {
      panel.classList.toggle('active', panel.id === `${tab}Panel`);
    });
  }

  private updateState(newState: ServerState): void {
    this.state = { ...this.state, ...newState };
    this.renderAll();
  }

  private renderAll(): void {
    this.renderStatus();
    this.renderMetrics();
    this.renderLogs();
    this.renderErrors();
    this.renderConnections();
    this.updateButtonStates();
  }

  private renderStatus(): void {
    this.statusBadge.textContent = this.state.running ? 'Ejecutándose' : 'Detenido';
    this.statusBadge.className = 'status-badge ' + (this.state.running ? 'running' : 'stopped');
  }

  private renderMetrics(): void {
    // Uptime
    if (this.state.uptime) {
      const secs = Math.floor(this.state.uptime / 1000);
      const mins = Math.floor(secs / 60);
      const hours = Math.floor(mins / 60);
      const days = Math.floor(hours / 24);
      
      let uptimeStr = '';
      if (days > 0) uptimeStr += `${days}d `;
      if (hours > 0) uptimeStr += `${hours % 24}h `;
      if (mins > 0) uptimeStr += `${mins % 60}m `;
      uptimeStr += `${secs % 60}s`;
      this.uptimeEl.textContent = uptimeStr;
    } else {
      this.uptimeEl.textContent = '0s';
    }

    this.connectionsEl.textContent = this.state.connections.toString();
    this.logCountEl.textContent = this.state.logs.length.toString();
    this.errorCountEl.textContent = this.state.errors.length.toString();
  }

  private updateMetrics(): void {
    this.logCountEl.textContent = this.state.logs.length.toString();
    this.errorCountEl.textContent = this.state.errors.length.toString();
  }

  private updateButtonStates(): void {
    this.btnStart.disabled = this.state.running;
    this.btnStop.disabled = !this.state.running;
    this.btnRestart.disabled = !this.state.running;
    this.portInput.disabled = this.state.running;
    this.btnApplyPort.disabled = this.state.running;
  }

  private renderLogs(): void {
    let logs = this.state.logs;
    
    if (this.logLevelFilter) {
      logs = logs.filter(log => log.level === this.logLevelFilter);
    }

    // Limit entries for performance
    const displayLogs = logs.slice(-this.maxLogEntries);

    if (displayLogs.length === 0) {
      this.logsContainer.innerHTML = '<p class="empty-state">No hay logs</p>';
      return;
    }

    this.logsContainer.innerHTML = displayLogs.map(log => this.formatLogEntry(log)).join('');
    
    // Auto-scroll to bottom if user was at bottom
    const container = this.logsContainer;
    const wasAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 50;
    if (wasAtBottom) {
      container.scrollTop = container.scrollHeight;
    }
  }

  private formatLogEntry(log: LogEntry): string {
    const date = new Date(log.timestamp);
    const timeStr = date.toLocaleTimeString('es-ES', { 
      hour12: false, 
      hour: '2-digit', 
      minute: '2-digit', 
      second: '2-digit'
    });
    const ms = date.getMilliseconds().toString().padStart(3, '0');
    
    const source = log.source ? `<span class="log-source">[${this.escapeHtml(log.source)}]</span>` : '';
    const levelClass = `log-level ${log.level}`;
    
    return `
      <div class="log-entry">
        <span class="log-time">${timeStr}.${ms}</span>
        <span class="${levelClass}">${log.level}</span>
        ${source}
        <span class="log-message">${this.escapeHtml(log.message)}</span>
      </div>
    `;
  }

  private renderErrors(): void {
    if (this.state.errors.length === 0) {
      this.errorsContainer.innerHTML = '<p class="empty-state">No hay errores</p>';
      return;
    }

    this.errorsContainer.innerHTML = this.state.errors
      .slice(-100)
      .map(err => `
        <div class="log-entry">
          <span class="log-level error">error</span>
          <span class="log-message">${this.escapeHtml(err)}</span>
        </div>
      `).join('');
  }

  private renderConnections(): void {
    // Since we only have count from REST API, show placeholder
    if (this.state.connections === 0) {
      this.connectionsContainer.innerHTML = '<p class="empty-state">No hay conexiones activas</p>';
      return;
    }

    this.connectionsContainer.innerHTML = `
      <div class="connection-item">
        <div class="connection-indicator"></div>
        <div class="connection-info">
          <div class="connection-id">${this.state.connections} conexión${this.state.connections !== 1 ? 'es' : ''} activa${this.state.connections !== 1 ? 's' : ''}</div>
          <div class="connection-meta">WebSocket connections to dashboard</div>
        </div>
      </div>
    `;
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => new Dashboard());
} else {
  new Dashboard();
}