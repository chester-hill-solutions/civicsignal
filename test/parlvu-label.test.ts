// @ts-expect-error -- Home's React copy has no local declaration; the render test must share it with lucide-react.
import { createElement } from '../services/home/node_modules/react';
// @ts-expect-error -- Home's React DOM copy has no local declaration; it must match the React copy above.
import { renderToStaticMarkup } from '../services/home/node_modules/react-dom/server';
import { describe, expect, it, vi } from 'vitest';

type HighlightComponent = (props: {
  highlight: Record<string, unknown>;
  language: 'en' | 'fr';
  isNew: boolean;
}) => unknown;

vi.mock('lucide-react', () => ({
  ExternalLink: () => null,
  Pause: () => null,
  Play: () => null,
}));

const { Highlight } = await vi.importActual('../services/home/app/workspace-sitting-answer.tsx') as {
  Highlight: HighlightComponent;
};

const base = {
  id: '46265:2026-12-08:fl:1', rank: 1, sessionId: '46265:2026-12-08', source: 'parlvu',
  startMs: 0, endMs: 1_000, startClock: '00:00:00', endClock: '00:00:01',
  text: 'A machine-transcribed passage from the sitting.', speaker: null,
  citationUrl: '#', seekUrl: '#', provisional: false, confidence: 'high', score: 6,
};

function render(overrides: Record<string, unknown>): string {
  return renderToStaticMarkup(createElement(Highlight, {
    highlight: { ...base, ...overrides }, language: 'en', isNew: false,
  }));
}

describe('ParlVu passage labels', () => {
  it('labels every ASR passage as a machine transcript with errors possible, never as a quote', () => {
    const html = render({});
    expect(html).toContain('Machine transcript');
    expect(html).toContain('may contain errors');
    expect(html).not.toContain('Official Hansard text');
    expect(html).toContain('<p class="workspace-sitting-text">');
    expect(html).not.toContain('<blockquote');
    expect(html).toContain('00:00:00');
  });

  it('marks low and unknown confidence without hiding the passage', () => {
    expect(render({ confidence: 'low' })).toContain('Low-confidence machine transcript');
    expect(render({ confidence: 'unknown' })).toContain('confidence not reported');
    expect(render({ confidence: 'low' })).toContain('A machine-transcribed passage');
  });

  it('switches to unmistakable official wording and quote styling for Hansard', () => {
    const html = render({ source: 'hansard', transcript: 'official', speaker: 'Minister',
      citationUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-181/hansard' });
    expect(html).toContain('Official record');
    expect(html).toContain('Official Hansard text - official record');
    expect(html).not.toContain('Machine transcript');
    expect(html).toContain('<blockquote');
  });

  it('keeps the French machine labels unambiguous', () => {
    const html = renderToStaticMarkup(createElement(Highlight, {
      highlight: { ...base, confidence: 'low' }, language: 'fr', isNew: false,
    }));
    expect(html).toContain('Transcription automatique');
    expect(html).toContain('peut contenir des erreurs');
  });
});
