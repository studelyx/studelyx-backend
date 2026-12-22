import { Buffer } from 'node:buffer';
import { z } from 'zod';

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'El correo es demasiado largo.')
  .email('Escribe un correo electrónico válido.');

const passwordSchema = z
  .string()
  .min(12, 'La contraseña debe tener al menos 12 caracteres.')
  .max(72, 'La contraseña es demasiado larga.')
  .refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'La contraseña no puede superar 72 bytes.',
  );

// En el login no exigimos un mínimo nuevo de longitud.
// Comprobamos la contraseña contra la que ya tiene el usuario.
const loginPasswordSchema = z
  .string()
  .min(1, 'Escribe tu contraseña.')
  .max(72, 'La contraseña es demasiado larga.')
  .refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'La contraseña no puede superar 72 bytes.',
  );

const nameSchema = z
  .string()
  .trim()
  .min(1, 'El nombre no puede estar vacío.')
  .max(100, 'El nombre no puede superar 100 caracteres.');

const nicknameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'El nickname debe tener al menos tres caracteres.')
  .max(30, 'El nickname no puede superar 30 caracteres.')
  .regex(
    /^[a-z0-9_]+$/,
    'El nickname solo puede contener letras sin tildes, números y guion bajo.',
  );

export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,

    phoneNumber: z
      .string()
      .trim()
      .regex(
        /^\+[1-9][0-9]{7,14}$/,
        'Escribe el teléfono con + y entre 8 y 15 dígitos, sin espacios.',
      ),

    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'El código de país debe tener dos letras, por ejemplo CO.'),

    firstName: nameSchema.optional(),
    lastName: nameSchema.optional(),
    nickname: nicknameSchema.optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: loginPasswordSchema,
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
