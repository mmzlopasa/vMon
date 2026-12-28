import { SourceError } from './source.js';

/**
 * A GET that never follows redirects, because a redirect could carry the token
 * to another host. Errors never contain the address or the headers.
 */
export function getText(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  return send(url, { headers, signal });
}

/** The same rules for a request that changes something. */
export function postForm(
  url: string,
  headers: Record<string, string>,
  form: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  return send(url, { method: 'POST', headers, body: new URLSearchParams(form), signal });
}

async function send(
  url: string,
  init: RequestInit & { headers: Record<string, string> },
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { 'user-agent': 'vmon-gateway', ...init.headers },
      redirect: 'manual',
    });
  } catch {
    throw new SourceError('Could not connect');
  }
  if (response.status === 401 || response.status === 403) {
    throw new SourceError(`Access was refused (${response.status})`);
  }
  if (response.status !== 200) throw new SourceError(`Unexpected answer (${response.status})`);
  try {
    return await response.text();
  } catch {
    throw new SourceError('The answer was cut off');
  }
}
