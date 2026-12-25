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

/** The loader of hls.js, except that keys are unwrapped before hls.js sees them. */
export function createUnwrappingLoader(unwrap: UnwrapKey): HlsConfig["loader"] {
  const Loader = Hls.DefaultConfig.loader;
  return class extends Loader {
    private isStopped = false;

    override load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ): void {
      if (!("keyInfo" in context)) {
        super.load(context, config, callbacks);
        return;
      }
      super.load(context, config, {
        ...callbacks,
        onSuccess: (response, stats, loaded, details) => {
          unwrap(response.data as ArrayBuffer).then(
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
