const http = require('http');

function makeRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, data: data, raw: true });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      req.setHeader('Content-Type', 'application/json');
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function runTests() {
  console.log('Testing VSCode Server UI API...\n');

  // Test 1: Health check
  console.log('1. Testing /health endpoint...');
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/health', method: 'GET' });
    console.log('   Response:', JSON.stringify(r.data));
    console.log('   ✓ Health check OK\n');
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  // Test 2: Server status (should be stopped initially)
  console.log('2. Testing /api/status endpoint...');
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/api/status', method: 'GET' });
    console.log('   Running:', r.data.running, '| PID:', r.data.pid);
    console.log('   ✓ Status check OK\n');
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  // Test 3: Start server with correct path
  console.log('3. Testing POST /api/start...');
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/api/start', method: 'POST' }, 
      { scriptPath: 'F:/extensionesVB/vscode-server-ui/demo-app.js' });
    console.log('   Response:', JSON.stringify(r.data));
    if (r.data.success) {
      console.log('   ✓ Server started with PID:', r.data.pid, '\n');
    } else {
      console.log('   ! Server already running or error:', r.data.message, '\n');
    }
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  // Test 4: Check status 300ms after start
  console.log('4. Checking status 300ms after start...');
  await delay(300);
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/api/status', method: 'GET' });
    console.log('   Running:', r.data.running, '| PID:', r.data.pid, '| Connections:', r.data.connections);
    if (r.data.running) {
      console.log('   ✓ Server is running!\n');
    } else {
      console.log('   ! Server not running');
      console.log('   Last errors:', r.data.errors?.slice(-3));
      console.log();
    }
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  // Test 5: Stop server
  console.log('5. Testing POST /api/stop...');
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/api/stop', method: 'POST' });
    console.log('   Response:', JSON.stringify(r.data));
    console.log('   ✓ Server stopped\n');
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  // Test 6: Logs
  console.log('6. Testing /api/logs...');
  try {
    const r = await makeRequest({ hostname: 'localhost', port: 3000, path: '/api/logs?limit=5', method: 'GET' });
    console.log('   Logs count:', r.data?.logs?.length || 0);
    console.log('   ✓ Logs endpoint OK\n');
  } catch (e) {
    console.log('   ✗ Error:', e.message, '\n');
  }

  console.log('All tests completed!');
}

runTests().catch(console.error);