import { isIP } from 'node:net';
import { URL } from 'node:url';

type ClientIpRequest = {
  socket: {
    remoteAddress?: string;
  };
};

function expandIpv6(address: string): number[] {
  const [left, right] = address.split('::');

  const head = left.split(':').filter(Boolean);
  const tail = right === undefined ? [] : right.split(':').filter(Boolean);

  const zeros = right === undefined ? [] : Array<string>(8 - head.length - tail.length).fill('0');

  return [...head, ...zeros, ...tail].map((segment) => Number.parseInt(segment, 16));
}

function isIpv4MappedIpv6(segments: number[]): boolean {
  return segments.slice(0, 5).every((segment) => segment === 0) && segments[5] === 0xffff;
}

function mappedIpv6ToIpv4(segments: number[]): string {
  const high = segments[6];
  const low = segments[7];

  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff].join('.');
}

export function normalizeClientIp(address: string | undefined): string | undefined {
  if (!address || address.includes('%')) {
    return undefined;
  }

  const version = isIP(address);

  if (version === 4) {
    return address;
  }

  if (version !== 6) {
    return undefined;
  }

  try {
    const canonicalAddress = new URL(`http://[${address}]/`).hostname.slice(1, -1);

    const segments = expandIpv6(canonicalAddress);

    if (isIpv4MappedIpv6(segments)) {
      return mappedIpv6ToIpv4(segments);
    }

    const prefix = segments
      .slice(0, 4)
      .map((segment) => segment.toString(16))
      .join(':');

    return `${prefix}::/64`;
  } catch {
    return undefined;
  }
}

export function resolveClientIp(request: ClientIpRequest): string | undefined {
  // Durante el desarrollo directo no se confía en encabezados de proxy.
  return normalizeClientIp(request.socket.remoteAddress);
}
