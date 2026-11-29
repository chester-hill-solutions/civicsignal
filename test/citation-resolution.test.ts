import { describe, expect, it } from 'vitest';
import { parseCitation } from '@chester-hill-solutions/corpus';
import {
  normalizeProvisionSection,
  resolveCitationFromText,
} from '../src/corpora/citation-resolution';
import productionTitles from './fixtures/act-titles-2026-11-16.json';

const decoy = 'A Long Order Transferring Employment Standards and Labour Relations Responsibilities under the Canada Labour Code';
const regulation = 'Regulations Respecting the Tax Act and Employment Standards Act under the Canada Labour Code';
const titles = [
  decoy,
  'Canada Labour Code',
  'Canadian Human Rights Act',
  'Code canadien du travail',
  'Privacy Act',
  regulation,
];

describe('citation title resolution', () => {
  it('keeps an exact Canada Labour Code title', () => {
    expect(resolveCitationFromText('section 210 of the Canada Labour Code', titles)).toMatchObject({
      citation: { act: 'Canada Labour Code', section: '210' },
      actConfidence: 'exact',
    });
    expect(resolveCitationFromText('section 5 of the Canadian Human Rights Act', titles)).toMatchObject({
      citation: { act: 'Canadian Human Rights Act', section: '5' },
      actConfidence: 'exact',
    });
  });

  it('resolves long exact titles without mistaking contained aliases for another Act', () => {
    expect(resolveCitationFromText(`section 210 of the ${regulation}`, titles)).toMatchObject({
      citation: { act: regulation, section: '210' },
      actConfidence: 'exact',
    });
    expect(resolveCitationFromText('section 210 of the Code canadien du travail', titles)).toMatchObject({
      citation: { act: 'Code canadien du travail', section: '210' },
      actConfidence: 'exact',
    });
  });

  it('preserves adjacent nested subsection markers in exact and alias citations', () => {
    expect(resolveCitationFromText('section 49(2)(a) of the Privacy Act', titles)).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)(a)' },
      actConfidence: 'exact',
    });
    expect(resolveCitationFromText('section 210(1)(a) of the Labour Code', titles)).toMatchObject({
      citation: { act: 'Canada Labour Code', section: '210(1)(a)' },
      actConfidence: 'alias',
    });
    expect(resolveCitationFromText('section 49(2) (the rule) of the Privacy Act', titles)).toMatchObject({
      citation: { section: '49(2)' },
    });
  });

  it('does not borrow a nested marker from a later mention', () => {
    expect(resolveCitationFromText(
      'section 49(2) (the rule) of the Privacy Act. Later, subsection 49(2)(a) says more.',
      titles,
    )).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)' },
      actConfidence: 'exact',
    });
    expect(resolveCitationFromText(
      'section 49(2) (the rule) of the Privacy Act. Later, section 49(2)(a) says more.',
      titles,
    )).toBeNull();
  });

  it('does not borrow a nested marker from an earlier subsection mention', () => {
    expect(resolveCitationFromText(
      'Subsection 49(2)(a) is earlier. section 49(2) of the Privacy Act says more.',
      titles,
    )).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)' },
      actConfidence: 'exact',
    });
  });

  it('resolves a single bare section label', () => {
    expect(resolveCitationFromText('49 of the Privacy Act', titles)).toMatchObject({
      citation: { act: 'Privacy Act', section: '49' },
      actConfidence: 'exact',
    });
  });

  it.each([
    'section 5 of the Labour Code and section 210 of the Canadian Human Rights Act',
    'section 5 of the Privacy Act and Canadian Human Rights Act',
    'section 5 and section 210 of the Labour Code',
    'Sections 5 and 7 of the Canadian Human Rights Act',
    'Sections 5.1 and 7 of the Canadian Human Rights Act',
    '5 and 7 of the Privacy Act',
    '5, 7 in the Privacy Act',
    '5 & 7 of the Privacy Act',
    'Section 5 of the Act and section 7 of the Act',
  ])('refuses ambiguous Act or section references: %s', (text) => {
    expect(resolveCitationFromText(text, titles)).toBeNull();
  });

  it('resolves the curated Labour Code shorthand despite an earlier partial decoy', () => {
    expect(parseCitation('section 210 of the Labour Code', [...titles])).toMatchObject({
      citation: { act: decoy, section: '210' },
      actConfidence: 'partial',
    });
    expect(resolveCitationFromText('section 210 of the Labour Code', titles)).toMatchObject({
      citation: { act: 'Canada Labour Code', section: '210' },
      actConfidence: 'alias',
    });
  });

  it('resolves the Human Rights Act alias', () => {
    expect(resolveCitationFromText('section 5 of the Human Rights Act', titles)).toMatchObject({
      citation: { act: 'Canadian Human Rights Act', section: '5' },
      actConfidence: 'alias',
    });
  });

  it.each([
    'section 5 of the Ontario Human Rights Act',
    'section 210 of the Quebec Labour Code',
    'section 5 of the Nova Scotia Human Rights Act',
    'section 210 of the B.C. Labour Code',
    'section 5 of the Ont. Human Rights Act',
    'section 210 of the Que. Labour Code',
    `${'Ontario context '.repeat(8)}section 210 of the Labour Code`,
  ])('refuses a federal alias when the citation names a province: %s', (text) => {
    expect(resolveCitationFromText(text, titles)).toBeNull();
  });

  it('refuses a question containing multiple distinct aliases', () => {
    expect(resolveCitationFromText(
      'section 5 of the Labour Code and section 210 of the Human Rights Act',
      titles,
    )).toBeNull();
  });

  it('resolves the French Labour Code alias', () => {
    expect(resolveCitationFromText('Que dit la section 210 du code du travail?', titles)).toMatchObject({
      citation: { act: 'Code canadien du travail', section: '210' },
      actConfidence: 'alias',
    });
  });

  it('does not return the vendored partial title for Employment Standards Act', () => {
    const text = 'What does section 210 of the Employment Standards Act say?';
    expect(parseCitation(text, [...titles])).toMatchObject({
      citation: { act: decoy },
      actConfidence: 'partial',
    });
    expect(resolveCitationFromText(text, titles)).toBeNull();
  });

  it('does not guess an instrument for Tax Act', () => {
    expect(resolveCitationFromText('What does section 210 of the Tax Act say?', titles)).toBeNull();
  });
});

describe('production-scale title list', () => {
  // The 5,198 distinct instrument titles from the 2026-11-16 local corpus export.
  // This is the list that made the vendored partial match choose a long Order.
  it('resolves the Labour Code shorthand without selecting the production decoy', () => {
    expect(productionTitles).toHaveLength(5198);
    const text = 'What does section 210 of the Labour Code say?';
    expect(parseCitation(text, productionTitles)).toMatchObject({
      citation: { act: expect.not.stringMatching(/^Canada Labour Code$/) },
      actConfidence: 'partial',
    });
    expect(resolveCitationFromText(text, productionTitles)).toMatchObject({
      citation: { act: 'Canada Labour Code', section: '210' },
      actConfidence: 'alias',
    });
    expect(resolveCitationFromText(
      'What does section 8 of the Employment Standards Act say?',
      productionTitles,
    )).toBeNull();
  });
});

describe('provision section normalization', () => {
  it.each([
    [' 49(2) ', '49'],
    ['320.14(1)(a)', '320.14'],
    ['49(2)(a)', '49'],
    ['Preamble (a)', 'Preamble (a)'],
    ['Schedule 1(2)', 'Schedule 1(2)'],
    ['Schedule 1', 'Schedule 1'],
  ])('normalizes %s to %s only when it is a numeric section with markers', (section, expected) => {
    expect(normalizeProvisionSection(section)).toBe(expected);
  });
});
