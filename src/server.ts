import { createServer } from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';

const server = createServer(app);

let isShuttingDown = false;

const startServer = async (): Promise<void> => {
  try {
    await connectDatabase();

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);

      server.listen(env.PORT, () => {
        server.removeListener('error', reject);

        console.log(`Studelyx backend escuchando en http://localhost:${env.PORT}`);

        resolve();
      });
    });
  } catch (error) {
    console.error('No fue posible iniciar Studelyx:', error);

    await disconnectDatabase().catch(() => {
      console.error('No se pudo cerrar la conexión con PostgreSQL.');
    });

    process.exitCode = 1;
  }
};

const shutdown = async (signal: string): Promise<void> => {
  if (isShuttingDown) return;

  isShuttingDown = true;

  console.log(`Señal ${signal} recibida. Cerrando servidor...`);

  try {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    }

    await disconnectDatabase();

    console.log('Studelyx se cerró correctamente.');
  } catch (error) {
    console.error('Error durante el cierre del servidor:', error);
    process.exitCode = 1;
  }
};

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});

process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});

void startServer();
