/// <reference types="node" />

import { readEmailConfig } from '../src/config/service-env.js';
import { sendEmail } from '../src/services/email.service.js';

async function main() {
  const config = readEmailConfig();

  if (!config) {
    throw new Error('Falta configurar AWS_REGION o SES_FROM_EMAIL correctamente.');
  }

  await sendEmail({
    to: config.SES_FROM_EMAIL,
    subject: 'Prueba desde el backend de Studelyx',
    text: [
      'Este mensaje fue enviado desde nuestro código.',
      '',
      'La conexión del backend con Amazon SES funciona.',
    ].join('\n'),
  });

  console.log('SES aceptó el correo. Revisa la bandeja de entrada y spam.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'No se pudo completar la prueba.');

  process.exitCode = 1;
});
