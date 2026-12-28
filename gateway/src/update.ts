import { z } from 'zod';

const RELEASE = 'https://api.github.com/repos/mmzlopasa/vMon/releases/latest';
const EVERY_MS = 6 * 60 * 60_000;

const Release = z.object({
  tag_name: z.string().regex(/^build-\d+$/),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.url() })),
});

export interface Update {
  build: number;
  url: string;
}

/** Knows the newest published app, so the phone does not have to ask GitHub. */
export class Updates {
  readonly #fetch: typeof fetch;
  #latest: Update | null = null;
  #checkedAt = 0;

  constructor(fetcher: typeof fetch = fetch) {
    this.#fetch = fetcher;
  }

  async latest(): Promise<Update | null> {
    if (Date.now() - this.#checkedAt < EVERY_MS) return this.#latest;
    this.#checkedAt = Date.now();
    try {
      const response = await this.#fetch(RELEASE, {
        headers: { 'user-agent': 'vmon-gateway', accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10_000),
      });
      const release = Release.parse(await response.json());
      const file = release.assets.find((asset) => asset.name === 'vMon.apk');
      if (file) {
        this.#latest = {
          build: Number(release.tag_name.slice('build-'.length)),
          url: file.browser_download_url,
        };
      }
    } catch {
      // No answer means no news. The next try is in an hour.
      this.#checkedAt = Date.now() - EVERY_MS + 60 * 60_000;
    }
    return this.#latest;
  }
}
