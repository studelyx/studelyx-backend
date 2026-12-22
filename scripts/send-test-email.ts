import { sendEmail } from '../src/services/email.service.js';

async function main() {
  const recipient = process.env.SES_FROM_EMAIL;

  if (!recipient) {
    throw new Error('Falta configurar SES_FROM_EMAIL.');
  }

  await sendEmail({
    to: recipient,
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
