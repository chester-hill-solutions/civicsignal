import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
	accountId: "ad5ec479b9a421faa2ed06c3d1c2b23a",
	worker: {
		name: "civicsignal-stage-procurement-refresh",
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
				schedule: "0 11 * * *",
			}),
		],
		env: {
			PROCUREMENT_DB: bindings.d1({
				name: "civicsignal",
				id: "8056b1a0-f858-4f89-a332-91f7f350eb7b",
			}),
			RECEIPTS: bindings.r2({
				name: "civicsignal-stage-weekly",
			}),
		},
	},
});
