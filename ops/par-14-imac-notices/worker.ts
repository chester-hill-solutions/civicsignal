import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

const BASE = "weekly/committee-replay-notices/imac-recurring";
const WEEKLY_CRON = "0 21 * * SUN";
const MAX_SOURCE_BYTES = 8 * 1024 ** 2;
const MAX_TOTAL_BYTES = 1024 ** 3;
const MAX_SOURCES = 350;
const HASH = /^[a-f0-9]{64}$/u;
const ONCE = { retries: { limit: 0, delay: "1 second" as const } };

interface Env {
  IMAC: { fetch(url: string, init?: RequestInit): Promise<Response> };
  ARCHIVE: R2Bucket;
  RELAY_TOKEN: string;
  BOOTSTRAP_TIME?: string;
  BOOTSTRAP_CRON?: string;
}

interface Coverage {
  scope: string;
  session: string;
  directorySource: string;
  committeeCodesScanned: string[];
  committeeIds: Record<string, string>;
  noticesPerLanguage: Record<string, number>;
  workMeetingsIndexes: number;
  paired: number;
  unpaired: number;
  bounded: boolean;
}

interface Source {
  url: string;
  sha256: string;
  bytes: number;
}

interface CollectionState {
  state: "running" | "complete" | "degraded" | "absent";
  scheduledTime: number;
  reason?: string;
  houseAttempts?: number;
  publisherBytes?: number;
  verification?: { manifestSha256: string; sourcesVerified: number; coverage: Coverage };
}

interface Manifest {
  collection: string;
  coverage: Coverage;
  sources: Source[];
}

type ArchivedOccurrence = {
  instanceId: string;
  scheduledTime: number;
  cron: string;
  trigger: string;
  outcome: string;
  reason?: string;
  manifestKey?: string;
  manifestSha256?: string;
  houseAttempts?: number | null;
  sourceEntries?: number;
  uniqueSourceObjects?: number;
  totalBytes?: number;
  coverage?: Coverage;
};

function scheduledOccurrence(event: WorkflowEvent<unknown>, env: Env) {
  if (!event.schedule) return null;
  const { cron, scheduledTime: deliveredTime } = event.schedule;
  const prefix = `${cron}-`;
  const suffix = event.instanceId.startsWith(prefix) ? event.instanceId.slice(prefix.length) : "";
  if (!/^\d{13}$/u.test(suffix)) return null;
  const scheduledTime = Number(suffix);
  if (deliveredTime - scheduledTime < -30_000 || deliveredTime - scheduledTime > 1_200_000) return null;
  const schedule = new Date(scheduledTime);
  const allowed = (cron === WEEKLY_CRON && schedule.getUTCDay() === 0
    && schedule.getUTCHours() === 21 && schedule.getUTCMinutes() === 0)
    || (cron === env.BOOTSTRAP_CRON && suffix === env.BOOTSTRAP_TIME);
  return allowed ? { cron, scheduledTime, deliveredTime } : null;
}

async function digest(body: ArrayBuffer): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  return Array.from(raw, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function assertStored(body: R2ObjectBody, expectedHash: string, expectedSize: number) {
  if (body.size !== expectedSize || await digest(await body.arrayBuffer()) !== expectedHash) {
    throw new Error("Stored R2 content does not match its receipt");
  }
}

function validManifest(manifest: Manifest, proof: NonNullable<CollectionState["verification"]>): boolean {
  const { coverage, sources } = manifest;
  return manifest.collection === "committee-notices" && coverage.scope === "house-joint-meeting-notices"
    && coverage.session === "45-1" && coverage.directorySource === "all-committee-meetings"
    && coverage.committeeCodesScanned.join(",") === "ACVA,AGRI"
    && coverage.committeeIds.ACVA === "30554" && coverage.committeeIds.AGRI === "30553"
    && coverage.bounded === true && coverage.workMeetingsIndexes === 8
    && coverage.paired >= 105 && coverage.unpaired === 0
    && coverage.noticesPerLanguage.en === coverage.paired && coverage.noticesPerLanguage.fr === coverage.paired
    && sources.length === 10 + 2 * coverage.paired && sources.length === proof.sourcesVerified
    && sources.length <= MAX_SOURCES && new Set(sources.map(({ url }) => url)).size === sources.length;
}

export class CommitteeNotices extends WorkflowEntrypoint<Env> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const origin = scheduledOccurrence(event, this.env);
    if (!origin) {
      throw new Error("A native PAR-14 collection schedule is required");
    }
    const { scheduledTime, cron, deliveredTime } = origin;
    const occurrence = `${BASE}/occurrences/${scheduledTime}.json`;
    const run = `/runs/${scheduledTime}`;
    const identity = { instanceId: event.instanceId, scheduledTime, deliveredTime, cron, trigger: "native-workflow-schedule" };

    const saved = await step.do("read existing occurrence", ONCE, async () => {
      const existing = await this.env.ARCHIVE.get(occurrence);
      return existing ? existing.json<ArchivedOccurrence>() : null;
    });
    if (saved) return saved;

    const relayCall = async (path: string, method = "GET") => {
      const response = await this.env.IMAC.fetch(`http://private-par14-origin${path}`, {
        method, headers: { Authorization: `Bearer ${this.env.RELAY_TOKEN}` },
        redirect: "manual", signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Private connector returned HTTP ${response.status}`);
      }
      return response;
    };

    let result;
    try {
      const collected = await step.do("acquire and verify the bilingual notices on the iMac", {
        ...ONCE, timeout: "12 minutes",
      }, async () => {
        const health = await (await relayCall("/health")).json<{ service: string; session: string }>();
        if (health.service !== "civicsignal-par14-notices" || health.session !== "45-1") {
          throw new Error("Unexpected private connector identity");
        }
        let state = await (await relayCall(run, "POST")).json<CollectionState>();
        const deadline = Date.now() + 650_000;
        while (state.state === "running" && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 4000));
          state = await (await relayCall(run)).json<CollectionState>();
        }
        if (state.scheduledTime !== scheduledTime) throw new Error("iMac occurrence did not match");
        return state;
      });
      if (collected.state !== "complete" || !collected.verification) {
        result = { ...identity, outcome: "degraded", reason: collected.reason ?? "iMac acquisition did not complete",
          houseAttempts: collected.houseAttempts ?? null };
      } else {
        const proof = collected.verification;
        result = await step.do("persist and verify the private R2 archive", {
          ...ONCE, timeout: "12 minutes",
        }, async () => {
          const raw = await (await relayCall(`${run}/manifest`)).arrayBuffer();
          if (raw.byteLength > MAX_SOURCE_BYTES || await digest(raw) !== proof.manifestSha256) {
            throw new Error("iMac manifest hash or size did not match");
          }
          const manifest = JSON.parse(new TextDecoder().decode(raw)) as Manifest;
          if (!validManifest(manifest, proof) || collected.houseAttempts !== manifest.sources.length) {
            throw new Error("iMac manifest coverage or request count did not match");
          }
          let totalBytes = 0;
          const seen = new Set<string>();
          for (const source of manifest.sources) {
            totalBytes += source.bytes;
            if (!HASH.test(source.sha256) || !Number.isSafeInteger(source.bytes)
                || source.bytes < 1 || source.bytes > MAX_SOURCE_BYTES || totalBytes > MAX_TOTAL_BYTES) {
              throw new Error("Invalid source receipt");
            }
            if (seen.has(source.sha256)) continue;
            seen.add(source.sha256);
            const key = `${BASE}/objects/${source.sha256}`;
            const existing = await this.env.ARCHIVE.get(key);
            if (existing) {
              await assertStored(existing, source.sha256, source.bytes);
              continue;
            }
            const body = await (await relayCall(`${run}/objects/${source.sha256}`)).arrayBuffer();
            if (body.byteLength !== source.bytes || await digest(body) !== source.sha256) {
              throw new Error("Source body does not match its receipt");
            }
            const written = await this.env.ARCHIVE.put(key, body, { onlyIf: { etagDoesNotMatch: "*" } });
            if (!written) {
              const winner = await this.env.ARCHIVE.get(key);
              if (!winner) throw new Error("Concurrent R2 source write disappeared");
              await assertStored(winner, source.sha256, source.bytes);
            }
          }
          if (collected.publisherBytes !== totalBytes) throw new Error("Publisher byte count differs");
          const manifestKey = `${BASE}/manifests/${proof.manifestSha256}.json`;
          const written = await this.env.ARCHIVE.put(manifestKey, raw, { onlyIf: { etagDoesNotMatch: "*" } });
          if (!written) {
            const winner = await this.env.ARCHIVE.get(manifestKey);
            if (!winner) throw new Error("Concurrent R2 manifest write disappeared");
            await assertStored(winner, proof.manifestSha256, raw.byteLength);
          }
          return { ...identity, outcome: "complete", manifestKey, manifestSha256: proof.manifestSha256,
            sourceEntries: manifest.sources.length, uniqueSourceObjects: seen.size, totalBytes,
            houseAttempts: collected.houseAttempts, coverage: manifest.coverage };
        });
      }
    } catch (error) {
      result = { ...identity, outcome: "degraded", reason: error instanceof Error ? error.message : String(error) };
    }
    const durable = await step.do("write immutable occurrence receipt", ONCE, async () => {
      const stored = await this.env.ARCHIVE.put(occurrence, JSON.stringify(result), {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/json" },
      });
      if (stored) return result;
      const existing = await this.env.ARCHIVE.get(occurrence);
      if (!existing) throw new Error("The occurrence receipt disappeared");
      const winner = await existing.json<typeof result>();
      if (JSON.stringify(winner) !== JSON.stringify(result)) {
        throw new Error("Immutable occurrence receipt conflict");
      }
      return winner;
    });
    if (durable.outcome === "complete") {
      await step.do("release the copied iMac archive", ONCE, async () => {
        try {
          await (await relayCall(`${run}/release`, "POST")).body?.cancel();
        } catch {
          // The R2 archive is already complete. A failed local release is read
          // back through verify-occurrence.py instead of failing this run.
        }
      });
    }
    return durable;
  }
}
export default {} satisfies ExportedHandler<Env>;
