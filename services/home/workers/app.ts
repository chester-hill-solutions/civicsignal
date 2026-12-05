// Cloudflare Vite-plugin worker entrypoint for cf build/deploy.
// The real handler (RouterContextProvider appEnv, public landing paths,
// security headers) stays in app-worker.ts; this module only points the
// plugin at it so BOS output is emitted under .cloudflare/output.
export { default } from "../app-worker";
