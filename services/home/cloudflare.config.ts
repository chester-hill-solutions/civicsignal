import { bindings, defineConfig } from "cf/config";

// Dedicated project for the home app. Source stays in services/home; the
// React Router + Cloudflare Vite plugins in vite.config.ts produce the build.
// Bindings mirror wrangler.jsonc; PROCUREMENT_DB is the shared civicsignal D1.
export default defineConfig({
	accountId: "ad5ec479b9a421faa2ed06c3d1c2b23a",
	worker: {
		name: "civicsignal-home",
		compatibilityDate: "2026-12-03",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "app-worker.ts",
		workersDev: false,
		observability: { enabled: true },
		routes: [{ pattern: "civicsignal.chesterhillsolutions.ca", custom_domain: true }],
		env: {
			APP_ORIGIN: bindings.text("https://civicsignal.chesterhillsolutions.ca"),
			APP_STAFF_DOMAIN: bindings.text("chsolutions.ca"),
			STAGING_PUBLICATIONS_ACCOUNT_ID: bindings.text("ad5ec479b9a421faa2ed06c3d1c2b23a"),
			APP_AUTH_DB: bindings.d1({ name: "civicsignal-app-auth", id: "64bb6d62-550c-476d-a9d8-001ff806b8e0" }),
			PROCUREMENT_DB: bindings.d1({ name: "civicsignal", id: "8056b1a0-f858-4f89-a332-91f7f350eb7b" }),
			STAGING_PUBLICATIONS: bindings.r2({ name: "civicsignal-stage-weekly" }),
			STAGING_DAILY_REPORTS: bindings.r2({ name: "civicsignal-stage-funding" }),
			STAGING_CONSULTATION_REPORTS: bindings.r2({ name: "civicsignal-stage-consultations" }),
			CIVICSIGNAL_API: bindings.worker({ worker: "civicsignal" }),
		},
	},
});