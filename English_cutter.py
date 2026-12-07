import re
import unicodedata

# ตารางตัวเลข LC Cutter (Library of Congress Cutter Table)
# อ้างอิง: https://www.loc.gov/aba/pcc/053/table.html
# แต่ละคู่คือ (อักษรที่ต้องน้อยกว่า, ตัวเลข) ถ้าไม่เข้าเงื่อนไขใดเลยได้ '9'
VOWEL = [('d', '2'), ('l', '3'), ('n', '4'), ('p', '5'), ('r', '6'), ('s', '7'), ('u', '8')]
S = [('c', '2'), ('e', '3'), ('h', '4'), ('m', '5'), ('t', '6'), ('u', '7'), ('w', '8')]
QU = [('e', '3'), ('i', '4'), ('o', '5'), ('r', '6'), ('t', '7'), ('y', '8')]
CONSONANT = [('e', '3'), ('i', '4'), ('o', '5'), ('r', '6'), ('u', '7'), ('y', '8')]
EXPANSION = [('e', '3'), ('i', '4'), ('m', '5'), ('p', '6'), ('t', '7'), ('w', '8')]


def _pick(table, c):
    for limit, num in table:
        if c < limit:
            return num
    return '9'


def _strip_diacritics(s):
    """ตัดเครื่องหมายเสียง เช่น é → e, ü → u"""
    return ''.join(ch for ch in unicodedata.normalize('NFD', s) if not unicodedata.combining(ch))


def get_lc_cutter(name, digits=3):
    """
    คำนวณ LC Cutter ให้ผลเหมือน script.js ทุกประการ
    - ข้ามคำนำหน้า A, An, The
    - ใช้เฉพาะตัวอักษร a-z (ข้ามช่องว่าง เครื่องหมาย เช่น O'Neil → oneil)
    - ผลลัพธ์ = อักษร 1 ตัว + ตัวเลขไม่เกิน `digits` หลัก
    """
    if not name:
        return ""

    name = re.sub(r'^(a|an|the)\s+', '', name.strip(), flags=re.IGNORECASE)
    letters = re.sub(r'[^a-z]', '', _strip_diacritics(name).lower())
    if not letters:
        return ""

    first = letters[0]
    cutter = first.upper()
    second = letters[1] if len(letters) > 1 else ''

    if first in 'aeiou':
        cutter += _pick(VOWEL, second)
        rest = letters[2:]
    elif first == 's':
        cutter += _pick(S, second)
        rest = letters[2:]
    elif first == 'q':
        if second == 'u':
            third = letters[2] if len(letters) > 2 else ''
            cutter += _pick(QU, third)
            rest = letters[3:]
        else:
            cutter += '2'
            rest = letters[2:]
    else:
        cutter += _pick(CONSONANT, second)
        rest = letters[2:]

    for ch in rest:
        cutter += _pick(EXPANSION, ch)

    return cutter[:digits + 1]


if __name__ == "__main__":
    for n in ["The United States", "A Boy", "An Apple", "Smith", "Queen", "Juarez", "O'Neil", "Müller"]:
        print(f"{n:<20} | LC Cutter: {get_lc_cutter(n)}")
