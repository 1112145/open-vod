import Hls, { type HlsConfig, type LoaderCallbacks, type LoaderConfiguration, type LoaderContext } from "hls.js";

const IV_LENGTH = 12;

export type UnwrapKey = (wrapped: ArrayBuffer) => Promise<ArrayBuffer>;

/** Undoes what the key server does in strict mode, with the secret of this session. */
export function createUnwrapKey(secret: string): UnwrapKey {
  const raw = Uint8Array.from(atob(secret), (char) => char.charCodeAt(0));
  const imported = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  return async (wrapped) =>
    crypto.subtle.decrypt(
      { name: "AES-GCM", iv: wrapped.slice(0, IV_LENGTH) },
      await imported,
      wrapped.slice(IV_LENGTH),
    );
}

export interface SessionLoaderOptions {
  /** Unwraps the keys in strict mode. */
  unwrapKey: UnwrapKey | null;
  /** The signature that segments need now, which can be newer than the one in the playlist. */
  segmentQuery: () => string | null;
}

/** The loader of hls.js, with what a playback session adds to keys and segments. */
export function createSessionLoader({
  unwrapKey,
  segmentQuery,
}: SessionLoaderOptions): HlsConfig["loader"] {
  const Loader = Hls.DefaultConfig.loader;
  return class extends Loader {
    private isStopped = false;

    override load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ): void {
      const isKey = "keyInfo" in context;
      if (!isKey || !unwrapKey) {
        const query = !isKey && "frag" in context ? segmentQuery() : null;
        if (query) context.url = `${context.url.split("?")[0]}?${query}`;
        super.load(context, config, callbacks);
        return;
      }
      super.load(context, config, {
        ...callbacks,
        onSuccess: (response, stats, loaded, details) => {
          unwrapKey(response.data as ArrayBuffer).then(
            (data) => {
              if (!this.isStopped) callbacks.onSuccess({ ...response, data }, stats, loaded, details);
            },
            (error: unknown) => {
              if (this.isStopped) return;
              callbacks.onError({ code: 0, text: String(error) }, loaded, details, stats);
            },
          );
        },
      });
    }

    override abort(): void {
      this.isStopped = true;
      super.abort();
    }

    override destroy(): void {
      this.isStopped = true;
      super.destroy();
    }
  };
}
