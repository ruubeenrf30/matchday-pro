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
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:3001/api
- SQLite: `server/data/matchday.db`

La API crea el esquema al arrancar. La base persiste entre reinicios y no se versiona en Git. La aplicación inicia con todas las colecciones vacías; crea jugadores, equipos y competiciones desde la interfaz.

## PWA y modo Offline-First

En producción, `npm run build -w client` genera el manifiesto y el service worker. Sirve `client/dist` desde HTTPS (localhost también se considera seguro) para poder instalar la app desde el navegador. La PWA precarga los recursos estáticos y mantiene en IndexedDB los datos de la aplicación: jugadores, competiciones, equipos, partidos, actas, estadísticas, historial ELO y una cola de sincronización.

El cliente intenta inicializar IndexedDB con una copia del servidor; si no está disponible o está vacía, inicializa colecciones vacías, sin jugadores ni competiciones de muestra. Desde ese momento, las operaciones de gestión y los algoritmos funcionan en el dispositivo sin requerir el backend. Los cambios se guardan primero localmente. La interfaz indica si está en modo local, tiene cambios pendientes o está sincronizada; usa **Sincronizar con servidor** cuando quieras publicar los cambios. Las diferencias entre el dispositivo y el servidor se muestran para elegir qué versión conservar. La sincronización compara una revisión del servidor antes de reemplazar la copia completa, evitando sobrescribir cambios remotos concurrentes.

Los datos locales persisten en el navegador y no se comparten automáticamente entre dispositivos; exporta una copia JSON para trasladarlos o respaldarlos. La cronología y el estado del cronómetro de un partido en directo también se conservan localmente; las acciones de partido se incluyen en la sincronización y en las copias JSON. La comprobación de conexión se realiza contra `GET /api/health`.

Por defecto, el cliente usa `/api` y el proxy local lo dirige a `http://localhost:3001`. Para apuntar a otra API, crea `client/.env` a partir de `client/.env.example` y configura, por ejemplo, `VITE_API_URL=https://matchday.example.com/api`; reinicia Vite después de cambiarlo. Las tarjetas ofrecen compartir PNG mediante Web Share en navegadores compatibles y, si no, descargar o copiar la imagen.

## Comandos

```bash
npm run dev        # cliente Vite y API Express
npm run build      # compilación TypeScript del servidor y build del cliente
npm test           # Vitest: pruebas unitarias, SQLite e integración HTTP
npm run test:watch # Vitest en modo watch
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
  tests/                 Pruebas unitarias e integración con Vitest
```

El cliente envía `/api` a Express mediante el proxy de Vite durante desarrollo. Los datos se guardan en SQLite con claves foráneas habilitadas. El endpoint de acta escribe marcador, estadísticas, historial y cambios de ELO en una transacción; los resultados finalizados no se pueden aplicar dos veces.

## Aplicación nativa para Android e iOS

El frontend usa Capacitor 7 para empaquetarlo como aplicación nativa. Se requiere Node.js 20 o posterior. Los proyectos `client/android` y `client/ios` ya están generados; Android se puede compilar en Windows, macOS o Linux con Android Studio. Para iOS hacen falta macOS, Xcode y CocoaPods.

Antes de sincronizar cambios web con los proyectos nativos:

```bash
npm install
npm run build:mobile
```

`build:mobile` compila `client/dist` y ejecuta `cap sync` para Android e iOS. También están disponibles `npm run cap:sync`, `npm run open:android` y `npm run open:ios`. Para sincronizar manualmente, ejecuta `npx cap sync` desde `client/`. Si vas a conectar un servidor remoto, define `VITE_API_URL` con una URL HTTPS accesible desde el dispositivo antes de compilar; sin esa configuración, la aplicación inicia directamente con IndexedDB y sus datos locales.

### Android y Google Play

1. Ejecuta `npm run build:mobile` y luego `npm run open:android` (o abre `client/android` en Android Studio).
2. Prueba la variante **debug** en un emulador o dispositivo. Para publicar, revisa `applicationId` (`com.matchdaypro.app`), `versionCode`, `versionName`, el nombre e icono de la aplicación y la política de privacidad.
3. En Android Studio selecciona **Build > Generate Signed Bundle / APK > Android App Bundle**. Crea o selecciona un keystore de release, guarda sus contraseñas de forma segura fuera del repositorio y completa la firma.
4. Genera el `.aab` firmado y súbelo a una pista de pruebas en Google Play Console. Completa la ficha, clasificación de contenido, declaraciones de datos y pruebas requeridas antes de promoverlo a producción.

Los archivos compartidos se escriben en la caché temporal privada y se entregan mediante la hoja nativa de Android; no se solicitan permisos generales de almacenamiento. No publiques una clave de firma ni sus contraseñas en Git.

### iOS y App Store

1. En un Mac con Xcode y CocoaPods instalados, ejecuta `npm run build:mobile` y `npm run open:ios`.
2. En Xcode selecciona el target **App**, configura el **Team** de Apple Developer y confirma el Bundle Identifier `com.matchdaypro.app`, los números de versión/build, los iconos y los destinos de firma.
3. Prueba en simulador y dispositivo. Selecciona un destino genérico iOS y usa **Product > Archive**.
4. En **Organizer**, valida el archivo y selecciona **Distribute App > App Store Connect** para cargarlo. Termina la ficha, privacidad, capturas y revisión desde App Store Connect.

La exportación JSON y las Match Cards usan `@capacitor/filesystem` para crear archivos temporales y `@capacitor/share` para abrir la hoja nativa. En navegador/PWA siguen usando descarga, portapapeles y Web Share API cuando están disponibles.

## Uso

- **Competiciones:** crea una liga, eliminatoria o americano. Las ligas generan un calendario round-robin y clasificación; los resultados de eliminatoria avanzan al ganador.
- **Armar Partido:** guarda la convocatoria confirmada de hoy por deporte en IndexedDB, recupérala al volver y equilibra los bandos por ELO. Intercambia jugadores con un toque, guarda el partido o lánzalo directamente en vivo. Los equipos y encuentros entran en la sincronización normal.
- **Cara a Cara:** compara dos jugadores o dos parejas habituales, tanto cuando comparten equipo como cuando se enfrentan. Resume V/E/D, goles o juegos, y los cruces más recientes.
- **Temporadas:** archiva el podio de una competición cuando todos sus partidos están finalizados; inicia una nueva temporada clonando la plantilla, conservando el ELO o aplicando el soft reset hacia 100 compatible con la escala actual 1–100. Después genera el calendario desde Competiciones. El historial de temporadas forma parte del backup JSON y de la sincronización offline-first.
- **Team Balancer:** convoca jugadores, selecciona el número de equipos y genera grupos equilibrados. Se puede ajustar la asignación manualmente antes de confirmar.
- **Partidos:** filtra el historial por deporte, jugador o búsqueda; las estadísticas visibles se recalculan con esos filtros. Registra marcador, detalles de pádel, MVP y estadísticas. En encuentros finalizados, la Match Card permite descargar/compartir el PNG o copiar un resumen listo para WhatsApp con eventos clave y cambios de ELO.
- **Partido en directo:** desde el calendario abre **Directo** para usar el cronómetro a pantalla completa, controles táctiles por equipo con protección frente a pulsaciones duplicadas, cronología deshacible, bloqueo de pantalla compatible y avisos acústicos opcionales. Al cerrar el acta se aplica el ELO local y se abre la Match Card.
- **Jugadores:** abre un perfil para consultar victorias/empates/derrotas, racha actual, estadísticas acumuladas, ELO partido a partido, mejor socio, bestia negra y las insignias calculadas desde resultados. Las insignias del MVP también se imprimen discretamente en la Match Card.
- **Copia de seguridad:** descarga un JSON completo. Para restaurar, selecciona un archivo MatchDay Pro v1 de hasta 50 MB; se validan su estructura, escala ELO y referencias antes de mostrar el resumen de tablas. Escribe `RESTAURAR` para confirmar. Una copia inválida no reemplaza los datos locales.

La API de salud se puede comprobar en `GET /api/health`. Para pruebas, el proyecto usa una base SQLite en memoria y no modifica `server/data/matchday.db`.
