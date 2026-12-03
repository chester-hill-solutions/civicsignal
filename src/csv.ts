export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvError';
  }
}

/**
 * Carries quote and line-ending state across arbitrarily split input chunks.
 *
 * A quote that is not followed by a delimiter, line break or end of input is
 * retained as text. This repairs the unescaped quotes found in publisher data.
 */
export class CsvParser {
  private row: string[] = [];
  private field = '';
  private pending: string[] = [];
  private quoted = false;
  private pendingQuote = false;
  private afterCR = false;

  /** Join field text in bounded runs. Appending one character at a time and
   * keeping the result retains one cons-string node per input byte, which
   * exhausts a Worker's heap on multi-MB CSV sources. */
  private append(value: string) {
    this.pending.push(value);
    if (this.pending.length >= 1024) this.flush();
  }

  private flush() {
    if (this.pending.length === 0) return;
    this.field += this.pending.join('');
    this.pending = [];
  }

  private takeField(): string {
    this.flush();
    const value = this.field;
    this.field = '';
    return value;
  }

  private fieldEmpty() {
    return this.field === '' && this.pending.length === 0;
  }

  private endRow(): string[] | undefined {
    this.row.push(this.takeField());
    const row = this.row;
    this.row = [];
    return row.length === 1 && row[0] === '' ? undefined : row;
  }

  *read(text: string): Generator<string[]> {
    for (const char of text) {
      if (this.afterCR) {
        this.afterCR = false;
        if (char === '\n') continue;
      }
      if (this.pendingQuote) {
        this.pendingQuote = false;
        if (char === '"') {
          this.append('"');
          continue;
        }
        if (char !== ',' && char !== '\r' && char !== '\n') {
          this.append('"');
          this.append(char);
          continue;
        }
        this.quoted = false;
      }
      if (this.quoted) {
        if (char === '"') this.pendingQuote = true;
        else this.append(char);
        continue;
      }
      if (char === '"' && this.fieldEmpty()) {
        this.quoted = true;
        continue;
      }
      if (char === ',') {
        this.row.push(this.takeField());
      } else if (char === '\r' || char === '\n') {
        this.afterCR = char === '\r';
        const row = this.endRow();
        if (row) yield row;
      } else this.append(char);
    }
  }

  *finish(): Generator<string[]> {
    if (this.pendingQuote) {
      this.pendingQuote = false;
      this.quoted = false;
    }
    if (this.quoted) throw new CsvError('unterminated quoted field at end of file');
    const row = this.endRow();
    if (row) yield row;
  }
}

/** Parse complete UTF-8 CSV text, including a possible leading BOM. */
export function parseCsvText(text: string): string[][] {
  const parser = new CsvParser();
  const input = text.replace(/^\uFEFF/, '');
  return [...parser.read(input), ...parser.finish()];
}
