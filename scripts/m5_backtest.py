"""Test the existing fixed-origin weekly engine on M5 units, keeping holdout sealed."""
import csv
import hashlib
import json
import sys
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'app'))
import engine

source = root / 'data' / 'm5'
sales_path = source / 'sales_train_evaluation.csv'
calendar_path = source / 'calendar.csv'
output = root / 'data' / 'm5-results'
output.mkdir(parents=True, exist_ok=True)
expected = {'sales_train_evaluation.csv': 'b806dfc9f30a745102b708c09951f6aa',
            'calendar.csv': '3ffeab2991b0c8e861d008b39ea4c95c'}
for name, digest in expected.items():
    with (source / name).open('rb') as file:
        actual = hashlib.file_digest(file, 'md5').hexdigest()
    if actual != digest:
        raise ValueError(f'{name} does not match the Zenodo checksum: {actual}')
    print('Verified checksum', name, flush=True)

with calendar_path.open(newline='', encoding='utf-8-sig') as file:
    calendar = {row['d']: date.fromisoformat(row['date']) for row in csv.DictReader(file)}
with sales_path.open(newline='', encoding='utf-8-sig') as file:
    reader = csv.reader(file)
    header = next(reader)
    if header[:6] != ['id', 'item_id', 'dept_id', 'cat_id', 'store_id', 'state_id']:
        raise ValueError('Unexpected M5 sales columns')
    dates = [calendar[day] for day in header[6:]]
    if len(dates) != 1941 or any(dates[i] != dates[0] + timedelta(days=i) for i in range(len(dates))):
        raise ValueError('Expected 1,941 continuous daily observations')
    last = dates[-1] - timedelta(days=(dates[-1].weekday() - 4) % 7)
    origin = last - 10 * engine.WEEK
    first = dates[0] + timedelta(days=(4 - dates[0].weekday()) % 7)
    print(f'Last full Friday {last}; fixed origin {origin}', flush=True)
    engine.FIRST, engine.ORIGIN, engine.LAST = first, origin, last
    engine.ANNOUNCED = {}
    split_index = (origin - dates[0]).days + 1
    last_index = (last - dates[0]).days + 1
    if split_index % 7 or last_index % 7:
        raise ValueError('Unexpected weekly alignment')
    development = defaultdict(lambda: [0] * (split_index // 7))
    sealed = defaultdict(lambda: [0] * 10)
    stores, departments, ids = {}, {}, set()
    for count, row in enumerate(reader, 1):
        if len(row) != len(header) or row[0] in ids:
            raise ValueError(f'Invalid or duplicate series on row {count + 1}')
        ids.add(row[0])
        store = stores.setdefault(row[4], len(stores) + 1)
        dept = departments.setdefault(row[2], len(departments) + 1)
        key = (store, dept)
        values = [int(value) for value in row[6:last_index + 6]]
        if any(value < 0 for value in values):
            raise ValueError('Unexpected negative unit quantity')
        for offset in range(0, split_index, 7):
            development[key][offset // 7] += sum(values[offset:offset + 7])
        for offset in range(split_index, last_index, 7):
            sealed[key][(offset - split_index) // 7] += sum(values[offset:offset + 7])
        if count % 5000 == 0:
            print('Validated series', count, flush=True)
    if count != 30490 or len(stores) != 10 or len(departments) != 7:
        raise ValueError(f'Unexpected dataset coverage: {count}, {len(stores)}, {len(departments)}')

dataset = source / 'prepared'
if dataset.exists():
    raise ValueError('A prepared dataset already exists; preserve it and inspect it before rerunning.')
(dataset / 'development').mkdir(parents=True)
(dataset / 'sealed').mkdir()
def records(groups, first_week):
    for (store, dept), values in sorted(groups.items()):
        for index, value in enumerate(values):
            yield store, dept, (first_week + index * engine.WEEK).isoformat(), value * 100

dev_hash = engine.write_sales(dataset / 'development' / 'sales.csv.gz', records(development, first))
holdout_hash = engine.write_sales(dataset / 'sealed' / 'sales.csv.gz', records(sealed, origin + engine.WEEK))
del sealed, development
manifest = {'development_hash': dev_hash, 'holdout_hash': holdout_hash}
engine.atomic_json(dataset / 'manifest.json', manifest)
print('Starting development-only model selection', flush=True)
run = engine.train(dataset, lambda message: print(message, flush=True))
print('Frozen prediction checksums:', run['prediction_hashes'], flush=True)
print('Evaluating sealed actuals', flush=True)
evaluation = engine.evaluate(dataset, lambda message: print(message, flush=True))
record = {'source': 'https://zenodo.org/records/10203108', 'files_md5': expected,
          'units': 'items sold', 'last_full_week': str(last), 'excluded_trailing_days': len(dates) - last_index,
          'origin': str(origin), 'first_week': str(first), 'series': count,
          'stores': stores, 'departments': departments, 'run': run, 'evaluation': evaluation}
engine.atomic_json(output / 'results.json', record)
print('Results saved', output / 'results.json', flush=True)
