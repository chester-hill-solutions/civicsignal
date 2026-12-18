#!/usr/bin/env bun
/** Local-only M12 evaluator: bun scripts/eval-m12.ts <frozen-dataset.json> */
import { readFileSync } from 'node:fs';
import { scoreM12, type M12Dataset } from '../src/eval/m12';

const path = process.argv[2];
if (!path || process.argv.length !== 3) throw new Error('Usage: bun scripts/eval-m12.ts <frozen-dataset.json>');
const dataset = JSON.parse(readFileSync(path, 'utf8')) as M12Dataset;
console.log(JSON.stringify(scoreM12(dataset), null, 2));
