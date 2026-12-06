import { describe, expect, it, vi } from 'vitest';
import { queryEmbedderFor } from '../src/index';
import { ENCODER_CONTRACT, queryText } from '../src/encoder';
import type { Env } from '../src/types';

const validVector = Array.from({ length: ENCODER_CONTRACT.dimensions }, (_, i) => i / ENCODER_CONTRACT.dimensions);

function mustEmbed(env: Env) {
  const fn = queryEmbedderFor(env);
  if (!fn) throw new Error('no embedder configured');
  return fn;
}

describe('query embedder selection', () => {
  it('keeps the container path when service and token are configured', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ vectors: [validVector] }));
    const runSpy = vi.fn(async () => ({ data: [{ embedding: validVector }] }));
    const env = {
      ENCODER_TOKEN: 'test-token',
      ENCODER_SERVICE: { fetch: fetchSpy },
      AI: { run: runSpy },
    } as unknown as Env;
    const embedQuery = queryEmbedderFor(env);
    expect(embedQuery).toBeTypeOf('function');
    await expect(mustEmbed(env)('cosmetic labelling')).resolves.toEqual(validVector);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(runSpy).not.toHaveBeenCalled();
  });

  it('falls back to Workers AI with the contract template applied once', async () => {
    const calls: Array<{ model: string; input: string[] }> = [];
    const env = {
      AI: {
        run: async (model: string, inputs: { input: string[] }) => {
          calls.push({ model, input: inputs.input });
          return { data: [{ embedding: validVector }] };
        },
      },
    } as unknown as Env;
    const embedQuery = queryEmbedderFor(env);
    await expect(mustEmbed(env)('cosmetic labelling')).resolves.toEqual(validVector);
    expect(calls).toEqual([{ model: '@cf/google/embeddinggemma-2', input: [queryText('cosmetic labelling')] }]);
  });

  it('fails closed on invalid Workers AI vectors', async () => {
    const short = { AI: { run: async () => ({ data: [{ embedding: [0.1, 0.2] }] }) } } as unknown as Env;
    await expect(mustEmbed(short)('q')).rejects.toThrow('invalid vector');
    const nan = { AI: { run: async () => ({ data: [{ embedding: [...validVector.slice(0, 767), Number.NaN] }] }) } } as unknown as Env;
    await expect(mustEmbed(nan)('q')).rejects.toThrow('invalid vector');
    const boom = { AI: { run: async () => { throw new Error('ai down'); } } } as unknown as Env;
    await expect(mustEmbed(boom)('q')).rejects.toThrow('ai down');
  });

  it('stays undefined without container config or AI binding', () => {
    expect(queryEmbedderFor({} as Env)).toBeUndefined();
    expect(queryEmbedderFor({ ENCODER_TOKEN: 'tok' } as unknown as Env)).toBeUndefined();
  });
});