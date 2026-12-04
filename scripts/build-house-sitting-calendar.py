#!/usr/bin/env python3
"""Build the bundled House schedule from checked public annual HTML editions.

Save the unmodified English and French annual pages in one directory as
en-YYYY.html and fr-YYYY.html, using these exact official endpoints:
  https://www.ourcommons.ca/en/sitting-calendar/YYYY
  https://www.noscommunes.ca/fr/calendrier-des-seances/YYYY
Use the UTC time the last successful edition was fetched as --verified-at.
Write stdout to a temporary file, review the calendar and provenance diff,
then replace src/web/house-sitting-calendar.json. No publisher HTML is bundled.
"""

import argparse
from calendar import monthrange
from datetime import date, datetime
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re


MONTHS = {
    'en': 'January February March April May June July August September October November December'.split(),
    'fr': 'Janvier Février Mars Avril Mai Juin Juillet Août Septembre Octobre Novembre Décembre'.split(),
}
LABELS = {
    'en': {
        'Adjournment tabling days:': 'tabling',
        'Sitting days:': 'sitting',
        'Sitting days with possible extension of sitting hours:': 'sitting',
    },
    'fr': {
        'Jour de dépôt pendant une période d’ajournement': 'tabling',
        'Les jours de séance:': 'sitting',
        'Les jours de séance avec possibilité de prolongation des heures de séance:': 'sitting',
    },
}
WEEKDAYS = {
    'en': 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(),
    'fr': 'lundi mardi mercredi jeudi vendredi samedi dimanche'.split(),
}
COUNT = { 'en': r'Sitting days \((\d+) in total\)', 'fr': r'Jours de séance \((\d+) en tout\)' }


def visual_dates(html: str, year: int):
    tables = re.findall(r'<table class="chamber-calendar\b[^"]*" data-month="(\d{1,2})"[^>]*>(.*?)</table>', html, re.S)
    if [int(month) for month, _ in tables] != list(range(1, 13)):
        raise ValueError('House calendar does not contain twelve ordered month tables')
    groups = {'sitting': set(), 'tabling': set()}
    for raw_month, table in tables:
        month = int(raw_month)
        numbers = []
        for index, (attrs, cell) in enumerate(re.findall(r'<td\b([^>]*)>(.*?)</td>', table, re.S)):
            content = unescape(cell).strip()
            if not content:
                continue
            match = re.fullmatch(r'(\d{1,2})\s*\*?', content)
            if match is None:
                raise ValueError(f'Unrecognized day cell in House calendar month {month}')
            number = int(match[1])
            day = date(year, month, number)
            if index % 7 != (day.weekday() + 1) % 7:
                raise ValueError(f'Wrong weekday column in House calendar for {day}')
            numbers.append(number)
            classes = re.search(r'\bclass="([^"]*)"', attrs)
            if not classes:
                continue
            tokens = set(classes[1].split())
            if tokens == {'chamber-meeting', day.isoformat()}:
                groups['sitting'].add(day.isoformat())
            elif tokens == {'adjournment-tabling'}:
                groups['tabling'].add(day.isoformat())
            else:
                raise ValueError(f'Unrecognized date classification in House calendar for {day}')
        if numbers != list(range(1, monthrange(year, month)[1] + 1)):
            raise ValueError(f'House calendar month {month} has missing or repeated dates')
    return groups


def accessible_dates(html: str, year: int, language: str):
    sections = re.findall(r'<div class="calendarAria visually-hidden">(.*?)</div>', html, re.S)
    if len(sections) != 1:
        raise ValueError('Expected exactly one accessible House calendar')
    months = re.split(r'<li>\s*For ([^<\r\n]+?) (\d{4}):', sections[0])
    month_names = MONTHS[language]
    if len(months) != 37 or [unescape(name) for name in months[1::3]] != month_names or set(months[2::3]) != {str(year)}:
        raise ValueError('Accessible House calendar has incomplete months or the wrong year')
    groups = {'sitting': set(), 'tabling': set()}
    all_dates = set()
    for month, content in enumerate(months[3::3], 1):
        for label, entries in re.findall(r'<ul\b[^>]*aria-label="([^"]+)"[^>]*>(.*?)</ul>', content, re.S):
            group = LABELS[language].get(unescape(label))
            if group is None:
                raise ValueError(f'Unrecognized accessible House calendar label for {language}, month {month}')
            for entry in re.findall(r'<li>([^<]+)</li>', entries):
                match = re.fullmatch(r'([^,]+), (\S+) (\d{1,2})', unescape(entry).strip())
                if match is None:
                    raise ValueError(f'Unrecognized accessible House calendar day for {language}, month {month}')
                day = date(year, month, int(match[3]))
                if match[1] != WEEKDAYS[language][day.weekday()] or match[2] != month_names[month - 1] or day in all_dates:
                    raise ValueError(f'Accessible House calendar date disagrees or repeats for {day}')
                all_dates.add(day)
                groups[group].add(day.isoformat())
    return groups


def read_edition(path: Path, year: int, language: str):
    with path.open('rb') as source:
        raw = source.read(750_001)
    if len(raw) > 750_000:
        raise ValueError(f'House calendar edition too large: {path.name}')
    html = raw.decode('utf-8')
    visual = visual_dates(html, year)
    accessible = accessible_dates(html, year, language)
    count = re.findall(COUNT[language], html)
    if visual != accessible or len(count) != 1 or int(count[0]) != len(visual['sitting']):
        raise ValueError(f'House calendar evidence disagrees across the grid, accessible list, or count: {path.name}')
    return visual, sha256(raw).hexdigest()


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument('directory', type=Path)
    cli.add_argument('years', type=int, nargs='+')
    cli.add_argument('--verified-at', required=True)
    options = cli.parse_args()
    try:
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z', options.verified_at):
            raise ValueError('Use exact UTC YYYY-MM-DDTHH:MM:SSZ for --verified-at')
        datetime.strptime(options.verified_at, '%Y-%m-%dT%H:%M:%SZ')
        calendars = []
        for year in sorted(set(options.years)):
            if not 1900 <= year <= 2100:
                raise ValueError(f'Unsupported House calendar year: {year}')
            english, en_hash = read_edition(options.directory / f'en-{year}.html', year, 'en')
            french, fr_hash = read_edition(options.directory / f'fr-{year}.html', year, 'fr')
            if english != french:
                raise ValueError(f'English and French House calendars disagree for {year}')
            calendars.append({'year': year, 'verifiedAt': options.verified_at, 'sha256': {'en': en_hash, 'fr': fr_hash},
                              'sitting': sorted(english['sitting']), 'tabling': sorted(english['tabling'])})
        print(json.dumps(calendars, indent=2))
    except (OSError, ValueError) as error:
        cli.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
