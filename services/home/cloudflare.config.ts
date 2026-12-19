import { bindings, defineConfig } from "cf/config";

// `cf dev` loads local values for declared secret bindings from `.dev.vars`
// (which is gitignored). Production builds keep the fixed public values and
// omit the local-only secret declarations.
const localDev = process.env.CIVICSIGNAL_LOCAL_DEV === "1";
const localSecrets: Record<string, ReturnType<typeof bindings.secret>> = localDev ? {
	APP_ORIGIN: bindings.secret(),
	APP_STAFF_DOMAIN: bindings.secret(),
	APP_AUTH_SECRET: bindings.secret(),
	APP_GOOGLE_CLIENT_ID: bindings.secret(),
	APP_GOOGLE_CLIENT_SECRET: bindings.secret(),
	APP_PASSWORD_AUTH: bindings.secret(),
	WORKSPACE_STATUTE_LOOKUP_ID: bindings.secret(),
	WORKSPACE_STATUTE_LOOKUP_KEY: bindings.secret(),
	CIVICSIGNAL_API_URL: bindings.secret(),
} : {};

// Dedicated cf project for the Home worker. This mirrors wrangler.jsonc;
// preview deployments use a temporary worker name/binding and secrets
// supplied separately, never committed here.
export default defineConfig({
	accountId: "ad5ec479b9a421faa2ed06c3d1c2b23a",
	worker: {
		name: "civicsignal-home",
		compatibilityDate: "2026-12-03",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "./workers/app.ts",
		workersDev: false,
		observability: { enabled: true },
		env: {
			APP_ORIGIN: bindings.text("https://civicsignal.chesterhillsolutions.ca"),
			APP_STAFF_DOMAIN: bindings.text("chsolutions.ca"),
			AI: bindings.ai({}),
			STAGING_PUBLICATIONS_ACCOUNT_ID: bindings.text("ad5ec479b9a421faa2ed06c3d1c2b23a"),
			APP_AUTH_DB: bindings.d1({ name: "civicsignal-app-auth", id: "64bb6d62-550c-476d-a9d8-001ff806b8e0" }),
			API_AUTH_DB: bindings.d1({ name: "civicsignal-api-auth", id: "e86875e3-77cb-473f-b4a1-8d37c77edafd" }),
			PROCUREMENT_DB: bindings.d1({ name: "civicsignal", id: "8056b1a0-f858-4f89-a332-91f7f350eb7b" }),
			PIPELINE_LEDGER_DB: bindings.d1({ name: "civicsignal-stage-pipeline-control", id: "5e5fc4d7-2e83-4059-b163-69698e2b5af4" }),
			STAGING_PUBLICATIONS: bindings.r2({ name: "civicsignal-stage-weekly" }),
			STAGING_DAILY_REPORTS: bindings.r2({ name: "civicsignal-stage-funding" }),
			STAGING_CONSULTATION_REPORTS: bindings.r2({ name: "civicsignal-stage-consultations" }),
			CAPTIONS_DB: bindings.d1({ name: "civicsignal-stage-parlvu-captions", id: "5c297eb4-6750-46b1-b67f-f0bec378ca74" }),
			CIVICSIGNAL_API: bindings.worker({ worker: "civicsignal" }),
			DAT_05: bindings.worker({ worker: "civicsignal-stage-dat-05" }),
			PARLVU_PREVIEW: bindings.text("on"),
			...localSecrets,
		},
	},
});
