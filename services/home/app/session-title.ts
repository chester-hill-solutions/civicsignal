import { createElement, type ReactNode } from 'react';
import type { AppLanguage } from './language-path';

/**
 * A title taken from source data on a localized page.
 *
 * The session title in the ParlVu index and the capture store is English. On a
 * French page it is marked with its own `lang` so assistive technology switches
 * voice instead of reading English with French pronunciation. Nothing is
 * translated here: the source title is rendered unchanged, and no French title
 * is invented.
 */
export function sourceTitle(title: string | null, language: AppLanguage, fallback: string): ReactNode {
  if (title === null) return fallback;
  return language === 'fr' ? createElement('span', { lang: 'en' }, title) : title;
}
