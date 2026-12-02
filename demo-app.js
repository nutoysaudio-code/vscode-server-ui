// Demo App - Simple Express server that can be started/stopped by the extension
// This runs on a different port than the dashboard (dashboard port + 1)

const express = require('express');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(express.json());

let requestCount = 0;
let errorCount = 0;

app.get('/', (req, res) => {
  requestCount++;
  console.log(`[${new Date().toISOString()}] INFO: GET / - Request #${requestCount}`);
  res.json({ 
    message: 'Demo App Running', 
    timestamp: new Date().toISOString(),
    requests: requestCount,
    port: PORT
  });
});

app.get('/api/users', (req, res) => {
  console.log(`[${new Date().toISOString()}] INFO: GET /api/users`);
  res.json([
    { id: 1, name: 'Alice', role: 'admin' },
    { id: 2, name: 'Bob', role: 'user' },
    { id: 3, name: 'Charlie', role: 'user' }
  ]);
});

app.get('/api/stats', (req, res) => {
  console.log(`[${new Date().toISOString()}] INFO: GET /api/stats`);
  res.json({
    requests: requestCount,
    errors: errorCount,
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    timestamp: new Date().toISOString()
  });
});

app.post('/api/echo', (req, res) => {
  console.log(`[${new Date().toISOString()}] INFO: POST /api/echo`, req.body);
  res.json({ echo: req.body, timestamp: new Date().toISOString() });
});

app.get('/api/slow', async (req, res) => {
  console.log(`[${new Date().toISOString()}] INFO: GET /api/slow - Simulating delay`);
  await new Promise(r => setTimeout(r, 2000));
  res.json({ message: 'Slow response after 2s', timestamp: new Date().toISOString() });
});

app.get('/error', (req, res) => {
  errorCount++;
  console.error(`[${new Date().toISOString()}] ERROR: Test error triggered (count: ${errorCount})`);
  throw new Error('Test error for logging demonstration');
});

app.get('/warn', (req, res) => {
  console.warn(`[${new Date().toISOString()}] WARN: This is a warning message`);
  res.json({ warning: 'This is a test warning', timestamp: new Date().toISOString() });
});

// Simulate random logs
setInterval(() => {
  const levels = ['info', 'warn', 'debug'];
  const level = levels[Math.floor(Math.random() * levels.length)];
  const messages = [
    'Background task completed',
    'Cache refreshed',
    'Database connection pool checked',
    'Metrics collected',
    'Health check passed'
  ];
  const msg = messages[Math.floor(Math.random() * messages.length)];
  console.log(`[${new Date().toISOString()}] ${level.toUpperCase()}: ${msg}`);
}, 10000);

app.listen(PORT, () => {
  console.log(`[${new Date().toISOString()}] INFO: Demo app listening on port ${PORT}`);
  console.log(`[${new Date().toISOString()}] INFO: PID: ${process.pid}`);
});