import { describe, expect, it } from 'vitest';
import { normalizeClientIp, resolveClientIp } from '../../src/config/client-ip.js';

describe('Normalización de direcciones IP', () => {
  it('conserva direcciones IPv4 válidas', () => {
    expect(normalizeClientIp('192.0.2.1')).toBe('192.0.2.1');
    expect(normalizeClientIp('127.0.0.1')).toBe('127.0.0.1');
  });

  it('normaliza IPv4 mapeada en IPv6', () => {
    const addresses = ['::ffff:192.0.2.1', '::ffff:c000:201', '0:0:0:0:0:ffff:c000:201'];

    for (const address of addresses) {
      expect(normalizeClientIp(address)).toBe('192.0.2.1');
    }
  });

  it('agrupa direcciones IPv6 del mismo prefijo /64', () => {
    const addresses = [
      '2001:db8:0:1::1',
      '2001:db8:0:1::a',
      '2001:DB8:0000:0001:0000:0000:0000:0001',
      '2001:db8:0:1:ffff:ffff:ffff:ffff',
    ];

    for (const address of addresses) {
      expect(normalizeClientIp(address)).toBe('2001:db8:0:1::/64');
    }
  });

  it('mantiene separados los prefijos IPv6 diferentes', () => {
    expect(normalizeClientIp('2001:db8:0:1::1')).toBe('2001:db8:0:1::/64');
    expect(normalizeClientIp('2001:db8:0:2::1')).toBe('2001:db8:0:2::/64');
  });

  it('normaliza la dirección de loopback IPv6', () => {
    expect(normalizeClientIp('::1')).toBe('0:0:0:0::/64');
  });

  it('no confunde otras IPv6 con direcciones IPv4 mapeadas', () => {
    expect(normalizeClientIp('2001:db8:0:1::ffff:192.0.2.1')).toBe('2001:db8:0:1::/64');
  });

  it('rechaza direcciones ausentes, inválidas o con formatos no admitidos', () => {
    const invalidAddresses = [
      undefined,
      '',
      ' ',
      'localhost',
      '256.0.0.1',
      '192.168.001.1',
      '192.0.2.1:3000',
      '192.0.2.1, 198.51.100.1',
      ' 192.0.2.1 ',
      '192.0.2.1/24',
      '2001:::1',
      'fe80::1%eth0',
      '[::1]',
    ];

    for (const address of invalidAddresses) {
      expect(normalizeClientIp(address)).toBeUndefined();
    }
  });
});

describe('Resolución de la IP del cliente', () => {
  it('utiliza la dirección del socket e ignora los encabezados de proxy', () => {
    const request = {
      socket: {
        remoteAddress: '192.0.2.1',
      },
      headers: {
        'x-forwarded-for': '198.51.100.1',
        'x-real-ip': '203.0.113.1',
        forwarded: 'for=198.51.100.1',
      },
    };

    expect(resolveClientIp(request)).toBe('192.0.2.1');
  });

  it('no utiliza encabezados de proxy como alternativa ante una IP ausente o inválida', () => {
    const requests = [
      {
        socket: {},
        headers: {
          'x-forwarded-for': '198.51.100.1',
        },
      },
      {
        socket: {
          remoteAddress: 'invalid-ip',
        },
        headers: {
          'x-forwarded-for': '198.51.100.1',
        },
      },
    ];

    for (const request of requests) {
      expect(resolveClientIp(request)).toBeUndefined();
    }
  });
});
