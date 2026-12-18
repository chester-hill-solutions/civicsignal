import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sourceTitle } from '../services/home/app/session-title';

describe('source title language marking', () => {
  it('marks an English source title on a French page', () => {
    expect(renderToStaticMarkup(sourceTitle('HoC Sitting No. 182', 'fr', 'Délibérations ParlVu') as never))
      .toBe('<span lang="en">HoC Sitting No. 182</span>');
  });

  it('leaves the English page and a French fallback unmarked', () => {
    expect(renderToStaticMarkup(sourceTitle('HoC Sitting No. 182', 'en', 'ParlVu proceedings') as never))
      .toBe('HoC Sitting No. 182');
    expect(renderToStaticMarkup(sourceTitle(null, 'fr', 'Délibérations ParlVu') as never))
      .toBe('Délibérations ParlVu');
  });
});
