# VSCode Server UI

![Icon](assets/icon.png)

Interfaz gráfica para controlar un servidor Node.js desde Visual Studio Code. Incluye dashboard con estado en tiempo real, logs, errores, conexiones, y botones para iniciar/detener/reiniciar el servidor y cambiar el puerto.

## Características

- **Dashboard visual** en panel lateral (WebView) con métricas en tiempo real
- **Estado del servidor**: running/stopped, PID, uptime, puerto
- **Logs en vivo** con filtrado por nivel (info, warn, error, debug)
- **Panel de errores** separado para acceso rápido
- **Conexiones WebSocket** activas
- **Controles**: Iniciar, Detener, Reiniciar, Cambiar puerto, Limpiar logs
- **Polling configurable** (por defecto 2s) vía REST API
- **Auto-inicio opcional** al activar la extensión
- **Atajos de teclado**: `Ctrl+Alt+S` (start), `Ctrl+Alt+X` (stop), `Ctrl+Alt+R` (restart)

## Instalación

### Desde el archivo .vsix

```bash
code --install-extension releases/vscode-server-ui-0.1.0.vsix
```

### Desde el código

```bash
cd vscode-server-ui
npm install
npm run compile
```

## Uso

1. Abre la vista "Server UI" en la barra de actividad (icono de servidor)
2. Configura la ruta al script del servidor en settings (`serverUI.serverPath`)
3. Pulsa "Iniciar" o usa `Ctrl+Alt+S`
4. El dashboard mostrará estado, logs, errores y conexiones en tiempo real

### Configuración

| Setting | Default | Descripción |
|---------|---------|-------------|
| `serverUI.serverPath` | `${workspaceFolder}/server.js` | Ruta al script Node.js a gestionar |
| `serverUI.port` | `3000` | Puerto del dashboard/API |
| `serverUI.pollInterval` | `2000` | Intervalo de polling en ms |
| `serverUI.autoStart` | `false` | Iniciar automáticamente al activar |

## Arquitectura

```
┌─────────────────┐     HTTP REST + Polling      ┌──────────────────┐
│  VS Code Ext    │ ◄──────────────────────────► │  Dashboard Server │
│  (WebView UI)   │                               │  (Express + WS)  │
└─────────────────┘                               └────────┬─────────┘
                                                           │ spawn
                                                           ▼
                                                  ┌──────────────────┐
                                                  │  Demo App        │
                                                  │  (tu servidor)   │
                                                  └──────────────────┘
```

### Componentes

- **Extension (`src/extension.ts`)**: Comando, WebView, polling, comunicación
- **Dashboard Server (`src/server/server.ts`)**: Express + WebSocket, API REST, gestor de procesos
- **WebView (`src/webview/dashboard.ts`)**: UI reactiva vanilla TS, tabs, métricas, logs
- **Demo App (`demo-app.js`)**: Servidor de ejemplo que genera logs variados

## API Endpoints

### Autenticación (opcional)
Si configuras una API key, envíala en el header `x-api-key`.

### Rate Limiting
Por defecto: 100 requests cada 15 minutos. Configurable via `ApiOptions`.

### Endpoints de Sistema

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/health` | Health check con uptime y memoria |
| GET | `/api` | Documentación completa de la API |
| GET | `/api/status` | Estado completo del servidor |
| GET | `/api/logs` | Logs (query: `limit`, `level`) |
| GET | `/api/errors` | Lista de errores |
| GET | `/api/connections` | Conexiones activas |
| GET | `/api/process` | Info del proceso (PID, uptime, memoria, CPU) |
| GET | `/api/metrics` | Métricas agregadas |
| POST | `/api/start` | Iniciar servidor (`{scriptPath}`) |
| POST | `/api/stop` | Detener servidor |
| POST | `/api/restart` | Reiniciar servidor (`{scriptPath}`) |
| POST | `/api/port` | Cambiar puerto (`{port}`) |
| POST | `/api/logs/clear` | Limpiar logs |
| POST | `/api/errors/clear` | Limpiar errores |
| POST | `/api/execute` | Ejecutar comando (`{command, args}`) |

### CRUD Users (SQLite)

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/users` | Listar usuarios (`?limit=&offset=`) |
| GET | `/api/users/:id` | Obtener usuario por ID |
| POST | `/api/users` | Crear usuario (`{name, email, role}`) |
| PUT | `/api/users/:id` | Actualizar usuario (`{name?, email?, role?}`) |
| DELETE | `/api/users/:id` | Eliminar usuario |

### CRUD Items (SQLite)

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/items` | Listar items (`?limit=&offset=&inStock=`) |
| GET | `/api/items/:id` | Obtener item por ID |
| POST | `/api/items` | Crear item (`{title, description?, price?, in_stock?}`) |
| PUT | `/api/items/:id` | Actualizar item (`{title?, description?, price?, in_stock?}`) |
| DELETE | `/api/items/:id` | Eliminar item |

### Base de Datos

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/db/stats` | Estadísticas de la base de datos |
| GET | `/api/db/logs` | Logs de API desde SQLite (`?limit=`) |

### WebSocket
- **URL**: `ws://localhost:3000`
- **Mensajes**: `status`, `logs`, `error`, `connection`, `portChanged`

### Ejemplos de uso

```bash
# Obtener estado
curl http://localhost:3000/api/status

# Obtener logs filtrados
curl "http://localhost:3000/api/logs?limit=50&level=error"

# Iniciar servidor
curl -X POST http://localhost:3000/api/start \
  -H "Content-Type: application/json" \
  -d '{"scriptPath": "/path/to/server.js"}'

# CRUD Users - Listar
curl http://localhost:3000/api/users

# CRUD Users - Crear
curl -X POST http://localhost:3000/api/users \
  -H "Content-Type: application/json" \
  -d '{"name": "John Doe", "email": "john@example.com", "role": "user"}'

# CRUD Users - Actualizar
curl -X PUT http://localhost:3000/api/users/1 \
  -H "Content-Type: application/json" \
  -d '{"name": "John Updated"}'

# CRUD Users - Eliminar
curl -X DELETE http://localhost:3000/api/users/1

# CRUD Items - Listar con filtro
curl "http://localhost:3000/api/items?inStock=true"

# Estadísticas de BD
curl http://localhost:3000/api/db/stats

# Con API key
curl http://localhost:3000/api/status \
  -H "x-api-key: tu-api-key"
```

## Desarrollo

```bash
# Compilar TypeScript
npm run compile

# Watch mode
npm run watch

# Lint
npm run lint

# Empaquetar .vsix
npm run package

# Ejecutar servidor demo standalone
npm run server

# Convertir icono SVG a PNG
node convert-icon.js
```

## Estructura

```
vscode-server-ui/
├── src/
│   ├── extension.ts          # Entry point extensión
│   ├── server/
│   │   └── server.ts         # Dashboard server (Express + WS)
│   └── webview/
│       ├── dashboard.ts      # WebView logic
│       └── dashboard.css     # Estilos
├── server.js                 # Demo manager (JS compilado)
├── demo-app.js               # App demo a gestionar
├── dist/                     # Compilado (gitignored)
├── assets/
│   ├── icon.svg              # Icono fuente (SVG)
│   ├── icon.png              # Icono para marketplace
│   └── activity-icon.svg     # Icono barra actividad
├── releases/                 # Archivos .vsix compilados
├── package.json
├── tsconfig.json
└── .vscodeignore
```

## Publicar

```bash
npm run compile
vsce package
# Sube el .vsix al marketplace
```

## Licencia

MIT

## Créditos

**Autor**: Martin Alejandro Oviedo  
**Organización**: NuToys Audio  
**Repositorio**: [github.com/nutoysaudio-code/vscode-server-ui](https://github.com/nutoysaudio-code/vscode-server-ui)

### Tecnologías utilizadas

- [Visual Studio Code Extension API](https://code.visualstudio.com/api)
- [Express.js](https://expressjs.com/) - Framework web para el dashboard
- [WebSocket (ws)](https://ws.readthedocs.io/) - Comunicación en tiempo real
- [TypeScript](https://www.typescriptlang.org/) - Lenguaje principal
- [Node.js](https://nodejs.org/) - Runtime

### Agradecimientos

- Gracias a la comunidad de VS Code por las APIs y herramientas
- Expresiones de gratitud a todos los contribuidores del proyecto

---

Desarrollado con ❤️ para la comunidad de desarrollo web