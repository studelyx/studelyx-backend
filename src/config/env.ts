import "dotenv/config";
import { z } from "zod";

const esquemaEntorno = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

const resultado = esquemaEntorno.safeParse(process.env);

if (!resultado.success) {
  const mensajes = resultado.error.issues
    .map((problema) => `${problema.path.join(".")}: ${problema.message}`)
    .join("; ");

  console.error(`Configuración inválida: ${mensajes}`);
  process.exit(1);
}

export const env = resultado.data;