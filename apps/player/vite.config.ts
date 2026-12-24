import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";

const publicApiUrl = process.env.PUBLIC_API_URL || "http://localhost:3000";
const internalApiUrl = process.env.API_INTERNAL_URL || publicApiUrl;

/** Does for `vite` and `vite preview` what nginx does in production; see nginx.conf.template. */
function embedPages(): Plugin {
  const configure = (server: ViteDevServer | PreviewServer): void => {
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url ?? "/", "http://player");
      if (url.pathname === "/config.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(`window.__OPEN_VOD__ = ${JSON.stringify({ apiUrl: publicApiUrl })};`);
        return;
      }
      const library = /^\/embed\/([\w-]+)\/[\w-]+$/.exec(url.pathname)?.[1];
      if (library) {
        const query = new URLSearchParams({ library, token: url.searchParams.get("token") ?? "" });
        const policy = await fetch(`${internalApiUrl}/play/embed-policy?${query}`).catch(() => null);
        const ancestors = policy?.headers.get("x-frame-ancestors") ?? "'none'";
        res.setHeader("Content-Security-Policy", `frame-ancestors ${ancestors}`);
      }
      next();
    });
  };
  return {
    name: "open-vod-embed-pages",
    configureServer: configure,
    configurePreviewServer: configure,
  };
}

export default defineConfig({
  plugins: [embedPages()],
  resolve: {
    conditions: ["development", "browser", "import", "default"],
  },
  server: {
    host: true,
    port: 5174,
  },
});
