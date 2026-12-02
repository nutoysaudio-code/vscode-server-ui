import sqlite3 from 'sqlite3';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs';

export interface User {
  id?: number;
  name: string;
  email: string;
  role: string;
  created_at?: string;
  updated_at?: string;
}

export interface Item {
  id?: number;
  title: string;
  description: string;
  price: number;
  in_stock: boolean;
  created_at?: string;
  updated_at?: string;
}

export class DatabaseManager {
  private db: sqlite3.Database;
  private dbPath: string;
  private run: (sql: string, ...params: any[]) => Promise<sqlite3.RunResult>;
  private get: (sql: string, ...params: any[]) => Promise<any>;
  private all: (sql: string, ...params: any[]) => Promise<any[]>;

  constructor(dbPath?: string) {
    this.dbPath = dbPath || path.join(process.cwd(), 'data', 'server-ui.db');
    
    // Create data directory if it doesn't exist
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new sqlite3.Database(this.dbPath);
    this.db.configure('busyTimeout', 5000);
    
    // Promisify the database methods
    this.run = promisify(this.db.run.bind(this.db));
    this.get = promisify(this.db.get.bind(this.db));
    this.all = promisify(this.db.all.bind(this.db));
    
    this.initialize();
  }

  private async initialize(): Promise<void> {
    // Create users table
    await this.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        role TEXT DEFAULT 'user',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create items table
    await this.run(`
      CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT,
        price REAL DEFAULT 0,
        in_stock BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create logs table for API usage tracking
    await this.run(`
      CREATE TABLE IF NOT EXISTS api_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        status_code INTEGER,
        duration_ms INTEGER,
        ip TEXT,
        user_agent TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Insert sample data if tables are empty
    const userCount = await this.get('SELECT COUNT(*) as count FROM users');
    if (userCount.count === 0) {
      await this.run('INSERT INTO users (name, email, role) VALUES (?, ?, ?)', 'Admin', 'admin@example.com', 'admin');
      await this.run('INSERT INTO users (name, email, role) VALUES (?, ?, ?)', 'User', 'user@example.com', 'user');
    }

    const itemCount = await this.get('SELECT COUNT(*) as count FROM items');
    if (itemCount.count === 0) {
      await this.run('INSERT INTO items (title, description, price, in_stock) VALUES (?, ?, ?, ?)', 'Laptop', 'Gaming laptop', 999.99, 1);
      await this.run('INSERT INTO items (title, description, price, in_stock) VALUES (?, ?, ?, ?)', 'Mouse', 'Wireless mouse', 29.99, 1);
    }
  }

  // Users CRUD
  async getUsers(limit?: number, offset?: number): Promise<User[]> {
    let query = 'SELECT * FROM users ORDER BY id';
    const params: any[] = [];
    
    if (limit) {
      query += ' LIMIT ?';
      params.push(limit);
    }
    
    if (offset) {
      query += ' OFFSET ?';
      params.push(offset);
    }

    return await this.all(query, ...params) as User[];
  }

  async getUserById(id: number): Promise<User | undefined> {
    return await this.get('SELECT * FROM users WHERE id = ?', id) as User | undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    return await this.get('SELECT * FROM users WHERE email = ?', email) as User | undefined;
  }

  async createUser(user: Omit<User, 'id' | 'created_at' | 'updated_at'>): Promise<User> {
    const result = await this.run(
      'INSERT INTO users (name, email, role) VALUES (?, ?, ?)',
      user.name, user.email, user.role
    );
    
    const created = await this.getUserById(result.lastID!);
    if (!created) {
      throw new Error('Failed to create user');
    }
    return created;
  }

  async updateUser(id: number, user: Partial<Omit<User, 'id' | 'created_at' | 'updated_at'>>): Promise<User | undefined> {
    const existing = await this.getUserById(id);
    if (!existing) return undefined;

    const updated = {
      name: user.name || existing.name,
      email: user.email || existing.email,
      role: user.role || existing.role
    };

    await this.run(
      'UPDATE users SET name = ?, email = ?, role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      updated.name, updated.email, updated.role, id
    );

    return await this.getUserById(id);
  }

  async deleteUser(id: number): Promise<boolean> {
    const result = await this.run('DELETE FROM users WHERE id = ?', id);
    return result.changes > 0;
  }

  // Items CRUD
  async getItems(limit?: number, offset?: number, inStock?: boolean): Promise<Item[]> {
    let query = 'SELECT * FROM items';
    const params: any[] = [];
    
    if (inStock !== undefined) {
      query += ' WHERE in_stock = ?';
      params.push(inStock ? 1 : 0);
    }
    
    query += ' ORDER BY id';
    
    if (limit) {
      query += ' LIMIT ?';
      params.push(limit);
    }
    
    if (offset) {
      query += ' OFFSET ?';
      params.push(offset);
    }

    return await this.all(query, ...params) as Item[];
  }

  async getItemById(id: number): Promise<Item | undefined> {
    return await this.get('SELECT * FROM items WHERE id = ?', id) as Item | undefined;
  }

  async createItem(item: Omit<Item, 'id' | 'created_at' | 'updated_at'>): Promise<Item> {
    const result = await this.run(
      'INSERT INTO items (title, description, price, in_stock) VALUES (?, ?, ?, ?)',
      item.title, item.description, item.price, item.in_stock ? 1 : 0
    );
    
    const created = await this.getItemById(result.lastID!);
    if (!created) {
      throw new Error('Failed to create item');
    }
    return created;
  }

  async updateItem(id: number, item: Partial<Omit<Item, 'id' | 'created_at' | 'updated_at'>>): Promise<Item | undefined> {
    const existing = await this.getItemById(id);
    if (!existing) return undefined;

    const updated = {
      title: item.title || existing.title,
      description: item.description || existing.description,
      price: item.price !== undefined ? item.price : existing.price,
      in_stock: item.in_stock !== undefined ? (item.in_stock ? 1 : 0) : (existing.in_stock ? 1 : 0)
    };

    await this.run(
      'UPDATE items SET title = ?, description = ?, price = ?, in_stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      updated.title, updated.description, updated.price, updated.in_stock, id
    );

    return await this.getItemById(id);
  }

  async deleteItem(id: number): Promise<boolean> {
    const result = await this.run('DELETE FROM items WHERE id = ?', id);
    return result.changes > 0;
  }

  // API Logs
  async logApiCall(method: string, path: string, statusCode: number, durationMs: number, ip?: string, userAgent?: string): Promise<void> {
    await this.run(
      'INSERT INTO api_logs (method, path, status_code, duration_ms, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
      method, path, statusCode, durationMs, ip, userAgent
    );
  }

  async getApiLogs(limit?: number): Promise<any[]> {
    let query = 'SELECT * FROM api_logs ORDER BY id DESC';
    const params: any[] = [];
    
    if (limit) {
      query += ' LIMIT ?';
      params.push(limit);
    }

    return await this.all(query, ...params);
  }

  // Statistics
  async getStats(): Promise<any> {
    const userCount = await this.get('SELECT COUNT(*) as count FROM users');
    const itemCount = await this.get('SELECT COUNT(*) as count FROM items');
    const logCount = await this.get('SELECT COUNT(*) as count FROM api_logs');
    
    return {
      users: userCount.count,
      items: itemCount.count,
      apiCalls: logCount.count,
      databaseSize: fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0
    };
  }

  close(): void {
    this.db.close();
  }
}