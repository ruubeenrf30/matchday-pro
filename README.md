# MatchDay Pro

Aplicación web local para organizar ligas, eliminatorias, torneos americanos y partidos de Fútbol 7 y pádel. Incluye balanceo de equipos, resultados y actas, clasificación, perfiles con estadísticas, tarjetas compartibles y copias de seguridad JSON.

## Requisitos

- Node.js 20 LTS o posterior
- npm 10 o posterior

`better-sqlite3` usa SQLite local: no se necesita configurar una base de datos ni servicios externos.

## Instalación y arranque

Desde la raíz del repositorio:

```bash
npm install
npm run seed       # opcional: carga 16 jugadores y la liga de ejemplo
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:3001/api
- SQLite: `server/data/matchday.db`

La API crea el esquema al arrancar. La base persiste entre reinicios y no se versiona en Git. `npm run seed` reemplaza los datos locales por los datos de demostración.

## PWA y modo Offline-First

En producción, `npm run build -w client` genera el manifiesto y el service worker. Sirve `client/dist` desde HTTPS (localhost también se considera seguro) para poder instalar la app desde el navegador. La PWA precarga los recursos estáticos y mantiene en IndexedDB los datos de la aplicación: jugadores, competiciones, equipos, partidos, actas, estadísticas, historial ELO y una cola de sincronización.

El cliente intenta inicializar IndexedDB con una copia del servidor; si no está disponible, crea datos de demostración locales. Desde ese momento, las operaciones de gestión y los algoritmos funcionan en el dispositivo sin requerir el backend. Los cambios se guardan primero localmente. La interfaz indica si está en modo local, tiene cambios pendientes o está sincronizada; usa **Sincronizar con servidor** cuando quieras publicar los cambios. Las diferencias entre el dispositivo y el servidor se muestran para elegir qué versión conservar. La sincronización compara una revisión del servidor antes de reemplazar la copia completa, evitando sobrescribir cambios remotos concurrentes.

Los datos locales persisten en el navegador y no se comparten automáticamente entre dispositivos; exporta una copia JSON para trasladarlos o respaldarlos. La comprobación de conexión se realiza contra `GET /api/health`.

Por defecto, el cliente usa `/api` y el proxy local lo dirige a `http://localhost:3001`. Para apuntar a otra API, crea `client/.env` a partir de `client/.env.example` y configura, por ejemplo, `VITE_API_URL=https://matchday.example.com/api`; reinicia Vite después de cambiarlo. Las tarjetas ofrecen compartir PNG mediante Web Share en navegadores compatibles y, si no, descargar o copiar la imagen.

## Comandos

```bash
npm run dev        # cliente Vite y API Express
npm run build      # compilación TypeScript del servidor y build del cliente
npm test           # Vitest: pruebas unitarias, SQLite e integración HTTP
npm run test:watch # Vitest en modo watch
npm run seed       # reinicializa datos de demostración
npm start          # arranca la API compilada
```

## Arquitectura

```text
client/                 React + TypeScript + Vite + Tailwind
  src/App.tsx            Vistas, flujos y componentes de la interfaz
  src/localDb.ts         IndexedDB con Dexie, bootstrap y estado de sincronización
  src/localApi.ts        API local, operaciones Offline-First y reconciliación
  src/localDomain.ts     Calendarios, americano, clasificación, perfil y ELO
  src/teamBalancer.ts    Balanceo de plantilla por ELO y posiciones
  src/teamBalancer.test.ts
server/
  src/index.ts           API REST Express, validación Zod y export/import
  src/db.ts              Esquema SQLite y conexión persistente
  src/domain.ts          Calendarios, americano, clasificación y ELO
  src/seed.ts            Datos ficticios de demostración
  tests/                 Pruebas unitarias e integración con Vitest
```

El cliente envía `/api` a Express mediante el proxy de Vite durante desarrollo. Los datos se guardan en SQLite con claves foráneas habilitadas. El endpoint de acta escribe marcador, estadísticas, historial y cambios de ELO en una transacción; los resultados finalizados no se pueden aplicar dos veces.

## Uso

- **Competiciones:** crea una liga, eliminatoria o americano. Las ligas generan un calendario round-robin y clasificación; los resultados de eliminatoria avanzan al ganador.
- **Team Balancer:** convoca jugadores, selecciona el número de equipos y genera grupos equilibrados. Se puede ajustar la asignación manualmente antes de confirmar.
- **Partidos:** registra marcador, detalles de pádel, MVP y estadísticas. Los encuentros finalizados permiten descargar una Match Card o copiarla como imagen cuando el navegador lo soporta.
- **Jugadores:** abre un perfil para consultar ELO, victorias, racha, mejor socio, bestia negra y evolución disponible.
- **Copia de seguridad:** descarga un JSON completo. Para restaurar, selecciona un archivo MatchDay Pro v1 de hasta 50 MB, revisa el resumen de tablas y escribe `RESTAURAR`. La API valida el esquema y las relaciones antes de hacer el reemplazo transaccional; un archivo inválido no deja la base parcialmente modificada.

La API de salud se puede comprobar en `GET /api/health`. Para pruebas, el proyecto usa una base SQLite en memoria y no modifica `server/data/matchday.db`.
