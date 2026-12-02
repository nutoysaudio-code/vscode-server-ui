// Entry point for the dashboard server
import { ServerManager } from './server';

async function main(): Promise<void> {
  const port = parseInt(process.env.PORT || '3000', 10);
  const manager = new ServerManager(port);
  
  await manager.listen();
  
  console.log(`\n╔══════════════════════════════════════════╗`);
  console.log(`║  VSCode Server UI - Dashboard Server    ║`);
  console.log(`╠══════════════════════════════════════════╣`);
  console.log(`║  Dashboard: http://localhost:${port}       ║`);
  console.log(`║  API Status: http://localhost:${port}/api/status  ║`);
  console.log(`║  Health:     http://localhost:${port}/health     ║`);
  console.log(`╚══════════════════════════════════════════╝\n`);
}

main().catch(console.error);