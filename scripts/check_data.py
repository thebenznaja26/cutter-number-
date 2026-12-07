#!/usr/bin/env python3
"""
ตรวจไฟล์ตารางเลขคัตเตอร์ (thai_cutter.json, sanborn_cutter.json)

ข้อผิดพลาดร้ายแรง (ล้มทันที):
  - JSON เสีย / ไม่ใช่ object / ชื่อว่าง / ค่าไม่ใช่ข้อความ
  - ชื่อซ้ำกันภายในไฟล์เดียว (JSON จะเก็บไว้แค่ตัวสุดท้าย) แบบที่เลขต่างกัน ถือเป็นปัญหาตรวจสอบด้านล่าง

ปัญหาที่ต้องตรวจสอบ (เทียบกับรายการที่รู้แล้วใน scripts/known_data_issues.txt):
  format      เลขไม่อยู่ในรูปแบบ (ไทย: ก123, Sanborn: A 12 / A 123)
  letter      อักษรของเลขไม่ตรงกับอักษรแรกของชื่อ
  order       เลขน้อยกว่ารายการก่อนหน้า (เทียบแบบทศนิยมตามหลัก Cutter)
  dup-name    ชื่อเดียวกันแต่เลขต่างกัน
  dup-number  เลขเดียวกันใช้กับหลายชื่อ

จะล้ม (exit 1) เมื่อมีปัญหาใหม่ที่ไม่อยู่ในรายการที่รู้แล้ว
ถ้าแก้ข้อมูลแล้วปัญหาเก่าหายไป จะแจ้งให้รัน --update-baseline

การใช้งาน:
  python3 scripts/check_data.py                    ตรวจ
  python3 scripts/check_data.py --update-baseline  บันทึกปัญหาปัจจุบันเป็นรายการที่รู้แล้ว
  python3 scripts/check_data.py --csv report.csv   ออกรายงาน CSV (เปิดด้วย Excel ได้)
"""
import argparse
import collections
import csv
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASELINE = os.path.join(ROOT, 'scripts', 'known_data_issues.txt')

FILES = {
    'thai_cutter.json': {
        'format': re.compile(r'^[ก-ฮ]\d{3}$'),
        'kind': 'thai',
    },
    'sanborn_cutter.json': {
        'format': re.compile(r'^[A-Z] ?\d{1,3}$'),
        'kind': 'latin',
    },
}

THAI_LEADING = set('เแโใไ')
# พยัญชนะเลิกใช้ที่จัดเรียงรวมกับตัวอื่น
THAI_EQUIV = {'ฃ': 'ข', 'ฅ': 'ค'}

KIND_LABEL = {
    'format': 'เลขไม่อยู่ในรูปแบบ',
    'letter': 'ชื่อขึ้นต้นไม่ตรงกับอักษรของเลข',
    'order': 'เลขย้อนลำดับ',
    'dup-name': 'ชื่อซ้ำแต่เลขต่างกัน',
    'dup-number': 'เลขซ้ำแต่ชื่อต่างกัน',
}


def first_letter(name, kind):
    for ch in name:
        if kind == 'thai':
            if ch in THAI_LEADING:
                continue
            if 'ก' <= ch <= 'ฮ':
                return THAI_EQUIV.get(ch, ch)
        elif ch.isalpha():
            return ch.upper()
    return None


def decimal_value(cutter):
    """เลข Cutter เทียบแบบทศนิยม: S 48 อยู่หลัง S 311 (0.48 > 0.311)"""
    digits = re.sub(r'\D', '', cutter)
    return float('0.' + digits) if digits else None


def load_pairs(path):
    """อ่าน JSON โดยเก็บชื่อซ้ำไว้ครบ (json.load ปกติจะทิ้งตัวก่อนหน้า)"""
    with open(path, encoding='utf-8') as f:
        text = f.read()
    pairs = json.loads(text, object_pairs_hook=lambda p: p)
    if not isinstance(pairs, list):
        raise ValueError('ข้อมูลต้องเป็น JSON object {"ชื่อ": "เลข", ...}')
    # หาเลขบรรทัดของแต่ละรายการ (ไว้ใช้ในรายงาน)
    lines = {}
    for ln, line in enumerate(text.split('\n'), 1):
        m = re.match(r'\s*("(?:[^"\\]|\\.)*")\s*:', line)
        if m:
            lines.setdefault(json.loads(m.group(1)), []).append(ln)
    return pairs, lines


def check_file(fname, spec):
    path = os.path.join(ROOT, fname)
    fatal, issues = [], []
    try:
        pairs, lines = load_pairs(path)
    except (OSError, ValueError) as e:
        return [f'{fname}: อ่านไฟล์ไม่ได้ — {e}'], []

    line_iter = {k: iter(v) for k, v in lines.items()}

    def line_of(name):
        return next(line_iter.get(name, iter([])), '')

    kind = spec['kind']
    rows = []
    for name, value in pairs:
        if not isinstance(name, str) or not name.strip():
            fatal.append(f'{fname}: มีชื่อว่าง')
            continue
        if not isinstance(value, str):
            fatal.append(f'{fname}: ค่าของ "{name}" ไม่ใช่ข้อความ')
            continue
        rows.append((name, value, line_of(name)))

    def add(kind_, i, note):
        name, value, line = rows[i]
        prev = f'{rows[i - 1][0]} {rows[i - 1][1]}' if i > 0 else ''
        nxt = f'{rows[i + 1][0]} {rows[i + 1][1]}' if i + 1 < len(rows) else ''
        issues.append({
            'id': f'{fname}|{kind_}|{name}|{value}',
            'file': fname, 'kind': kind_, 'line': line, 'name': name, 'value': value,
            'prev': prev, 'next': nxt, 'note': note,
        })

    fmt = spec['format']
    for i, (name, value, _) in enumerate(rows):
        if not fmt.match(value):
            add('format', i, 'รูปแบบเลขไม่ถูกต้อง')
            continue
        letter = first_letter(name, kind)
        if letter and letter != value[0]:
            add('letter', i, f'อยู่ในหมวด {value[0]} แต่ชื่อขึ้นต้นด้วย {letter} — ชื่อหรือเลขอาจพิมพ์ผิด')
        if i > 0:
            pv = rows[i - 1][1]
            if fmt.match(pv) and pv[0] == value[0] and decimal_value(pv) > decimal_value(value):
                add('order', i, f'เลขน้อยกว่ารายการก่อนหน้า ({pv})')

    by_name = collections.defaultdict(list)
    by_value = collections.defaultdict(list)
    for i, (name, value, _) in enumerate(rows):
        by_name[name].append(i)
        by_value[re.sub(r'\s+', '', value)].append(i)

    for name, idx in by_name.items():
        values = sorted({rows[i][1] for i in idx})
        if len(values) > 1:
            for i in idx:
                add('dup-name', i, 'ชื่อเดียวกันมีหลายเลข: ' + ', '.join(values))

    for value, idx in by_value.items():
        names = sorted({rows[i][0] for i in idx})
        if len(names) > 1:
            for i in idx:
                add('dup-number', i, 'เลขเดียวกันใช้กับ: ' + ', '.join(names))

    return fatal, issues


def main():
    ap = argparse.ArgumentParser(description='ตรวจไฟล์ตารางเลขคัตเตอร์')
    ap.add_argument('--update-baseline', action='store_true', help='บันทึกปัญหาปัจจุบันเป็นรายการที่รู้แล้ว')
    ap.add_argument('--csv', metavar='PATH', help='ออกรายงานปัญหาทั้งหมดเป็น CSV')
    args = ap.parse_args()

    fatal, issues = [], []
    for fname, spec in FILES.items():
        f, i = check_file(fname, spec)
        fatal += f
        issues += i

    gha = os.environ.get('GITHUB_ACTIONS') == 'true'

    if fatal:
        for msg in fatal:
            print(f'::error::{msg}' if gha else f'❌ {msg}')
        sys.exit(1)

    if args.csv:
        with open(args.csv, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f)
            w.writerow(['ไฟล์', 'ประเภท', 'บรรทัด', 'ชื่อ', 'เลข', 'รายการก่อนหน้า', 'รายการถัดไป', 'หมายเหตุ'])
            for it in sorted(issues, key=lambda x: (x['file'], x['kind'], x['line'] or 0)):
                w.writerow([it['file'], KIND_LABEL[it['kind']], it['line'], it['name'], it['value'],
                            it['prev'], it['next'], it['note']])
        print(f'เขียนรายงาน {len(issues)} รายการไปที่ {args.csv}')

    current = {it['id'] for it in issues}
    if args.update_baseline:
        with open(BASELINE, 'w', encoding='utf-8') as f:
            f.write('# ปัญหาในข้อมูลที่รู้แล้วและรอตรวจกับตารางต้นฉบับ (สร้างโดย scripts/check_data.py --update-baseline)\n')
            f.write('# ไฟล์|ประเภท|ชื่อ|เลข\n')
            for line in sorted(current):
                f.write(line + '\n')
        print(f'บันทึกปัญหาที่รู้แล้ว {len(current)} รายการ')
        return

    known = set()
    if os.path.exists(BASELINE):
        with open(BASELINE, encoding='utf-8') as f:
            known = {ln.rstrip('\n') for ln in f if ln.strip() and not ln.startswith('#')}

    new = [it for it in issues if it['id'] not in known]
    fixed = known - current

    counts = collections.Counter(it['kind'] for it in issues)
    print('สรุปปัญหาในข้อมูล (รวมที่รู้แล้ว):')
    for k, label in KIND_LABEL.items():
        print(f'  {label}: {counts.get(k, 0)}')

    if fixed:
        print(f'\n✅ ปัญหาเดิมหายไป {len(fixed)} รายการ (แก้แล้ว) — รัน --update-baseline เพื่ออัปเดตรายการ')

    if new:
        print(f'\n❌ พบปัญหาใหม่ {len(new)} รายการ:')
        for it in new:
            msg = f'{it["file"]} บรรทัด {it["line"]}: [{KIND_LABEL[it["kind"]]}] "{it["name"]}": "{it["value"]}" — {it["note"]}'
            if gha:
                print(f'::error file={it["file"]},line={it["line"]}::{msg}')
            else:
                print('  ' + msg)
        print('\nถ้าตรวจกับตารางต้นฉบับแล้วว่าถูกต้อง ให้รัน: python3 scripts/check_data.py --update-baseline')
        sys.exit(1)

    print('\n✅ ไม่มีปัญหาใหม่')


if __name__ == '__main__':
    main()
