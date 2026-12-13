import type { Response } from 'supertest';

export interface ParsedCookie {
  name: string;
  value: string;
  attributes: Record<string, string | true>;
}

/** Parses the Set-Cookie header for one cookie so tests can assert on its flags. */
export function getSetCookie(res: Response, name: string): ParsedCookie | undefined {
  const header = res.headers['set-cookie'] as string[] | string | undefined;
  const all = Array.isArray(header) ? header : header ? [header] : [];
  const raw = all.find((c) => c.startsWith(`${name}=`));
  if (!raw) return undefined;

  const [pair = '', ...parts] = raw.split(';').map((p) => p.trim());
  const attributes: Record<string, string | true> = {};
  for (const part of parts) {
    const [key = '', ...rest] = part.split('=');
    attributes[key.toLowerCase()] = rest.length ? rest.join('=') : true;
  }
  return { name, value: decodeURIComponent(pair.slice(name.length + 1)), attributes };
}
