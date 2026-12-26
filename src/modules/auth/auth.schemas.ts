import { Buffer } from 'node:buffer';
import { z } from 'zod';

// Códigos oficialmente asignados de ISO 3166-1 alfa-2.
// Referencia: https://www.iso.org/iso-3166-country-codes.html
const ISO_COUNTRY_CODES = new Set(
  `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
  BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
  CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
  DE DJ DK DM DO DZ
  EC EE EG EH ER ES ET
  FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
  HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT
  JE JM JO JP
  KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY
  MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
  NA NC NE NF NG NI NL NO NP NR NU NZ
  OM
  PA PE PF PG PH PK PL PM PN PR PS PT PW PY
  QA
  RE RO RS RU RW
  SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
  TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
  UA UG UM US UY UZ
  VA VC VE VG VI VN VU
  WF WS
  YE YT
  ZA ZM ZW
  `
    .trim()
    .split(/\s+/),
);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'El correo es demasiado largo.')
  .email('Escribe un correo electrónico válido.');

// Política compartida para nuevas contraseñas.
// Contamos puntos de código Unicode y respetamos el límite de bytes de bcrypt.
export const passwordSchema = z
  .string()
  .refine(
    (password) => Array.from(password).length >= 8,
    'La contraseña debe tener al menos 8 caracteres.',
  )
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

export const phoneNumberSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9][0-9]{7,14}$/, 'Escribe el teléfono con + y entre 8 y 15 dígitos, sin espacios.');

export const countryCodeSchema = z
  .string()
  .trim()
  .refine(
    (value) => /^[A-Za-z]{2}$/.test(value) && ISO_COUNTRY_CODES.has(value.toUpperCase()),
    'Selecciona un código de país válido (ISO 3166-1 alfa-2).',
  )
  .toUpperCase();

export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    phoneNumber: phoneNumberSchema,
    countryCode: countryCodeSchema,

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

export const emailRequestSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    // El servicio valida el formato y la vigencia del token para
    // mantener un error uniforme de enlace de recuperación inválido.
    token: z.string(),
    newPassword: passwordSchema,
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
