import { readFile, readdir } from 'node:fs/promises';

/**
 * Split SQLite migration scripts without splitting quoted/commented text or
 * statements inside CREATE TRIGGER bodies. These two Home D1 fixtures share
 * this small lexer instead of duplicating a naive semicolon split or relying
 * on a trigger-only regex; keeping the SQL intact also avoids a parser package.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let index = 0;
  let hasSql = false;
  let quote: string | null = null;
  let lineComment = false;
  let blockComment = false;
  let triggerDefinition = false;
  let inTriggerBody = false;
  let caseDepth = 0;
  let headerWords: string[] = [];

  while (index < sql.length) {
    const character = sql[index]!;
    const next = sql[index + 1];

    if (lineComment) {
      if (character === '\n') lineComment = false;
      index++;
      continue;
    }
    if (blockComment) {
      if (character === '*' && next === '/') {
        blockComment = false;
        index += 2;
      } else {
        index++;
      }
      continue;
    }
    if (quote !== null) {
      if (character === quote) {
        if (next === quote) index += 2;
        else {
          quote = null;
          index++;
        }
      } else {
        index++;
      }
      continue;
    }
    if (character === '-' && next === '-') {
      lineComment = true;
      index += 2;
      continue;
    }
    if (character === '/' && next === '*') {
      blockComment = true;
      index += 2;
      continue;
    }
    if (character === "'" || character === '"' || character === '`' || character === '[') {
      hasSql = true;
      quote = character === '[' ? ']' : character;
      index++;
      continue;
    }

    if (/[A-Za-z_]/u.test(character)) {
      const wordStart = index;
      index++;
      while (index < sql.length && /[A-Za-z0-9_$]/u.test(sql[index]!)) index++;
      const word = sql.slice(wordStart, index).toUpperCase();
      hasSql = true;

      if (inTriggerBody) {
        if (word === 'CASE') caseDepth++;
        else if (word === 'END') {
          if (caseDepth > 0) caseDepth--;
          else inTriggerBody = false;
        }
      } else if (triggerDefinition) {
        if (word === 'BEGIN') inTriggerBody = true;
      } else {
        if (headerWords.length < 3) headerWords.push(word);
        if (headerWords[0] === 'CREATE'
          && (headerWords[1] === 'TRIGGER'
            || ((headerWords[1] === 'TEMP' || headerWords[1] === 'TEMPORARY') && headerWords[2] === 'TRIGGER'))) {
          triggerDefinition = true;
        }
      }
      continue;
    }

    if (character === ';' && !inTriggerBody) {
      const statement = sql.slice(start, index + 1);
      if (hasSql) statements.push(statement);
      else if (statements.length > 0) statements[statements.length - 1] += statement;
      start = index + 1;
      hasSql = false;
      triggerDefinition = false;
      inTriggerBody = false;
      caseDepth = 0;
      headerWords = [];
      index++;
      continue;
    }

    if (!/\s/u.test(character)) hasSql = true;
    index++;
  }

  const remainder = sql.slice(start);
  if (hasSql) statements.push(remainder);
  else if (remainder.length > 0 && statements.length > 0) statements[statements.length - 1] += remainder;
  return statements;
}

/** Apply every Home auth D1 migration, in filename order, to a disposable test database. */
export async function applyHomeAuthMigrations(db: D1Database): Promise<void> {
  const directory = 'services/home/auth-migrations';
  const files = (await readdir(directory)).filter(file => file.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = await readFile(`${directory}/${file}`, 'utf8');
    const statements = splitSqlStatements(sql);
    if (statements.length > 0) await db.batch(statements.map(statement => db.prepare(statement)));
  }
}
