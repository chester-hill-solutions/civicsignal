import { bindings, defineConfig, triggers } from "cf/config";

// Dedicated cf project for the pipeline-control shadow scheduler.
// D1 migrations are applied separately with
// `cf d1 migrations apply <database> --dir services/pipeline-control/migrations`
// (the cf binding has no migrations_dir option; wrangler.jsonc remains
// the parity source for registry validation).
export default defineConfig({
	accountId: "ad5ec479b9a421faa2ed06c3d1c2b23a",
	worker: {
		name: "civicsignal-stage-pipeline-control",
		compatibilityDate: "2026-11-26",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "worker.ts",
		workersDev: false,
		previewUrls: false,
		limits: {
			cpuMs: 300000,
			subrequests: 10000,
		},
		observability: {
			enabled: true,
		},
		triggers: [
			triggers.scheduled({
				schedule: "*/5 * * * *",
			}),
		],
		env: {
			DB: bindings.d1({
				name: "civicsignal-stage-pipeline-control",
				id: "5e5fc4d7-2e83-4059-b163-69698e2b5af4",
			}),
			// Owner receipts for this slice (publications, institution-coverage).
			// Config only: nothing reads it until the next approved deploy.
			RECEIPTS: bindings.r2({ name: "civicsignal-stage-weekly" }),
			// Cross-script start binding to the publications Workflow. The
			// occurrence id is the instance id, so starts are idempotent.
			PUBLICATIONS: bindings.workflow({
				name: "civicsignal-stage-publications",
				worker: "civicsignal-stage-publications",
				exportName: "PublicationRefresh",
			}),
		},
	},
});
