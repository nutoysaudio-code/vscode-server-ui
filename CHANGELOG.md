# Changelog

All notable changes to this project will be documented in this format.

## [0.1.0] - 2026-12-01

### Added
- Initial release
- WebView-based dashboard with real-time metrics
- Server status: running/stopped, PID, uptime, port, connections
- Logs panel with level filtering (info, warn, error, debug)
- Errors panel for quick access to error messages
- Connections panel showing active WebSocket connections
- Control buttons: Start, Stop, Restart, Change Port, Clear Logs
- REST API polling (configurable interval, default 2s)
- Keyboard shortcuts: Ctrl+Alt+S (start), Ctrl+Alt+X (stop), Ctrl+Alt+R (restart)
- Configuration settings: serverPath, port, pollInterval, autoStart
- Activity bar icon and sidebar view
- Demo Express server with simulated logs
- TypeScript source with strict mode

### Technical
- Express + WebSocket dashboard server
- Child process management for spawned servers
- VS Code WebView with CSP-compliant inline scripts
- Vanilla TypeScript dashboard (no framework dependencies)
- Responsive CSS with VS Code theme variables