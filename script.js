'use strict';

/* ==========================================================
   ระบบเลขคัตเตอร์ – ค้นหาเลขผู้แต่ง (ไทย / Sanborn / LC)
   ไม่ใช้ไลบรารีภายนอก
   ========================================================== */

const MSG = {
    initial: '- รอการค้นหา -',
    notFound: 'ไม่พบข้อมูล',
    loadError: 'เกิดข้อผิดพลาดในการโหลดข้อมูล',
    needThai: 'กรุณาพิมพ์ชื่อเป็นภาษาไทย',
    needLatin: 'กรุณาพิมพ์ชื่อเป็นภาษาอังกฤษ',
};

const PLACEHOLDER = {
    thai: 'เช่น นิภา, มงคล, สุชาติ...',
    sanborn: 'เช่น Abbott, Smith, McDonald...',
    english: 'เช่น Adams, Queen, The United States...',
};

// ---------- การทำให้ข้อความเป็นรูปแบบเดียวกัน ----------

const ZERO_WIDTH = /[​-‍﻿]/g;

function cleanSpaces(s) {
    return s.replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim();
}

/** ตัดเครื่องหมายเสียงของอักษรละติน เช่น é → e, ü → u */
function stripLatinDiacritics(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}

/** ตัดวรรณยุกต์และไม้ทัณฑฆาต ใช้ตรวจว่าเป็นชื่อสะกดต่างกันหรือไม่ */
function stripThaiMarks(s) {
    return s.replace(/[็-๎]/g, '');
}

function normalizeThai(s) {
    return cleanSpaces(s);
}

/** Sanborn: ตัดเครื่องหมายเสียง, ตัด ' และ ’ (O'Brien → OBrien), Mc → Mac */
function normalizeLatin(s) {
    return cleanSpaces(stripLatinDiacritics(s))
        .replace(/['’‘`]/g, '')
        .replace(/^M[cC](?=[A-Za-z])/, 'Mac')
        .replace(/^m[cC](?=[A-Za-z])/, 'mac');
}

const isThaiText = (s) => /^[฀-๿]/.test(s);
const isLatinText = (s) => /^[A-Za-z]/.test(s);

// ---------- ตัวเปรียบเทียบ (สร้างครั้งเดียว ใช้ซ้ำ) ----------

const thaiCollator = new Intl.Collator('th');
const enCollator = new Intl.Collator('en', { sensitivity: 'base' });

/** เทียบทีละคำ (word-by-word) ให้ "กมล ชโนวรรณ" มาก่อน "กมลกิจ" ตามตาราง */
function wordByWord(collator) {
    return (a, b) => {
        const A = a.split(' ');
        const B = b.split(' ');
        const n = Math.min(A.length, B.length);
        for (let i = 0; i < n; i++) {
            const r = collator.compare(A[i], B[i]);
            if (r !== 0) return r;
        }
        return A.length - B.length;
    };
}

const thaiCompare = wordByWord(thaiCollator);
const enCompare = (a, b) => enCollator.compare(a, b);

// ---------- การสร้างดัชนีจากไฟล์ตาราง ----------

/**
 * แยกชื่อที่มีจุลภาค:
 *   - "กสิน, กสินธุ์" = ชื่อสะกดต่างกัน → ใช้เป็นชื่อเรียกอื่น (ค้นตรงตัวได้)
 *   - "การข้าว, กรม" / "คัสชินส์, มาร์กาเร็ต" = ชื่อหน่วยงาน/นามสกุล → ไม่แยก
 * ส่วนแรกเป็นคีย์สำหรับเรียงลำดับเสมอ
 */
function splitThaiKey(rawKey) {
    const parts = rawKey.split(',').map(cleanSpaces).filter(Boolean);
    const primary = parts[0] || cleanSpaces(rawKey);
    const aliases = [];
    if (parts.length > 1 && !/[\s.]/.test(primary)) {
        const p0 = stripThaiMarks(primary);
        for (const part of parts.slice(1)) {
            if (/[\s.]/.test(part)) continue;
            const pi = stripThaiMarks(part);
            let common = 0;
            while (common < p0.length && common < pi.length && p0[common] === pi[common]) common++;
            // ต้องขึ้นต้นเหมือนกันเกือบทั้งคำ (ต่างกันไม่เกิน 2 ตัวอักษรท้าย)
            if (common >= 2 && common >= Math.min(p0.length, pi.length) - 2) aliases.push(part);
        }
    }
    return { primary, aliases };
}

/**
 * ลำดับย่อยที่ยาวที่สุดที่เรียงถูกต้อง (Longest Non-decreasing Subsequence)
 * ใช้เป็น "หมุด" สำหรับ binary search เพื่อไม่ให้รายการที่พิมพ์ผิดตำแหน่งในตาราง
 * ทำให้การค้นหาหลงไปไกล
 */
function longestSortedSubsequence(keys, cmp) {
    const n = keys.length;
    const tails = [];
    const parent = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
        let lo = 0, hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cmp(keys[tails[mid]], keys[i]) <= 0) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) parent[i] = tails[lo - 1];
        tails[lo] = i;
    }
    const result = new Array(tails.length);
    for (let k = tails.length - 1, i = tails[tails.length - 1]; k >= 0; k--, i = parent[i]) {
        result[k] = i;
    }
    return result;
}

function buildIndex(data, type) {
    const isThai = type === 'thai';
    const cmp = isThai ? thaiCompare : enCompare;
    const fold = isThai ? normalizeThai : (s) => normalizeLatin(s).toLowerCase();

    // คงลำดับตามไฟล์ตาราง (ไม่เรียงใหม่)
    const entries = Object.entries(data).map(([rawKey, cutter]) => {
        const name = cleanSpaces(rawKey);
        if (isThai) {
            const { primary, aliases } = splitThaiKey(rawKey);
            return { name, key: primary, aliases, cutter: String(cutter).replace(/\s+/g, '') };
        }
        return { name, key: normalizeLatin(rawKey), aliases: [], cutter: String(cutter).replace(/\s+/g, '') };
    });

    const keys = entries.map((e) => e.key);
    const anchors = longestSortedSubsequence(keys, cmp);
    const isAnchor = new Uint8Array(entries.length);
    anchors.forEach((i) => { isAnchor[i] = 1; });

    // ตารางค้นหาแบบตรงตัว: ชื่อหลัก/ชื่อเต็มมาก่อน ชื่อสะกดอื่นทีหลัง
    const exact = new Map();
    const aliasExact = new Map();
    const put = (map, k, i) => {
        const prev = map.get(k);
        if (prev === undefined || (!isAnchor[prev] && isAnchor[i])) map.set(k, i);
    };
    entries.forEach((e, i) => {
        put(exact, fold(e.key), i);
        put(exact, fold(e.name.replace(/\s*,\s*/g, ', ')), i);
        e.aliases.forEach((a) => put(aliasExact, fold(a), i));
    });

    return { entries, keys, anchors, exact, aliasExact, cmp, fold };
}

function hasExactName(index, name) {
    const f = index.fold(name.replace(/\s*,\s*/g, ', '));
    return index.exact.has(f) || index.aliasExact.has(f);
}

/** คืนค่า { index, exact } หรือ null ถ้าชื่ออยู่ก่อนรายการแรกของตาราง */
function searchIndex(index, query) {
    const { keys, anchors, exact, aliasExact, cmp, fold } = index;
    const f = fold(query.replace(/\s*,\s*/g, ', '));

    const hit = exact.has(f) ? exact.get(f) : aliasExact.get(f);
    if (hit !== undefined) return { index: hit, exact: true };

    // binary search บนหมุดที่เรียงถูกต้อง: หมุดสุดท้ายที่ ≤ query
    let lo = 0, hi = anchors.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cmp(keys[anchors[mid]], query) <= 0) lo = mid + 1;
        else hi = mid;
    }
    if (lo === 0) return null;

    // ตรวจรายการระหว่างหมุดตามลำดับในตาราง
    const start = anchors[lo - 1];
    const end = lo < anchors.length ? anchors[lo] : keys.length;
    let best = start;
    for (let j = start + 1; j < end; j++) {
        if (cmp(keys[j], query) <= 0 && cmp(keys[j], keys[best]) >= 0) best = j;
    }
    return { index: best, exact: cmp(keys[best], query) === 0 };
}

// ---------- คำนำหน้าชื่อผู้แต่งภาษาไทย ----------

/*
 * ไม่ตัด: พระ, พระยา, หลวง, ขุน, คุณ, สมเด็จ
 * เพราะการลงรายการภาษาไทยใช้คำเหล่านี้เป็นส่วนหนึ่งของชื่อ และมีอยู่ในตาราง
 */
const THAI_TITLE_WORDS = [
    'ผู้ช่วยศาสตราจารย์', 'รองศาสตราจารย์', 'ศาสตราจารย์เกียรติคุณ', 'ศาสตราจารย์',
    'ทันตแพทย์หญิง', 'ทันตแพทย์', 'เภสัชกรหญิง', 'เภสัชกร', 'นายแพทย์', 'แพทย์หญิง',
    'สัตวแพทย์หญิง', 'สัตวแพทย์', 'ดอกเตอร์',
    'หม่อมราชวงศ์', 'หม่อมหลวง', 'หม่อมเจ้า', 'ท่านผู้หญิง', 'คุณหญิง',
    'ว่าที่ร้อยตรีหญิง', 'ว่าที่ร้อยตรี',
    'พลตำรวจเอก', 'พลตำรวจโท', 'พลตำรวจตรี', 'พันตำรวจเอก', 'พันตำรวจโท', 'พันตำรวจตรี',
    'ร้อยตำรวจเอก', 'ร้อยตำรวจโท', 'ร้อยตำรวจตรี', 'ดาบตำรวจ',
    'พลอากาศเอก', 'พลอากาศโท', 'พลอากาศตรี', 'นาวาอากาศเอก', 'นาวาอากาศโท', 'นาวาอากาศตรี',
    'พลเรือเอก', 'พลเรือโท', 'พลเรือตรี', 'นาวาเอก', 'นาวาโท', 'นาวาตรี',
    'พลเอก', 'พลโท', 'พลตรี', 'พันเอก', 'พันโท', 'พันตรี', 'ร้อยเอก', 'ร้อยโท', 'ร้อยตรี',
    'จ่าสิบเอก', 'จ่าสิบโท', 'จ่าสิบตรี', 'สิบเอก', 'สิบโท', 'สิบตรี',
    'เด็กชาย', 'เด็กหญิง', 'นางสาว', 'นาง', 'นาย',
].sort((a, b) => b.length - a.length);

// คำย่อที่มีจุด เช่น ดร. ผศ. ม.ร.ว. พล.ต.อ. น.ส. (ในตารางไม่มีชื่อที่มีจุด จึงตัดได้เสมอ)
const THAI_ABBREV = /^(?:[\u0E00-\u0E7F]{1,5}\.\s*)+/;

/**
 * ตัดคำนำหน้าชื่อ คืนค่า { name, removed: [...] }
 * hasExact(name) ใช้ตรวจว่าชื่อเต็มตรงกับตารางหรือไม่ (เช่น "นางนวล", "นายิกา") ถ้าตรงจะไม่ตัด
 */
function stripThaiTitles(raw, hasExact) {
    let name = cleanSpaces(raw);
    const removed = [];
    for (let guard = 0; guard < 6; guard++) {
        if (hasExact && hasExact(name)) break;
        const abbr = name.match(THAI_ABBREV);
        if (abbr && abbr[0].length < name.length) {
            removed.push(abbr[0].trim());
            name = name.slice(abbr[0].length).trim();
            continue;
        }
        const word = THAI_TITLE_WORDS.find((w) => name.startsWith(w) && name.length >= w.length + 2);
        if (!word) break;
        removed.push(word);
        name = name.slice(word.length).trim();
    }
    return { name, removed };
}

// ---------- อักษรชื่อเรื่อง (Work mark) ----------

/**
 * ภาษาไทย: พยัญชนะตัวแรก (ข้ามสระหน้า เ แ โ ใ ไ) เช่น "เรื่องเล่า" → ร
 * ภาษาอังกฤษ: ข้าม A, An, The แล้วใช้อักษรตัวแรกพิมพ์เล็ก เช่น "The Hobbit" → h
 */
function workMark(title) {
    const t = stripLatinDiacritics(cleanSpaces(title || '')).replace(/^(a|an|the)\s+/i, '');
    for (const ch of t) {
        if (/[ก-ฮ]/.test(ch)) return ch;
        if (/[A-Za-z]/.test(ch)) return ch.toLowerCase();
    }
    return '';
}

// ---------- LC Cutter ----------

function lcCutter(raw, digits) {
    const displayName = cleanSpaces(raw).replace(/^(a|an|the)\s+/i, '');
    // ใช้เฉพาะตัวอักษร a-z (ข้ามช่องว่าง เครื่องหมาย และตัดเครื่องหมายเสียง)
    const letters = stripLatinDiacritics(displayName).toLowerCase().replace(/[^a-z]/g, '');
    if (!letters) return null;

    const pick = (table, c) => {
        for (const [limit, num] of table) if (c < limit) return num;
        return '9';
    };
    const VOWEL = [['d', '2'], ['l', '3'], ['n', '4'], ['p', '5'], ['r', '6'], ['s', '7'], ['u', '8']];
    const S = [['c', '2'], ['e', '3'], ['h', '4'], ['m', '5'], ['t', '6'], ['u', '7'], ['w', '8']];
    const QU = [['e', '3'], ['i', '4'], ['o', '5'], ['r', '6'], ['t', '7'], ['y', '8']];
    const CONSONANT = [['e', '3'], ['i', '4'], ['o', '5'], ['r', '6'], ['u', '7'], ['y', '8']];
    const EXPANSION = [['e', '3'], ['i', '4'], ['m', '5'], ['p', '6'], ['t', '7'], ['w', '8']];

    const first = letters[0];
    let cutter = first.toUpperCase();
    let rest;

    if ('aeiou'.includes(first)) {
        cutter += pick(VOWEL, letters[1] || '');
        rest = letters.slice(2);
    } else if (first === 's') {
        cutter += pick(S, letters[1] || '');
        rest = letters.slice(2);
    } else if (first === 'q') {
        if (letters[1] === 'u') {
            cutter += pick(QU, letters[2] || '');
            rest = letters.slice(3);
        } else {
            cutter += '2';
            rest = letters.slice(2);
        }
    } else {
        cutter += pick(CONSONANT, letters[1] || '');
        rest = letters.slice(2);
    }

    for (const ch of rest) cutter += pick(EXPANSION, ch);

    return { cutter: cutter.slice(0, digits + 1), displayName };
}

// ---------- ส่วนติดต่อผู้ใช้ ----------

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
    const $ = (id) => document.getElementById(id);
    const authorInput = $('authorInput');
    const resultDisplay = $('result');
    const copyWrapper = $('copyWrapper');
    const copyButton = $('copyButton');
    const lcDigitsContainer = $('lcDigitsContainer');
    const contextWrapper = $('contextWrapper');
    const prevRow = $('prevRow');
    const nextRow = $('nextRow');
    const mainLabel = $('mainLabel');
    const mainName = $('mainName');
    const matchBadge = $('matchBadge');
    const titleInput = $('titleInput');
    const noteBox = $('noteBox');

    const indexes = { thai: null, sanborn: null };
    const loadFailed = { thai: false, sanborn: false };

    const getType = () => document.querySelector('input[name="cutterType"]:checked').value;
    const getDigits = () => parseInt(document.querySelector('input[name="lcDigits"]:checked').value, 10);

    async function loadIndex(url, type) {
        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return buildIndex(await res.json(), type);
        } catch (err) {
            console.error(`โหลด ${url} ไม่สำเร็จ:`, err);
            loadFailed[type] = true;
            return null;
        }
    }

    // ---------- การแสดงผล ----------

    function setBadge(kind, text) {
        if (!kind) {
            matchBadge.hidden = true;
            matchBadge.textContent = '';
            matchBadge.className = 'match-badge';
            return;
        }
        matchBadge.hidden = false;
        matchBadge.className = `match-badge ${kind}`;
        matchBadge.textContent = text;
    }

    function setRow(nameId, cutterId, entry) {
        $(nameId).textContent = entry ? entry.name : '-';
        $(cutterId).textContent = entry ? entry.cutter : '-';
    }

    function showMessage(text, isError) {
        contextWrapper.classList.add('single-mode');
        prevRow.hidden = true;
        nextRow.hidden = true;
        mainLabel.textContent = '';
        mainName.textContent = '';
        resultDisplay.classList.add('center-text');
        resultDisplay.classList.toggle('is-error', Boolean(isError));
        resultDisplay.textContent = text;
        copyWrapper.hidden = true;
        setBadge(null);
        setNotes([]);
    }

    function setNotes(notes) {
        noteBox.hidden = notes.length === 0;
        noteBox.textContent = '';
        notes.forEach((n) => {
            const li = document.createElement('li');
            li.textContent = n;
            noteBox.appendChild(li);
        });
    }

    /** เติมอักษรชื่อเรื่องท้ายเลข และคืนข้อความอธิบาย */
    function withWorkMark(cutter) {
        const title = cleanSpaces(titleInput.value);
        if (!title) return { full: cutter, note: null };
        const mark = workMark(title);
        if (!mark) return { full: cutter, note: 'ไม่พบตัวอักษรในชื่อเรื่อง จึงไม่ได้เติมอักษรชื่อเรื่อง' };
        return { full: cutter + mark, note: `เติมอักษรชื่อเรื่อง "${mark}" จาก "${title}"` };
    }

    function showResult({ cutter, name, label, prev, next, withContext, notes = [] }) {
        const wm = withWorkMark(cutter);
        if (wm.note) notes = notes.concat(wm.note);
        setNotes(notes);
        resultDisplay.classList.remove('center-text', 'is-error');
        resultDisplay.textContent = wm.full;
        mainLabel.textContent = label;
        mainName.textContent = name;
        contextWrapper.classList.toggle('single-mode', !withContext);
        prevRow.hidden = !withContext;
        nextRow.hidden = !withContext;
        if (withContext) {
            setRow('prevName', 'prevCutter', prev);
            setRow('nextName', 'nextCutter', next);
        }
        copyWrapper.hidden = false;
        resetCopyButton();
    }

    // ---------- การค้นหา ----------

    function handleSearch() {
        const type = getType();
        const raw = cleanSpaces(authorInput.value);

        if (!raw) return showMessage(MSG.initial);

        if (type === 'english') {
            if (!isLatinText(normalizeLatin(raw))) return showMessage(MSG.needLatin, true);
            const lc = lcCutter(raw, getDigits());
            if (!lc) return showMessage(MSG.needLatin, true);
            showResult({ cutter: lc.cutter, name: lc.displayName, label: '▶ ชื่อผู้แต่ง', withContext: false });
            setBadge('calc', 'คำนวณจากตาราง LC Cutter (ข้าม A, An, The และเครื่องหมายวรรคตอน)');
            return;
        }

        const index = indexes[type];
        if (!index) return showMessage(loadFailed[type] ? MSG.loadError : 'กำลังโหลดฐานข้อมูล...', loadFailed[type]);

        let query;
        const notes = [];
        if (type === 'thai') {
            if (!isThaiText(raw)) return showMessage(MSG.needThai, true);
            const stripped = stripThaiTitles(raw, (n) => hasExactName(index, n));
            if (stripped.removed.length) {
                notes.push(`ตัดคำนำหน้าชื่อ "${stripped.removed.join(' ')}" ออก ค้นหาจาก "${stripped.name}"`);
            }
            query = normalizeThai(stripped.name);
            if (!isThaiText(query)) return showMessage(MSG.needThai, true);
        } else {
            query = normalizeLatin(raw);
            if (!isLatinText(query)) return showMessage(MSG.needLatin, true);
        }

        const found = searchIndex(index, query);
        if (!found) return showMessage(MSG.notFound, true);

        const { entries } = index;
        const entry = entries[found.index];
        showResult({
            cutter: entry.cutter,
            name: entry.name,
            label: found.exact ? '▶ ตรงกับ' : '▶ ใกล้เคียง',
            prev: entries[found.index - 1] || null,
            next: entries[found.index + 1] || null,
            withContext: true,
            notes,
        });
        if (found.exact) {
            setBadge('exact', '✓ ตรงกับชื่อในตาราง');
        } else {
            setBadge('nearest', `≈ ไม่พบชื่อนี้ตรงตัว ใช้รายการที่อยู่ก่อนหน้า "${entry.name}" — โปรดตรวจสอบ`);
        }
    }

    function updateMode() {
        const type = getType();
        authorInput.placeholder = PLACEHOLDER[type];
        lcDigitsContainer.hidden = type !== 'english';
        handleSearch(); // ค้นหาใหม่ด้วยข้อความเดิม
    }

    // ---------- ปุ่มคัดลอก ----------

    const COPY_LABEL = 'คัดลอก (Copy)';
    let copyTimer = null;

    function resetCopyButton() {
        clearTimeout(copyTimer);
        copyButton.textContent = COPY_LABEL;
        copyButton.classList.remove('copied', 'failed');
    }

    function flashCopy(ok) {
        clearTimeout(copyTimer);
        copyButton.textContent = ok ? 'คัดลอกสำเร็จ!' : 'คัดลอกไม่สำเร็จ';
        copyButton.classList.toggle('copied', ok);
        copyButton.classList.toggle('failed', !ok);
        copyTimer = setTimeout(resetCopyButton, 2000);
    }

    function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        ta.remove();
        return ok;
    }

    copyButton.addEventListener('click', async () => {
        const text = resultDisplay.textContent;
        if (copyWrapper.hidden || !text) return;
        try {
            if (!navigator.clipboard) throw new Error('no clipboard API');
            await navigator.clipboard.writeText(text);
            flashCopy(true);
        } catch (e) {
            flashCopy(fallbackCopy(text));
        }
    });

    // ---------- ตัวนับผู้เข้าชม ----------
    // counterapi.dev v1 ปิดให้บริการแล้ว (ตอบ 410) จึงใช้ Abacus ซึ่งฟรีและไม่ต้องใช้ key
    // นับครั้งเดียวต่อการเปิดเบราว์เซอร์ (sessionStorage) ครั้งต่อไปแค่อ่านค่า

    function initVisitorCounter() {
        const box = document.querySelector('.visitor-counter');
        const el = $('viewCount');
        const base = 'https://abacus.jasoncameron.dev';
        const path = 'thaicutternumber/visits';
        let counted = false;
        try { counted = sessionStorage.getItem('visitCounted') === '1'; } catch (e) { /* ปิด storage ไว้ */ }

        fetch(`${base}/${counted ? 'get' : 'hit'}/${path}`)
            .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            })
            .then((d) => {
                if (typeof d.value !== 'number') throw new Error('unexpected response');
                el.textContent = d.value.toLocaleString();
                try { sessionStorage.setItem('visitCounted', '1'); } catch (e) { /* ไม่เป็นไร */ }
            })
            .catch((err) => {
                console.warn('โหลดตัวนับผู้เข้าชมไม่สำเร็จ:', err);
                box.hidden = true; // ซ่อนไปเลย ดีกว่าแสดง "-"
            });
    }

    // ---------- เริ่มต้น ----------

    document.querySelectorAll('input[name="cutterType"]').forEach((r) => r.addEventListener('change', updateMode));
    document.querySelectorAll('input[name="lcDigits"]').forEach((r) => r.addEventListener('change', handleSearch));
    authorInput.addEventListener('input', handleSearch);
    titleInput.addEventListener('input', handleSearch);

    updateMode();
    initVisitorCounter();

    Promise.all([
        loadIndex('thai_cutter.json', 'thai').then((i) => { indexes.thai = i; }),
        loadIndex('sanborn_cutter.json', 'sanborn').then((i) => { indexes.sanborn = i; }),
    ]).then(handleSearch);
});

// ให้ทดสอบด้วย Node ได้
if (typeof module !== 'undefined') {
    module.exports = {
        buildIndex, searchIndex, lcCutter, normalizeLatin, normalizeThai,
        splitThaiKey, stripThaiTitles, workMark,
    };
}
