import express, { Request, Response, NextFunction } from 'express';
import { createServer, Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { DatabaseManager } from './database';

export interface ServerStatus {
  running: boolean;
  pid?: number;
  port: number;
  uptime?: number;
  startTime?: string;  // ISO string for JSON serialization
  connections: number;
  errors: string[];
  logs: LogEntry[];
}

export interface LogEntry {
  timestamp: Date;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  source?: string;
}

interface ClientMessage {
  type: 'status' | 'logs' | 'error' | 'connection' | 'portChanged';
  data: any;
}

interface ApiOptions {
  cors?: boolean;
  rateLimit?: boolean;
  apiKey?: string;
  maxRequests?: number;
  windowMs?: number;
}

export class ServerManager {
  public readonly app: express.Application;
  public readonly httpServer: Server;
  public readonly wss: WebSocketServer;
  public childProcess: ChildProcess | null = null;
  public status: ServerStatus;
  private clients: Set<WebSocket> = new Set();
  private logBuffer: LogEntry[] = [];
  private maxLogEntries = 1000;
  public startTime: Date | null = null;
  private apiOptions: ApiOptions;
  public db: DatabaseManager;

  constructor(private port: number = 3000, options: ApiOptions = {}) {
    this.apiOptions = {
      cors: options.cors ?? true,
      rateLimit: options.rateLimit ?? true,
      apiKey: options.apiKey,
      maxRequests: options.maxRequests ?? 100,
      windowMs: options.windowMs ?? 15 * 60 * 1000 // 15 minutes
    };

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

    // Initialize database
    this.db = new DatabaseManager();

    this.setupMiddleware();
    this.setupRoutes();
    this.setupWebSocket();
  }

  private setupMiddleware(): void {
    // CORS support
    if (this.apiOptions.cors) {
      this.app.use(cors());
    }

    // Rate limiting
    if (this.apiOptions.rateLimit) {
      const limiter = rateLimit({
        windowMs: this.apiOptions.windowMs!,
        max: this.apiOptions.maxRequests!,
        message: { error: 'Demasiadas solicitudes, intenta más tarde' },
        standardHeaders: true,
        legacyHeaders: false,
      });
      this.app.use('/api/', limiter);
    }

    // JSON body parser
    this.app.use(express.json({ limit: '10mb' }));

    // API key authentication (optional)
    if (this.apiOptions.apiKey) {
      this.app.use('/api/', (req: Request, res: Response, next: NextFunction) => {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey || apiKey !== this.apiOptions.apiKey) {
          return res.status(401).json({ error: 'API key inválida o faltante' });
        }
        next();
      });
    }

    // Request logging
    this.app.use((req: Request, res: Response, next: NextFunction) => {
      const start = Date.now();
      res.on('finish', () => {
        const duration = Date.now() - start;
        this.addLog('info', `${req.method} ${req.path} ${res.statusCode} ${duration}ms`, 'http');
      });
      next();
    });

    // Response formatting middleware
    this.app.use((req: Request, res: Response, next: NextFunction) => {
      const originalJson = res.json.bind(res);
      (res as any).json = (body: any) => {
        // Add API metadata to responses
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          body._meta = {
            timestamp: new Date().toISOString(),
            api: 'vscode-server-ui',
            version: '1.0.0'
          };
        }
        return originalJson(body);
      };
      next();
    });
  }

  private setupRoutes(): void {
    // Health check
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({ 
        status: 'ok', 
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage()
      });
    });

    // API documentation
    this.app.get('/api', (req: Request, res: Response) => {
      res.json({
        name: 'VSCode Server UI API',
        version: '1.1.0',
        description: 'API REST para gestionar servidores Node.js con soporte SQLite CRUD',
        authentication: this.apiOptions.apiKey ? 'x-api-key header' : 'none',
        rateLimit: this.apiOptions.rateLimit ? `${this.apiOptions.maxRequests} requests/${this.apiOptions.windowMs}ms` : 'disabled',
        endpoints: {
          health: 'GET /health',
          status: 'GET /api/status',
          logs: 'GET /api/logs?limit=<n>&level=<info|warn|error|debug>',
          errors: 'GET /api/errors',
          connections: 'GET /api/connections',
          process: 'GET /api/process',
          metrics: 'GET /api/metrics',
          start: 'POST /api/start {scriptPath}',
          stop: 'POST /api/stop',
          restart: 'POST /api/restart {scriptPath}',
          port: 'POST /api/port {port}',
          clearLogs: 'POST /api/logs/clear',
          clearErrors: 'POST /api/errors/clear',
          execute: 'POST /api/execute {command, args}',
          users: {
            list: 'GET /api/users?limit=<n>&offset=<n>',
            get: 'GET /api/users/:id',
            create: 'POST /api/users {name, email, role}',
            update: 'PUT /api/users/:id {name?, email?, role?}',
            delete: 'DELETE /api/users/:id'
          },
          items: {
            list: 'GET /api/items?limit=<n>&offset=<n>&inStock=<true|false>',
            get: 'GET /api/items/:id',
            create: 'POST /api/items {title, description?, price?, in_stock?}',
            update: 'PUT /api/items/:id {title?, description?, price?, in_stock?}',
            delete: 'DELETE /api/items/:id'
          },
          database: {
            stats: 'GET /api/db/stats',
            logs: 'GET /api/db/logs?limit=<n>'
          }
        },
        websocket: {
          url: `ws://localhost:${this.port}`,
          messages: ['status', 'logs', 'error', 'connection', 'portChanged']
        }
      });
    });

    // Get server status
    this.app.get('/api/status', (req: Request, res: Response) => {
      res.json(this.getStatus());
    });

    // Get logs
    this.app.get('/api/logs', (req: Request, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 100;
      const level = req.query.level as string;
      let logs = this.logBuffer.slice(-limit);
      if (level) {
        logs = logs.filter(l => l.level === level);
      }
      res.json({ logs, total: this.logBuffer.length });
    });

    // Get errors
    this.app.get('/api/errors', (req: Request, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 50;
      const errors = this.status.errors.slice(-limit);
      res.json({ errors, total: this.status.errors.length });
    });

    // Get connections
    this.app.get('/api/connections', (req: Request, res: Response) => {
      res.json({ 
        connections: this.status.connections,
        clients: Array.from(this.clients).map((_, i) => ({ id: i + 1 }))
      });
    });

    // Get process info
    this.app.get('/api/process', (req: Request, res: Response) => {
      if (!this.status.running || !this.childProcess) {
        return res.json({ running: false, pid: null, uptime: null });
      }
      res.json({
        running: true,
        pid: this.childProcess.pid,
        uptime: this.startTime ? Date.now() - this.startTime.getTime() : null,
        startTime: this.startTime?.toISOString(),
        memory: process.memoryUsage(),
        cpu: process.cpuUsage()
      });
    });

    // Get metrics
    this.app.get('/api/metrics', (req: Request, res: Response) => {
      res.json({
        requests: this.logBuffer.length,
        errors: this.status.errors.length,
        connections: this.status.connections,
        uptime: this.startTime ? Date.now() - this.startTime.getTime() : null,
        memory: process.memoryUsage(),
        cpu: process.cpuUsage()
      });
    });

    // Start server
    this.app.post('/api/start', (req: Request, res: Response) => {
      try {
        if (!req.body.scriptPath) {
          return res.status(400).json({ success: false, error: 'scriptPath es requerido' });
        }
        const result = this.startServer(req.body.scriptPath);
        res.json(result);
      } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
      }
    });

    // Stop server
    this.app.post('/api/stop', (req: Request, res: Response) => {
      try {
        const result = this.stopServer();
        res.json(result);
      } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
      }
    });

    // Restart server
    this.app.post('/api/restart', (req: Request, res: Response) => {
      try {
        if (!req.body.scriptPath) {
          return res.status(400).json({ success: false, error: 'scriptPath es requerido' });
        }
        const scriptPath = req.body.scriptPath;
        this.stopServer();
        setTimeout(() => {
          const result = this.startServer(scriptPath);
          res.json(result);
        }, 500);
      } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
      }
    });

    // Change port
    this.app.post('/api/port', (req: Request, res: Response) => {
      const newPort = req.body.port;
      if (!newPort || newPort < 1 || newPort > 65535) {
        return res.status(400).json({ success: false, error: 'Puerto inválido' });
      }
      try {
        const result = this.changePort(newPort);
        res.json(result);
      } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
      }
    });

    // Clear logs
    this.app.post('/api/logs/clear', (req: Request, res: Response) => {
      this.logBuffer = [];
      this.status.logs = [];
      this.broadcast({ type: 'logs', data: [] });
      res.json({ success: true, message: 'Logs limpiados' });
    });

    // Clear errors
    this.app.post('/api/errors/clear', (req: Request, res: Response) => {
      this.status.errors = [];
      this.broadcast({ type: 'status', data: this.getStatus() });
      res.json({ success: true, message: 'Errores limpiados' });
    });

    // Execute command (for advanced users)
    this.app.post('/api/execute', (req: Request, res: Response) => {
      const { command, args } = req.body;
      if (!command) {
        return res.status(400).json({ success: false, error: 'command es requerido' });
      }

      // Only allow safe commands
      const allowedCommands = ['start', 'stop', 'restart', 'status', 'logs', 'errors'];
      if (!allowedCommands.includes(command)) {
        return res.status(400).json({ success: false, error: 'Comando no permitido' });
      }

      try {
        let result: any;
        switch (command) {
          case 'start':
            result = this.startServer(args?.scriptPath);
            break;
          case 'stop':
            result = this.stopServer();
            break;
          case 'restart':
            this.stopServer();
            setTimeout(() => {
              result = this.startServer(args?.scriptPath);
              res.json(result);
            }, 500);
            return;
          case 'status':
            result = this.getStatus();
            break;
          case 'logs':
            result = { logs: this.logBuffer.slice(-100), total: this.logBuffer.length };
            break;
          case 'errors':
            result = { errors: this.status.errors, total: this.status.errors.length };
            break;
          default:
            return res.status(400).json({ success: false, error: 'Comando no reconocido' });
        }
        res.json(result);
      } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
      }
    });

    // ==================== CRUD USERS ====================

    // Get all users
    this.app.get('/api/users', async (req: Request, res: Response) => {
      try {
        const limit = parseInt(req.query.limit as string) || 100;
        const offset = parseInt(req.query.offset as string) || 0;
        const users = await this.db.getUsers(limit, offset);
        res.json({ users, total: users.length });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Get user by ID
    this.app.get('/api/users/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const user = await this.db.getUserById(id);
        if (!user) {
          return res.status(404).json({ error: 'Usuario no encontrado' });
        }
        res.json(user);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Create user
    this.app.post('/api/users', async (req: Request, res: Response) => {
      try {
        const { name, email, role } = req.body;
        if (!name || !email) {
          return res.status(400).json({ error: 'name y email son requeridos' });
        }

        // Check if email already exists
        const existing = await this.db.getUserByEmail(email);
        if (existing) {
          return res.status(409).json({ error: 'Email ya registrado' });
        }

        const user = await this.db.createUser({ name, email, role: role || 'user' });
        res.status(201).json(user);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Update user
    this.app.put('/api/users/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const { name, email, role } = req.body;
        
        const user = await this.db.updateUser(id, { name, email, role });
        if (!user) {
          return res.status(404).json({ error: 'Usuario no encontrado' });
        }
        
        res.json(user);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Delete user
    this.app.delete('/api/users/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const deleted = await this.db.deleteUser(id);
        
        if (!deleted) {
          return res.status(404).json({ error: 'Usuario no encontrado' });
        }
        
        res.json({ success: true, message: 'Usuario eliminado' });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // ==================== CRUD ITEMS ====================

    // Get all items
    this.app.get('/api/items', async (req: Request, res: Response) => {
      try {
        const limit = parseInt(req.query.limit as string) || 100;
        const offset = parseInt(req.query.offset as string) || 0;
        const inStock = req.query.inStock !== undefined ? req.query.inStock === 'true' : undefined;
        const items = await this.db.getItems(limit, offset, inStock);
        res.json({ items, total: items.length });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Get item by ID
    this.app.get('/api/items/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const item = await this.db.getItemById(id);
        if (!item) {
          return res.status(404).json({ error: 'Item no encontrado' });
        }
        res.json(item);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Create item
    this.app.post('/api/items', async (req: Request, res: Response) => {
      try {
        const { title, description, price, in_stock } = req.body;
        if (!title) {
          return res.status(400).json({ error: 'title es requerido' });
        }

        const item = await this.db.createItem({
          title,
          description: description || '',
          price: price || 0,
          in_stock: in_stock !== undefined ? in_stock : true
        });
        
        res.status(201).json(item);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Update item
    this.app.put('/api/items/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const { title, description, price, in_stock } = req.body;
        
        const item = await this.db.updateItem(id, { title, description, price, in_stock });
        if (!item) {
          return res.status(404).json({ error: 'Item no encontrado' });
        }
        
        res.json(item);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Delete item
    this.app.delete('/api/items/:id', async (req: Request, res: Response) => {
      try {
        const id = parseInt(req.params.id);
        const deleted = await this.db.deleteItem(id);
        
        if (!deleted) {
          return res.status(404).json({ error: 'Item no encontrado' });
        }
        
        res.json({ success: true, message: 'Item eliminado' });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // ==================== DATABASE STATS ====================

    // Get database statistics
    this.app.get('/api/db/stats', async (req: Request, res: Response) => {
      try {
        const stats = await this.db.getStats();
        res.json(stats);
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Get API logs from database
    this.app.get('/api/db/logs', async (req: Request, res: Response) => {
      try {
        const limit = parseInt(req.query.limit as string) || 100;
        const logs = await this.db.getApiLogs(limit);
        res.json({ logs, total: logs.length });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

    // Serve static dashboard
    this.app.use(express.static(path.join(__dirname, '../../dist/webview')));

    // 404 handler
    this.app.use((req: Request, res: Response) => {
      res.status(404).json({ 
        error: 'Endpoint no encontrado',
        availableEndpoints: [
          'GET /health',
          'GET /api',
          'GET /api/status',
          'GET /api/logs',
          'GET /api/errors',
          'GET /api/connections',
          'GET /api/process',
          'GET /api/metrics',
          'POST /api/start',
          'POST /api/stop',
          'POST /api/restart',
          'POST /api/port',
          'POST /api/logs/clear',
          'POST /api/errors/clear',
          'POST /api/execute',
          'GET /api/users',
          'GET /api/users/:id',
          'POST /api/users',
          'PUT /api/users/:id',
          'DELETE /api/users/:id',
          'GET /api/items',
          'GET /api/items/:id',
          'POST /api/items',
          'PUT /api/items/:id',
          'DELETE /api/items/:id',
          'GET /api/db/stats',
          'GET /api/db/logs'
        ]
      });
    });

    // Error handler
    this.app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
      this.addLog('error', `API Error: ${err.message}`, 'http');
      res.status(500).json({ 
        error: err.message,
        timestamp: new Date().toISOString()
      });
    });
  }

  private setupWebSocket(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      this.clients.add(ws);
      this.status.connections = this.clients.size;
      this.broadcastStatus();

      ws.on('close', () => {
        this.clients.delete(ws);
        this.status.connections = this.clients.size;
        this.broadcastStatus();
      });

      ws.on('error', (err: Error) => {
        this.addLog('error', `WebSocket error: ${err.message}`, 'ws');
      });

      // Send initial status
      ws.send(JSON.stringify({ type: 'status', data: this.getStatus() }));
    });
  }

  public getStatus(): ServerStatus {
    return {
      ...this.status,
      uptime: this.startTime ? Date.now() - this.startTime.getTime() : undefined,
      startTime: this.startTime?.toISOString()
    };
  }

  public startServer(scriptPath?: string): { success: boolean; message: string; pid?: number } {
    if (this.status.running) {
      return { success: false, message: 'El servidor ya está corriendo' };
    }

    const targetScript = scriptPath || path.join(process.cwd(), 'server.js');
    
    if (!fs.existsSync(targetScript)) {
      return { success: false, message: `Script no encontrado: ${targetScript}` };
    }

    try {
      // Use a different port for the child process to avoid conflicts with dashboard
      const childPort = this.port + 1;
      this.childProcess = spawn('node', [targetScript], {
        env: { ...process.env, PORT: childPort.toString() },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let spawnError: Error | null = null;

      this.childProcess.stdout?.on('data', (data: Buffer) => {
        this.addLog('info', data.toString().trim(), 'server');
      });

      this.childProcess.stderr?.on('data', (data: Buffer) => {
        this.addLog('error', data.toString().trim(), 'server');
      });

      this.childProcess.on('close', (code: number) => {
        this.addLog('warn', `Servidor terminó con código ${code}`, 'manager');
        this.status.running = false;
        this.status.pid = undefined;
        this.startTime = null;
        this.broadcastStatus();
      });

      this.childProcess.on('error', (err: Error) => {
        spawnError = err;
        this.addLog('error', `Error spawn: ${err.message}`, 'manager');
        this.status.errors.push(err.message);
        if (this.status.errors.length > 50) this.status.errors.shift();
        this.status.running = false;
        this.broadcastStatus();
      });

      // Set status immediately but update if there's an error
      this.status.running = true;
      this.status.pid = this.childProcess.pid ?? undefined;
      this.startTime = new Date();
      this.addLog('info', `Servidor iniciado en puerto ${childPort} (PID: ${this.childProcess.pid})`, 'manager');
      this.broadcastStatus();

      // Give the process a moment to start
      setTimeout(() => {
        if (spawnError) {
          return;
        }
        if (this.childProcess && this.childProcess.exitCode === null && this.childProcess.killed === false) {
          // Process is running
        } else {
          // Process exited or errored quickly
          if (this.status.running && !spawnError) {
            this.status.running = false;
            this.broadcastStatus();
          }
        }
      }, 100);

      return { success: true, message: 'Servidor iniciado', pid: this.childProcess.pid };
    } catch (err: any) {
      return { success: false, message: err.message };
    }
  }

  public stopServer(): { success: boolean; message: string } {
    if (!this.status.running || !this.childProcess) {
      return { success: false, message: 'El servidor no está corriendo' };
    }

    try {
      this.childProcess.kill('SIGTERM');
      this.childProcess = null;
      this.status.running = false;
      this.status.pid = undefined;
      this.startTime = null;
      this.addLog('info', 'Servidor detenido', 'manager');
      this.broadcastStatus();
      return { success: true, message: 'Servidor detenido' };
    } catch (err: any) {
      return { success: false, message: err.message };
    }
  }

  public cleanup(): void {
    try {
      this.db.close();
      this.addLog('info', 'Base de datos cerrada', 'manager');
    } catch (err: any) {
      this.addLog('error', `Error cerrando base de datos: ${err.message}`, 'manager');
    }
  }

  public changePort(newPort: number): { success: boolean; message: string } {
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

  private broadcast(message: ClientMessage): void {
    const data = JSON.stringify(message);
    this.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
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

  public getPort(): number {
    return this.port;
  }
}

// Demo server that can be spawned
export function createDemoServer(): express.Application {
  const app = express();
  app.use(express.json());

  let requestCount = 0;

  app.get('/', (req: Request, res: Response) => {
    requestCount++;
    res.json({ 
      message: 'Demo Server Running', 
      timestamp: new Date().toISOString(),
      requests: requestCount 
    });
  });

  app.get('/api/users', (req: Request, res: Response) => {
    res.json([{ id: 1, name: 'User 1' }, { id: 2, name: 'User 2' }]);
  });

  app.post('/api/echo', (req: Request, res: Response) => {
    res.json({ echo: req.body });
  });

  app.get('/error', (req: Request, res: Response) => {
    throw new Error('Test error for logging');
  });

  return app;
}