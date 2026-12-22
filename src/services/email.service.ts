import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { z } from 'zod';

const emailConfigSchema = z.object({
  AWS_REGION: z.string().trim().min(1),
  SES_FROM_EMAIL: z.string().trim().email(),
});

type EmailMessage = {
  to: string;
  subject: string;
  text: string;
};

const emailMessageSchema = z.object({
  to: z.string().trim().email(),
  subject: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(50000),
});

let client: SESClient | undefined;

export async function sendEmail(message: EmailMessage): Promise<void> {
  const config = emailConfigSchema.safeParse(process.env);

  if (!config.success) {
    throw new Error('Falta configurar AWS_REGION o SES_FROM_EMAIL correctamente.');
  }

  const data = emailMessageSchema.parse(message);

  client ??= new SESClient({
    region: config.data.AWS_REGION,
    maxAttempts: 1,
  });

  const command = new SendEmailCommand({
    Source: config.data.SES_FROM_EMAIL,

    Destination: {
      ToAddresses: [data.to],
    },

    Message: {
      Subject: {
        Charset: 'UTF-8',
        Data: data.subject,
      },

      Body: {
        Text: {
          Charset: 'UTF-8',
          Data: data.text,
        },
      },
    },
  });

  try {
    await client.send(command, {
      abortSignal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    console.error(
      'Fallo al enviar el correo:',
      error instanceof Error ? error.name : 'UnknownError',
    );

    throw new Error('No se pudo enviar el correo electrónico.');
  }
}
