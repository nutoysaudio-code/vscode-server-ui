// Demo Server for VSCode Server UI Extension
// This is a simple Express server that can be controlled by the extension

const express = require('express');
const { createServer } = require('http');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const PORT = process.env.PORT || 3000;

interface ServerStatus {
  running: boolean;
  pid?: number;
  port: number;
  uptime?: number;
  startTime?: Date;
  connections: number;
  errors: string[];
  logs: LogEntry[];
}

interface LogEntry {
  timestamp: Date;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  source?: string;
}

class DemoServerManager {
  private app: express.Application;
  private httpServer: any;
  private wss: WebSocketServer;
  private childProcess: any = null;
  private status: ServerStatus;
  private clients: Set<any> = new Set();
  private logBuffer: LogEntry[] = [];
  private maxLogEntries = 1000;
  private startTime: Date | null = null;

  constructor(private port: number) {
    this.status = {
      running: false,
      port: this.port,
      connections: 0,
      errors: [],
      logs: []
    };

    this.app = express();
    this.httpServer = createServer(this.app);
    this.wss = new WebSocketServer({ server: this.httpServer });

    this.setupMiddleware();
    this.setupRoutes();
    this.setupWebSocket();
  }

  private setupMiddleware(): void {
    this.app.use(express.json());
    this.app.use((req: any, res: any, next: any) => {
      const start = Date.now();
      res.on('finish', () => {
        const duration = Date.now() - start;
        this.addLog('info', `${req.method} ${req.path} ${res.statusCode} ${duration}ms`, 'http');
      });
      next();
    });
  }

  private setupRoutes(): void {
    this.app.get('/health', (req: any, res: any) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    this.app.get('/api/status', (req: any, res: any) => {
      res.json(this.getStatus());
    });

    this.app.get('/api/logs', (req: any, res: any) => {
      const limit = parseInt(req.query.limit as string) || 100;
      const level = req.query.level as string;
      let logs = this.logBuffer.slice(-limit);
      if (level) {
        logs = logs.filter(l => l.level === level);
      }
      res.json({ logs, total: this.logBuffer.length });
    });

    this.app.post('/api/start', (req: any, res: any) => {
      const result = this.startServer(req.body.scriptPath);
      res.json(result);
    });

    this.app.post('/api/stop', (req: any, res: any) => {
      const result = this.stopServer();
      res.json(result);
    });

    this.app.post('/api/restart', (req: any, res: any) => {
      const scriptPath = req.body.scriptPath;
      this.stopServer();
      setTimeout(() => {
        const result = this.startServer(scriptPath);
        res.json(result);
      }, 500);
    });

    this.app.post('/api/port', (req: any, res: any) => {
      const newPort = req.body.port;
      if (!newPort || newPort < 1 || newPort > 65535) {
        return res.status(400).json({ success: false, error: 'Puerto inválido' });
      }
      const result = this.changePort(newPort);
      res.json(result);
    });

    this.app.post('/api/logs/clear', (req: any, res: any) => {
      this.logBuffer = [];
      this.status.logs = [];
      this.broadcast({ type: 'logs', data: [] });
      res.json({ success: true });
    });

    // Demo API endpoints
    this.app.get('/', (req: any, res: any) => {
      res.json({ 
        message: 'Demo Server Running', 
        timestamp: new Date().toISOString(),
        uptime: this.startTime ? Date.now() - this.startTime.getTime() : 0
      });
    });

    this.app.get('/api/users', (req: any, res: any) => {
      res.json([{ id: 1, name: 'User 1' }, { id: 2, name: 'User 2' }]);
    });

    this.app.post('/api/echo', (req: any, res: any) => {
      res.json({ echo: req.body });
    });

    this.app.get('/error', (req: any, res: any) => {
      throw new Error('Test error for logging');
    });

    // Serve static files from dist/webview if exists
    const webviewPath = path.join(__dirname, 'dist', 'webview');
    if (fs.existsSync(webviewPath)) {
      this.app.use(express.static(webviewPath));
    }
  }

  private setupWebSocket(): void {
    this.wss.on('connection', (ws: any) => {
      this.clients.add(ws);
      this.status.connections = this.clients.size;
      this.broadcastStatus();

      ws.on('close', () => {
        this.clients.delete(ws);
        this.status.connections = this.clients.size;
        this.broadcastStatus();
      });

      ws.on('error', (err: any) => {
        this.addLog('error', `WebSocket error: ${err.message}`, 'ws');
      });

      ws.send(JSON.stringify({ type: 'status', data: this.getStatus() }));
    });
  }

  private getStatus(): ServerStatus {
    return {
      ...this.status,
      uptime: this.startTime ? Date.now() - this.startTime.getTime() : undefined,
      startTime: this.startTime?.toISOString()
    };
  }

  private startServer(scriptPath?: string): { success: boolean; message: string; pid?: number } {
    if (this.status.running) {
      return { success: false, message: 'El servidor ya está corriendo' };
    }

    const targetScript = scriptPath || path.join(__dirname, 'demo-app.js');
    
    if (!fs.existsSync(targetScript)) {
      return { success: false, message: `Script no encontrado: ${targetScript}` };
    }

    try {
      this.childProcess = spawn('node', [targetScript], {
        env: { ...process.env, PORT: (this.port + 1).toString() },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      this.childProcess.stdout?.on('data', (data: Buffer) => {
        this.addLog('info', data.toString().trim(), 'demo-app');
      });

      this.childProcess.stderr?.on('data', (data: Buffer) => {
        this.addLog('error', data.toString().trim(), 'demo-app');
      });

      this.childProcess.on('close', (code: number) => {
        this.addLog('warn', `Demo app terminó con código ${code}`, 'manager');
        this.status.running = false;
        this.status.pid = undefined;
        this.startTime = null;
        this.broadcastStatus();
      });

      this.childProcess.on('error', (err: any) => {
        this.addLog('error', `Error spawn: ${err.message}`, 'manager');
        this.status.errors.push(err.message);
        if (this.status.errors.length > 50) this.status.errors.shift();
        this.broadcastStatus();
      });

      this.status.running = true;
      this.status.pid = this.childProcess.pid;
      this.startTime = new Date();
      this.addLog('info', `Demo app iniciado en puerto ${this.port + 1} (PID: ${this.childProcess.pid})`, 'manager');
      this.broadcastStatus();

      return { success: true, message: 'Demo app iniciado', pid: this.childProcess.pid };
    } catch (err: any) {
      return { success: false, message: err.message };
    }
  }

  private stopServer(): { success: boolean; message: string } {
    if (!this.status.running || !this.childProcess) {
      return { success: false, message: 'El servidor no está corriendo' };
    }

    try {
      this.childProcess.kill('SIGTERM');
      this.childProcess = null;
      this.status.running = false;
      this.status.pid = undefined;
      this.startTime = null;
      this.addLog('info', 'Demo app detenido', 'manager');
      this.broadcastStatus();
      return { success: true, message: 'Demo app detenido' };
    } catch (err: any) {
      return { success: false, message: err.message };
    }
  }

  private changePort(newPort: number): { success: boolean; message: string } {
    if (this.status.running) {
      return { success: false, message: 'Detén el servidor antes de cambiar el puerto' };
    }
    this.port = newPort;
    this.status.port = newPort;
    this.addLog('info', `Puerto cambiado a ${newPort}`, 'manager');
    this.broadcastStatus();
    return { success: true, message: `Puerto cambiado a ${newPort}` };
  }

  private addLog(level: LogEntry['level'], message: string, source?: string): void {
    const entry: LogEntry = {
      timestamp: new Date(),
      level,
      message,
      source
    };

    this.logBuffer.push(entry);
    if (this.logBuffer.length > this.maxLogEntries) {
      this.logBuffer.shift();
    }

    this.status.logs = this.logBuffer.slice(-100);

    if (level === 'error') {
      this.status.errors.push(message);
      if (this.status.errors.length > 50) this.status.errors.shift();
    }

    this.broadcast({ type: 'logs', data: [entry] });
  }

  private broadcast(message: any): void {
    const data = JSON.stringify(message);
    this.clients.forEach(client => {
      if (client.readyState === 1) { // WebSocket.OPEN
        client.send(data);
      }
    });
  }

  private broadcastStatus(): void {
    this.broadcast({ type: 'status', data: this.getStatus() });
  }

  public listen(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer.listen(this.port, () => {
        this.addLog('info', `Dashboard escuchando en http://localhost:${this.port}`, 'manager');
        resolve();
      });
    });
  }
}

// Demo app that gets spawned
function createDemoApp(): express.Application {
  const app = express();
  app.use(express.json());

  let requestCount = 0;

  app.get('/', (req: any, res: any) => {
    requestCount++;
    console.log(`[${new Date().toISOString()}] Request #${requestCount} to /`);
    res.json({ 
      message: 'Demo App Running', 
      timestamp: new Date().toISOString(),
      requests: requestCount 
    });
  });

  app.get('/api/data', (req: any, res: any) => {
    console.log(`[${new Date().toISOString()}] Request to /api/data`);
    res.json({ data: [1, 2, 3, 4, 5], timestamp: new Date().toISOString() });
  });

  app.post('/api/submit', (req: any, res: any) => {
    console.log(`[${new Date().toISOString()}] POST /api/submit:`, req.body);
    res.json({ received: req.body, timestamp: new Date().toISOString() });
  });

  app.get('/error', (req: any, res: any) => {
    console.error(`[${new Date().toISOString()}] ERROR: Test error triggered`);
    throw new Error('Test error for logging');
  });

  return app;
}

// Main
async function main(): Promise<void> {
  const port = parseInt(process.env.PORT || '3000', 10);
  const manager = new DemoServerManager(port);
  
  await manager.listen();
  
  console.log(`\n╔══════════════════════════════════════════╗`);
  console.log(`║  VSCode Server UI - Demo Manager        ║`);
  console.log(`╠══════════════════════════════════════════╣`);
  console.log(`║  Dashboard: http://localhost:${port}       ║`);
  console.log(`║  API Status: http://localhost:${port}/api/status  ║`);
  console.log(`║  Health:     http://localhost:${port}/health     ║`);
  console.log(`╚══════════════════════════════════════════╝\n`);
}

main().catch(console.error);