import { SourceError } from './source.js';

/**
 * A GET that never follows redirects, because a redirect could carry the token
 * to another host. Errors never contain the address or the headers.
 */
export async function getText(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'user-agent': 'vmon-gateway', ...headers },
      signal,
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
