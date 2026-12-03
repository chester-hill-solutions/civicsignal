import { expect, it } from 'vitest';
import { CsvParser, parseCsvText } from '../src/csv';

function parseChunks(chunks: string[]): string[][] {
  const parser = new CsvParser();
  const rows: string[][] = [];
  for (const chunk of chunks) rows.push(...parser.read(chunk));
  rows.push(...parser.finish());
  return rows;
}

it('keeps the same rows however the input is split', () => {
  const csv = 'a,b\r\n"line one\nline ""two""",value\r\n"quote,x\r\n",,y\n';
  expect(parseChunks([csv])).toEqual(parseCsvText(csv));
  expect(parseChunks([...csv])).toEqual(parseCsvText(csv));
  expect(parseChunks(csv.split(''))).toEqual(parseCsvText(csv));
});

it('assembles a field longer than one run without losing text', () => {
  const field = 'é'.repeat(3000) + '""' + 'z'.repeat(2000) + '\n' + '漢'.repeat(1500);
  const rows = parseCsvText('a,b\n"' + field.replace(/"/g, '""') + '",c\n');
  expect(rows[1]?.[0]).toBe(field);
  expect(rows[1]?.[1]).toBe('c');
});

it('parses a multi-megabyte field', () => {
  const field = 'x'.repeat(2 * 1024 * 1024);
  const rows = parseCsvText('a,b\n"' + field + '",c\n');
  expect(rows[1]?.[0]?.length).toBe(field.length);
  expect(rows[1]?.[1]).toBe('c');
});