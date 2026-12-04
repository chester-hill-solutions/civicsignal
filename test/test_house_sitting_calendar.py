"""Fail-closed checks for the official annual House calendar refresh."""
from calendar import monthrange
from datetime import date
from hashlib import sha256
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'build-house-sitting-calendar.py'
SPEC = importlib.util.spec_from_file_location('house_sitting_calendar', SCRIPT)
calendar = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(calendar)
YEAR = 2026
SITTING = '2026-12-07'
TABLING = '2026-12-16'


def edition(language):
    visual = []
    accessible = []
    labels = {value: key for key, value in reversed(tuple(calendar.LABELS[language].items()))}
    for month, name in enumerate(calendar.MONTHS[language], 1):
        cells = ['<td></td>'] * ((date(YEAR, month, 1).weekday() + 1) % 7)
        listed = []
        for number in range(1, monthrange(YEAR, month)[1] + 1):
            day = date(YEAR, month, number)
            classes = ''
            if day.isoformat() in (SITTING, TABLING):
                sitting = day.isoformat() == SITTING
                kind = 'sitting' if sitting else 'tabling'
                classes = f' class="{day.isoformat()} chamber-meeting"' if sitting else ' class="adjournment-tabling"'
                weekday = calendar.WEEKDAYS[language][day.weekday()]
                listed.append(f'<ul aria-label="{labels[kind]}"><li>{weekday}, {name} {number}</li></ul>')
            cells.append(f'<td{classes}>{number}</td>')
        visual.append(f'<table class="chamber-calendar" data-month="{month}"><tr>{"".join(cells)}</tr></table>')
        accessible.append(f'<li>For {name} {YEAR}:{"".join(listed)}</li>')
    count = 'Sitting days (1 in total)' if language == 'en' else 'Jours de séance (1 en tout)'
    return f'<div class="calendarAria visually-hidden"><ul>{"".join(accessible)}</ul></div>{"".join(visual)}<dd>{count}</dd>'


class HouseSittingCalendarTests(unittest.TestCase):
    def read_edition(self, html, language='en'):
        with TemporaryDirectory() as directory:
            source = Path(directory) / f'{language}-{YEAR}.html'
            source.write_text(html, encoding='utf-8')
            return calendar.read_edition(source, YEAR, language)

    def test_both_edition_formats_match_exact_dates_and_raw_hash(self):
        expected = {'sitting': {SITTING}, 'tabling': {TABLING}}
        for language in ('en', 'fr'):
            with self.subTest(language=language):
                html = edition(language)
                self.assertEqual(self.read_edition(html, language), (expected, sha256(html.encode()).hexdigest()))

    def test_missing_month_and_grid_cells_fail(self):
        html = edition('en')
        with self.assertRaisesRegex(ValueError, 'twelve ordered month'):
            self.read_edition(html.replace('data-month="6"', 'data-month="7"'))
        with self.assertRaisesRegex(ValueError, 'missing or repeated dates'):
            self.read_edition(html.replace('<td>31</td></tr></table>', '</tr></table>', 1))

    def test_count_and_accessible_classification_must_match_grid(self):
        html = edition('en')
        with self.assertRaisesRegex(ValueError, 'evidence disagrees'):
            self.read_edition(html.replace('1 in total', '2 in total'))
        with self.assertRaisesRegex(ValueError, 'evidence disagrees'):
            self.read_edition(html.replace('aria-label="Sitting days:"', 'aria-label="Adjournment tabling days:"'))

    def test_wrong_year_and_unrecognized_date_class_fail(self):
        html = edition('en')
        with self.assertRaisesRegex(ValueError, 'wrong year'):
            self.read_edition(html.replace('For December 2026:', 'For December 2027:'))
        with self.assertRaisesRegex(ValueError, 'Unrecognized date classification'):
            self.read_edition(html.replace('chamber-meeting', 'another-kind'))


if __name__ == '__main__':
    unittest.main()
