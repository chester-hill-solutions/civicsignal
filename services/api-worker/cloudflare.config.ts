import { bindings, defineConfig, exports } from "cf/config";

// Dedicated project for the API Worker. Source stays at the repository root;
// D1 migrations are applied separately with
// `cf d1 migrations apply <database> --dir <dir>`.
export default defineConfig({
	accountId: "ad5ec479b9a421faa2ed06c3d1c2b23a",
	worker: {
		name: "civicsignal",
		compatibilityDate: "2026-01-15",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "../../src/index.ts",
		// Private: Home serves the API through its CIVICSIGNAL_API binding.
		// See docs/PUBLIC-SURFACE.md; workers_dev would re-open a second surface.
		workersDev: false,
		observability: { enabled: true },
		env: {
			PRODUCT_NAME: bindings.text("CivicSignal"),
			FREE_MONTHLY_ALLOWANCE: bindings.text("1000"),
			CORPUS_TEXT_MODE: bindings.text("d1"),
			COMMITTEE_CORPUS_PREVIEW: bindings.text("on"),
			HANSARD_PREVIEW: bindings.text("on"),
			PARLIAMENT_CATALOGUE_PREVIEW: bindings.text("on"),
			PARLVU_PREVIEW: bindings.text("on"),
			HANSARD_DB: bindings.d1({ name: "civicsignal-preview-hansard-45-1", id: "f941af18-e60e-41a2-9969-c9b5a22c445c" }),
			GAZETTE_PREVIEW: bindings.text("on"),
			GAZETTE_DB: bindings.d1({ name: "civicsignal-preview-gazette", id: "d57148bd-567a-4872-807f-b3be79b3845d" }),
			CIVIC_DB: bindings.d1({ name: "civicsignal", id: "8056b1a0-f858-4f89-a332-91f7f350eb7b" }),
			PROCUREMENT_DB: bindings.d1({ name: "civicsignal", id: "8056b1a0-f858-4f89-a332-91f7f350eb7b" }),
			FUNDING_PREVIEW: bindings.text("on"),
			FUNDING_DB: bindings.d1({ name: "civicsignal-stage-funding", id: "0d4ddb86-5b28-44b5-b34d-7aa249ada551" }),
			CONSULTATIONS_PREVIEW: bindings.text("on"),
			CONSULTATIONS_DB: bindings.d1({ name: "civicsignal-stage-consultations", id: "ef80296e-8122-43e9-a8bc-c5e60941bd08" }),
			AUTH_DB: bindings.d1({ name: "civicsignal-api-auth", id: "e86875e3-77cb-473f-b4a1-8d37c77edafd" }),
			COMMITTEE_DB: bindings.d1({ name: "civicsignal-stage-committees-45-1", id: "fb9b6314-4b06-4690-a893-7277a8ea00bb" }),
			CAPTIONS_DB: bindings.d1({ name: "civicsignal-stage-parlvu-captions", id: "5c297eb4-6750-46b1-b67f-f0bec378ca74" }),
			CIVIC_CACHE: bindings.kv({ id: "45d4754592494e87aa7e2a62e42abbaa" }),
			CORPORA: bindings.r2({ name: "civicsignal-corpus" }),
			VECTORIZE: bindings.vectorize({ name: "civicsignal-statutes-gemma" }),
			VECTORIZE_RELATED: bindings.vectorize({ name: "civicsignal-preview-related-gemma" }),
			ENCODER_SERVICE: bindings.worker({ worker: "civicsignal-encoder" }),
			API_KEY_USAGE: bindings.durableObject({ worker: "civicsignal", exportName: "ApiKeyUsageDO" }),
			AI: bindings.ai({}),
		},
		exports: {
			ApiKeyUsageDO: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
