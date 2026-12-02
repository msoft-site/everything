import { validateProRata, validateMFN, validateDividendEvents, validateBasis } from './financing.js';
/**
 * CSV import - the pure half. Parsing, header auto-matching, and dry-run
 * plan building live here with no I/O and no store access, so the preview
 * the user reviews is computed the same way the tests exercise it. The
 * store's importRecords() is the only thing that writes.
 *
 * Import is additive by design: it never wipes, and a stakeholder whose
 * name already exists is a skip, not a duplicate.
 */

import { parseNum, isEmail, NUM_MAX } from './util.js';
import { authorizedOverrun } from './captable.js';
import {
  deadline83b, DAYS_83B, MAX_VESTING_MONTHS, STAKEHOLDER_NAME_MAX, CLASS_NAME_MAX, EMAIL_MAX,
  PLAN_NAME_MAX, planAccepts, planRefusal, resolvePlan,
} from './captable.js';

/* ---------- Parsing (RFC 4180) ---------- */

/** Parse CSV text into rows of string cells. Handles quotes, embedded
 *  commas/newlines, doubled quotes, CRLF, and a UTF-8 BOM. Each row carries
 *  its 1-based source line as a non-enumerable `line` property - blank lines
 *  and multi-line quoted cells shift rows away from their array index, and
 *  error reports must point at the line the user sees in their spreadsheet. */
export function parseCSV(text, { maxRows = Infinity } = {}) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const delimiter = sniffDelimiter(s);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let quoteLine = 1;
  let line = 1;
  let rowLine = 1;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => {
    endCell();
    // A row of nothing but empty cells is a blank line, not data.
    if (row.some((c) => c.trim() !== '')) {
      Object.defineProperty(row, 'line', { value: rowLine });
      rows.push(row);
      // Data rows past the ceiling stop the parse here rather than after the whole file is in memory.
      if (rows.length - 1 > maxRows) {
        throw new Error(`该文件超过 ${maxRows.toLocaleString('en-US')} 行，每次最多导入 ${maxRows.toLocaleString('en-US')} 行。`);
      }
    }
    row = [];
    line += 1;
    rowLine = line;
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else {
        cell += ch;
        // A line break inside a quoted cell still advances the source line.
        if (ch === '\n' || (ch === '\r' && s[i + 1] !== '\n')) line += 1;
      }
    } else if (ch === '"') {
      quoted = true;
      quoteLine = line;
    } else if (ch === delimiter) {
      endCell();
    } else if (ch === '\n') {
      endRow();
    } else if (ch === '\r') {
      if (s[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new Error(`第 ${quoteLine} 行存在未闭合的引号字段，请检查 CSV 文件后重试。`);
  if (cell !== '' || row.length) endRow();
  return rows;
}

/**
 * The cell separator the file uses, read off its header line: whichever of
 * comma, semicolon and tab appears most often outside quotes, comma on a tie.
 * Excel in most of Europe writes semicolon-separated "CSV" because the comma
 * is its decimal point there, and a tab-separated export is CSV in all but
 * name. Both used to load as one column per line: the header offered a
 * single "Name;Email;Type" column, nothing auto-matched, and mapping Name to
 * it imported holders called "Ada Chen;ada@x.co;Founder".
 */
function sniffDelimiter(s) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  let lines = 0;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '\n') {
      /* Off the first line that carries a delimiter, within the first few:
         a one-cell title above the header says nothing about the file, and
         read off it alone a semicolon file parsed as one column per row. */
      if (Object.values(counts).some((n) => n > 0) || ++lines >= 5) break;
    } else if (ch === '\r') continue;
    else if (ch in counts) counts[ch] += 1;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[',']) return '\t';
  return ',';
}

/* ---------- Field definitions and header matching ---------- */

export const STAKEHOLDER_FIELDS = [
  { key: 'name', label: '姓名/名称', required: true, aliases: ['name', 'fullname', 'stakeholder', 'holder', 'holdername', 'stakeholdername', '姓名', '名称', '姓名名称', '股东', '持股人'] },
  { key: 'email', label: '电子邮箱', aliases: ['email', 'emailaddress', '邮箱', '电子邮箱'] },
  { key: 'kind', label: '类型', aliases: ['type', 'kind', 'role', 'category', '类型', '身份', '角色'] },
];

export const SECURITY_FIELDS = [
  { key: 'stakeholder', label: '股东/持股人', required: true, aliases: ['stakeholder', 'holder', 'name', 'holdername', 'stakeholdername', '股东', '持股人', '股东持股人', '姓名'] },
  { key: 'kind', label: '证券类型', required: true, aliases: ['type', 'kind', 'securitytype', 'instrument', '类型', '证券类型'] },
  { key: 'className', label: '股份类别', aliases: ['class', 'shareclass', 'series', '股份类别', '类别', '轮次'] },
  { key: 'quantity', label: '股数/数量', aliases: ['quantity', 'shares', 'sharecount', 'count', 'options', 'numberofshares', '数量', '股数', '股数数量'] },
  { key: 'price', label: '每股发行价', aliases: ['price', 'pricepershare', 'pps', 'issueprice', 'shareprice', '发行价', '每股价格', '每股发行价'] },
  { key: 'strike', label: '行权价', aliases: ['strike', 'strikeprice', 'exerciseprice', '行权价', '行权价格'] },
  /* No currency in these two labels: the amounts are in whatever the company
     records its money in, and the template a user downloads should not name
     dollars at them. */
  { key: 'principal', label: '本金/投资额', aliases: ['principal', 'investment', 'amount', 'principalamount', '本金', '投资额', '本金投资额', '金额'] },
  { key: 'cap', label: '估值上限', aliases: ['cap', 'valuationcap', '估值上限'] },
  { key: 'discount', label: '折扣（%）', aliases: ['discount', 'discountpct', 'discountpercent', '折扣'] },
  { key: 'interestRate', label: '年利率（%）', aliases: ['interest', 'interestrate', '利率', '年利率'] },
  { key: 'safeType', label: 'SAFE 上限口径', aliases: ['safetype', 'captype', 'safe上限口径', '上限口径'] },
  /* Required, like every date the forms take. An undated option grant never
     vests - months elapsed from no date read as none - and sits "active" for
     good, off the coming-up list and the needs-attention list alike, while
     an undated certificate has no day to be read as of. */
  { key: 'date', label: '日期', required: true, aliases: ['date', 'issuedate', 'grantdate', 'signingdate', 'issued', '日期', '发行日期', '授予日期', '签署日期'] },
  { key: 'vestingMonths', label: '归属期（月）', aliases: ['vesting', 'vestingmonths', '归属期', '归属月数'] },
  { key: 'cliffMonths', label: '悬崖期（月）', aliases: ['cliff', 'cliffmonths', '悬崖期', '悬崖月数'] },
  { key: 'vestingStart', label: '归属起始日', aliases: ['vestingstart', 'vestingstartdate', '归属起始日', '归属开始日期'] },
  { key: 'expires', label: '到期日', aliases: ['expires', 'expiration', 'expirationdate', 'expiry', '到期日', '过期日'] },
  { key: 'maturityDate', label: '债券到期日', aliases: ['maturity', 'maturitydate', '债券到期日', '到期日期'] },
  /* The day a restricted stock holder filed their 83(b) election. Without a
     column for it, every reverse-vesting certificate a spreadsheet brought in
     from years back landed on the needs-attention list as "no 83(b) election
     on file" the moment it was imported - one row per founder, each to be
     cleared by hand through a sheet that asks for exactly this date. */
  { key: 'filed83b', label: '83(b) 申报日期', aliases: ['83b', 'filed83b', '83bfiled', '83bfiledon', '83bdate', '83belection', 'section83b', 'electionfiled', '83bfilingdate', '83b申报日期'] },
  /* The equity incentive plan an option grant or RSU award is granted under,
     by name; "none" for an award outside every plan. Blank takes the one plan
     that could hold the award - see resolvePlan - and a row two plans could
     hold is refused rather than drawn from a reserve nobody chose. */
  { key: 'plan', label: '激励计划', aliases: ['plan', 'equityplan', 'incentiveplan', 'optionplan', 'stockplan', 'planname', 'equityincentiveplan', '计划', '激励计划', '股权激励计划'] },
  /* Negotiated terms travel as JSON in their own columns - the shape the
     "Export financing terms" report writes - and are validated as strictly as
     a form entry: a clause the app cannot calculate fails the row rather
     than importing without it. See docs/financing-conventions.md. */
  { key: 'proRata', label: '优先认购权 JSON', aliases: ['proratarightsjson', 'prorata', 'proratarights', '优先认购权json', '优先认购权'] },
  { key: 'mfn', label: 'MFN JSON', aliases: ['mfnjson', 'mfn'] },
  { key: 'dividendEvents', label: '股息事件 JSON', aliases: ['dividendeventsjson', 'dividendevents', '股息事件json', '股息事件'] },
  { key: 'economicBasis', label: '经济基数 JSON', aliases: ['economicbasisjson', 'economicbasis', '经济基数json', '经济基数'] },
];

/* What a plan cell may say to mean "outside every plan". */
const NO_PLAN = /^(none|no plan|outside|outside any plan|n\/a|-|无|无计划|计划外)$/i;

const normalizeHeader = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');

/**
 * Propose a column for each field by header name: exact alias match wins.
 * Returns { fieldKey: columnIndex | null }; the user can override any of it.
 *
 * A field's own label is the last alias tried, so the templates this file
 * hands out - which are headed with exactly those labels - always match
 * themselves. Without it a column could go quietly unmapped and take its
 * field's default instead of the value in the file.
 */
export function autoMatch(headers, fields) {
  /* Each heading in two spellings: as written, and without a unit in
     trailing parentheses - "Price per share (USD)", "Vesting (months)" - so
     a column headed with its currency, as the app's own exports are, still
     finds its field. */
  const normalized = headers.map((h) => [
    normalizeHeader(h),
    normalizeHeader(String(h ?? '').replace(/\s*[（(][^()（）]*[)）]\s*$/, '')),
  ]);
  const mapping = {};
  const taken = new Set();
  for (const f of fields) {
    let found = null;
    for (const alias of [...f.aliases, normalizeHeader(f.label)]) {
      const i = normalized.findIndex((h, idx) => h.includes(alias) && !taken.has(idx));
      if (i !== -1) { found = i; break; }
    }
    mapping[f.key] = found;
    if (found !== null) taken.add(found);
  }
  return mapping;
}

/**
 * The row the column headings are on: the first row with more than one
 * filled cell, when any row has more than one. A spreadsheet often opens
 * with a title in a single cell - the app's own exports do - and taken as
 * the header it left every picker offering that one title, with three
 * required fields to map onto it and no way forward but editing the file.
 */
export function headerRowIndex(rows) {
  const filled = (row) => row.filter((c) => String(c ?? '').trim() !== '').length;
  const at = rows.findIndex((row) => filled(row) > 1);
  return at < 0 ? 0 : at;
}

/* ---------- Value coercion ---------- */

const cellAt = (row, index) => (index === null || index === undefined ? '' : String(row[index] ?? '').trim());

/**
 * A deadline has to fall after the record it belongs to. The security form
 * refuses an expiration on or before the grant date and a maturity on or
 * before the issue date; the import accepted both, and a mistyped year - or
 * a column mapped one across - wrote grants that read as expired and notes
 * that read as matured the moment they landed, straight onto the
 * needs-attention list. Empty is fine: neither field is required.
 */
const afterIssue = (deadline, issued) => !deadline || !issued || deadline > issued;

/**
 * Parse a number the way people type them: commas, $, %, spaces. Null for an
 * empty cell, NaN for one that is not a number - the same reading parseNum
 * gives typed input, so a hex literal or a decimal-comma figure fails the
 * row instead of landing as a share count nobody meant.
 */
function toNumber(value) {
  if (!String(value ?? '').trim()) return null;
  // Past NUM_MAX reads as the figure it is, so the planner can say which
  // column holds it and why it is refused, rather than as unreadable.
  return parseNum(value, { max: Infinity }) ?? NaN;
}

/**
 * 'YYYY-MM-DD' passthrough; 'M/D/YYYY' and 'M-D-YYYY' converted. '' for an
 * empty cell, null for anything unreadable.
 *
 * The day is checked against the month it claims rather than just parsed:
 * appending a time makes V8 roll a nonexistent date forward instead of
 * rejecting it (`new Date('2024-02-30T00:00:00')` is March 1), so a "2/30"
 * typed for "2/3" would import as a date that renders as March 1 while
 * sorting as February 30 - every lexical comparison in the app disagreeing
 * with every calculation from then on.
 */
const SLASHED_DATE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;

/**
 * How a file writes its slashed dates: 'month' first (the US reading, and
 * the default), 'day' first, or 'mixed'. Read off every date cell in the
 * file at once, because one cell cannot say: "05/06/2023" is May or June.
 * Any first component past twelve makes the file day-first; a second past
 * twelve as well means the file disagrees with itself, and none of its
 * slashed dates can be trusted. Before this the reading was always month
 * first, so a European file imported every row with a day of twelve or
 * under on the wrong date and refused the rest as unreadable, with nothing
 * to say the accepted ones were wrong.
 */
export function slashedDateOrder(cells) {
  let dayFirst = false;
  let monthFirst = false;
  for (const cell of cells) {
    const m = SLASHED_DATE.exec(String(cell ?? '').trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dayFirst = true;
    if (Number(m[2]) > 12) monthFirst = true;
  }
  return dayFirst && monthFirst ? 'mixed' : dayFirst ? 'day' : 'month';
}

export function toISODate(value, order = 'month') {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const dashed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const slashed = dashed ? null : SLASHED_DATE.exec(s);
  if (!dashed && !slashed) return null;
  // A slashed date in a file that mixes the two orders reads as nothing.
  if (slashed && order === 'mixed') return null;
  const [year, month, day] = dashed
    ? [Number(dashed[1]), Number(dashed[2]), Number(dashed[3])]
    : order === 'day'
      ? [Number(slashed[3]), Number(slashed[2]), Number(slashed[1])]
      : [Number(slashed[3]), Number(slashed[1]), Number(slashed[2])];
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00`);
  // A rolled-over date reports a different day than the one asked for; an
  // unparseable one reports NaN, which fails these comparisons too.
  return d.getFullYear() === year && d.getMonth() + 1 === month && d.getDate() === day
    ? iso
    : null;
}

/**
 * 'pre' or 'post' from however the cell puts it: "Pre-money", "post", "YC
 * pre-money SAFE". Blank is post-money, the form's own default. Null for a
 * cell that says neither, or both: the cap type decides what the cap divides,
 * and a cell this column cannot read used to import as post-money whatever it
 * said - "Standard pre-money SAFE" included, since only a cell starting with
 * "pre" counted - while the stakeholder-type column fails a row it cannot read.
 */
function safeTypeFrom(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'post';
  const pre = /\bpre\b|\bpre-?money\b|投前|融资前/.test(s);
  const post = /\bpost\b|\bpost-?money\b|投后|融资后/.test(s);
  if (pre === post) return null;
  return pre ? 'pre' : 'post';
}

const STAKEHOLDER_KIND_ALIASES = {
  founder: 'founder', founders: 'founder', cofounder: 'founder', 创始人: 'founder', 联合创始人: 'founder',
  investor: 'investor', angel: 'investor', vc: 'investor', fund: 'investor', 投资人: 'investor', 投资机构: 'investor', 机构: 'investor', 天使投资人: 'investor',
  employee: 'employee', staff: 'employee', 员工: 'employee',
  advisor: 'advisor', adviser: 'advisor', consultant: 'advisor', contractor: 'advisor', 顾问: 'advisor',
  entity: 'entity', company: 'entity', companyfund: 'entity', trust: 'entity', 实体: 'entity', 公司: 'entity', 基金: 'entity', 公司基金: 'entity', 机构实体: 'entity',
};

const SECURITY_KIND_ALIASES = {
  shares: 'shares', share: 'shares', stock: 'shares', certificate: 'shares', common: 'shares', preferred: 'shares',
  股份: 'shares', 股票: 'shares', 股份凭证: 'shares', 普通股: 'shares', 优先股: 'shares',
  option: 'option', options: 'option', optiongrant: 'option', iso: 'option', nso: 'option',
  optionsiso: 'option', optionsnso: 'option', 期权: 'option', 股票期权: 'option', 期权授予: 'option',
  rsu: 'rsu', rsus: 'rsu', restrictedstockunit: 'rsu', restrictedstockunits: 'rsu', 限制性股票单位: 'rsu',
  warrant: 'warrant', warrants: 'warrant', 认股权证: 'warrant', 权证: 'warrant',
  safe: 'safe', 简单未来股权协议: 'safe',
  note: 'note', convertiblenote: 'note', cn: 'note', 可转债: 'note', 债券: 'note',
};

/**
 * Alias lookup that stops at the table's own keys. A plain `table[key]` walks
 * the prototype chain, so a type column reading "constructor" resolves to a
 * function and sails past the unknown-type check - only to be dropped as
 * unwritable at commit time, aborting the whole import over one bad cell.
 */
const aliasFor = (table, key) => (key && Object.hasOwn(table, key) ? table[key] : null);

/* ---------- Dry-run plans ---------- */

/**
 * Stakeholders: rows → { creates, skips, errors }. A name already on the
 * cap table (or earlier in the file) is a skip - additive, never a twin.
 */
export function buildStakeholderPlan(rows, mapping, { stakeholders = [] } = {}) {
  const creates = [];
  const skips = [];
  const errors = [];
  const seen = new Set(stakeholders.map((h) => h.name.trim().toLowerCase()));
  /* Names an earlier row of this file is creating: a second row for one of
     them is a duplicate inside the file, and was reported as a holder already
     on the cap table - a person the user was looking for and could not find. */
  const inFile = new Set();
  rows.forEach((row, i) => {
    // parseCSV stamps the true source line; i + 2 covers plain-array callers.
    const line = row.line ?? i + 2;
    /* Cut to what the record keeps before it is compared or created: a name
       distinct only past the cut was imported twice as two holders stored
       under one name, and the securities file's rows for it then failed to
       find a holder under the full-length cell. Trimmed again after the cut,
       as the sanitizer trims what it stores: a cut that landed just past a
       space left this plan holding a name one trailing space longer than the
       record, so the second import of the file promised the holder again
       and the securities file could not find them. */
    const name = cellAt(row, mapping.name).slice(0, STAKEHOLDER_NAME_MAX).trim();
    if (!name) return errors.push({ line, message: '缺少姓名/名称' });
    if (seen.has(name.toLowerCase())) {
      return skips.push({
        line, name, reason: inFile.has(name.toLowerCase()) ? '文件内前序行已存在' : '股权架构表中已存在',
      });
    }
    const rawKind = normalizeHeader(cellAt(row, mapping.kind));
    const kind = aliasFor(STAKEHOLDER_KIND_ALIASES, rawKind) || (rawKind ? null : 'employee');
    if (!kind) {
      return errors.push({ line, message: `未知的股东类型“${cellAt(row, mapping.kind)}”` });
    }
    const email = cellAt(row, mapping.email);
    if (email && !isEmail(email)) {
      return errors.push({ line, message: `“${email}”不是有效的电子邮箱地址` });
    }
    if (email.length > EMAIL_MAX) {
      return errors.push({ line, message: `“${email}”超过电子邮箱允许的最大长度（${EMAIL_MAX} 个字符）` });
    }
    seen.add(name.toLowerCase());
    inFile.add(name.toLowerCase());
    creates.push({ name, email, kind });
  });
  return { creates, skips, errors };
}

/**
 * Securities: rows → { creates, newClasses, errors }. Creates carry
 * `stakeholderName` / `className` for the store to resolve at commit;
 * unknown class names are collected so the preview can offer to create
 * them, while an unknown stakeholder is a row error - import holders first.
 * So is a name more than one stakeholder answers to: a row that names two
 * people names neither, and issuing to one of them is a guess. A share-class
 * name two classes answer to is the same kind of guess.
 */
export function buildSecurityPlan(rows, mapping, { classes = [], stakeholders = [], securities = [], plans = [], splits = [] } = {}) {
  const creates = [];
  const errors = [];
  const plansByName = new Map();
  for (const p of plans) {
    const key = p.name.trim().toLowerCase();
    plansByName.set(key, [...(plansByName.get(key) || []), p]);
  }
  /* Rows that describe a security already on the cap table - same holder,
     kind, class, amount and date. Securities are not unique the way holders
     are (two identical grants on one day are two grants), so these are
     created rather than skipped; but a file imported twice doubled the cap
     table with nothing in the preview to say so, where the stakeholder plan
     names every holder it skips. Counted, so the preview can say it. */
  const holderIds = new Map();
  for (const h of stakeholders) {
    const key = h.name.trim().toLowerCase();
    holderIds.set(key, [...(holderIds.get(key) || []), h.id]);
  }
  const classIds = new Map();
  for (const c of classes) {
    const key = c.name.trim().toLowerCase();
    classIds.set(key, [...(classIds.get(key) || []), c.id]);
  }
  const repeats = (input) => securities.some((s) => s.kind === input.kind
    && (holderIds.get(input.stakeholderName.toLowerCase()) || []).includes(s.stakeholderId)
    && (!input.className || (classIds.get(input.className.toLowerCase()) || []).includes(s.classId))
    && (s.grantDate || s.date || '') === input.date
    && (input.kind === 'safe' || input.kind === 'note'
      ? Number(s.principal) === input.principal
      : Number(s.quantity) === input.quantity));
  let repeated = 0;
  const newClasses = new Set();
  // Offered once, in the first spelling seen: "Ordinary", "ordinary" and
  // "ORDINARY" are one class to the import, and were three offers.
  const newClassKeys = new Set();
  /* Counted, not just tested for existence: a name two people share picks out
     neither of them, and the file has no other way to say which one is meant.
     Resolved to whichever record came last, the shares landed on an arbitrary
     person and nothing in the preview said so. */
  const holderCounts = new Map();
  for (const h of stakeholders) {
    const key = h.name.trim().toLowerCase();
    holderCounts.set(key, (holderCounts.get(key) || 0) + 1);
  }
  /* Counted for the same reason holders are: two classes can carry one name -
     the class form allows it, and a "Series A" reissued on new terms arrives
     that way - but the file names the class and nothing else. Resolved to
     whichever was stored last, the shares landed in a class with a
     preference, participation and ratchet nobody chose. */
  const classCounts = new Map();
  for (const c of classes) {
    const key = c.name.trim().toLowerCase();
    classCounts.set(key, (classCounts.get(key) || 0) + 1);
  }

  // Which way round the file's slashed dates read - see slashedDateOrder.
  const DATE_KEYS = ['date', 'vestingStart', 'filed83b', 'expires', 'maturityDate'];
  const order = slashedDateOrder(rows.flatMap((row) => DATE_KEYS.map((k) => cellAt(row, mapping[k]))));

  rows.forEach((row, i) => {
    const line = row.line ?? i + 2;
    const fail = (message) => { errors.push({ line, message }); };

    // Cut and trimmed like the stakeholder plan cuts the name it stores - see there.
    const holderName = cellAt(row, mapping.stakeholder).slice(0, STAKEHOLDER_NAME_MAX).trim();
    if (!holderName) return fail('缺少股东/持股人姓名');
    const holders = holderCounts.get(holderName.toLowerCase()) || 0;
    if (!holders) {
      return fail(`未知股东“${holderName}”——请先导入股东名单`);
    }
    if (holders > 1) {
      return fail(`存在 ${holders} 位同名股东“${holderName}”——请先重命名其中一位以唯一标识持股人`);
    }

    const kindRaw = cellAt(row, mapping.kind);
    const kind = aliasFor(SECURITY_KIND_ALIASES, normalizeHeader(kindRaw));
    if (!kind) return fail(`未知的证券类型“${kindRaw}”（请使用：股份、期权、RSU、认股权证、SAFE 或 可转债）`);

    const date = toISODate(cellAt(row, mapping.date), order);
    if (date === null) {
      return fail(order === 'mixed' && SLASHED_DATE.test(cellAt(row, mapping.date))
        ? `日期“${cellAt(row, mapping.date)}”存在歧义：文件混用了日/月与月/日格式（请统一使用 YYYY-MM-DD）`
        : `无法识别日期“${cellAt(row, mapping.date)}”（请使用 YYYY-MM-DD 格式）`);
    }
    if (!date) return fail('缺少发行、授予或签署日期');

    const input = { kind, stakeholderName: holderName, date };

    // A time-based award may credit service from a date other than grant.
    const awardStart = (months) => {
      const raw = cellAt(row, mapping.vestingStart);
      if (!raw) return true;
      const start = toISODate(raw, order);
      if (start === null) {
        fail(`无法识别归属起始日“${raw}”`);
        return false;
      }
      if (start && !(months > 0)) {
        fail('填写归属起始日时必须同时填写归属期（月），否则请将归属起始日留空');
        return false;
      }
      if (start) input.vestingStart = start;
      return true;
    };

    const filled = (key) => {
      const raw = cellAt(row, mapping[key]);
      if (!raw) return false;
      const v = toNumber(raw);
      return Number.isNaN(v) || v !== 0;
    };
    if (kind === 'warrant' || kind === 'safe' || kind === 'note') {
      if (filled('vestingMonths') || filled('cliffMonths') || cellAt(row, mapping.vestingStart)) {
        const noun = kind === 'warrant' ? '认股权证' : kind === 'safe' ? 'SAFE' : '可转债';
        return fail(`${noun}不包含归属计划，请将归属相关列留空`);
      }
    }
    if (kind !== 'shares' && cellAt(row, mapping.filed83b)) {
      return fail('83(b) 税项申报仅适用于带归属期的限制性股票，不适用于该类证券，请将 83(b) 列留空');
    }
    if ((kind === 'option' || kind === 'warrant') && filled('price') && !filled('strike')) {
      return fail(`${kind === 'option' ? '期权' : '认股权证'}的行权价应填写在“行权价”列，本行填写了每股发行价但缺少行权价`);
    }
    if (kind === 'rsu' && filled('strike')) {
      return fail('RSU 没有行权价，请将行权价列留空，或将该行作为期权导入');
    }
    if (kind === 'shares' && filled('strike')) {
      return fail('股份没有行权价，请将发行价格填入“每股发行价”列并留空行权价，或将该行作为期权/认股权证导入');
    }
    if (kind === 'shares' && filled('principal') && !filled('price')) {
      return fail('股份的价格应填写在“每股发行价”列，本行填写了本金/投资额但缺少每股发行价');
    }
    const expiresCell = cellAt(row, mapping.expires);
    const maturityCell = cellAt(row, mapping.maturityDate);
    if (kind === 'note' && expiresCell) {
      return fail('可转债应使用“债券到期日”列，请将日期填入该列并将“到期日”列留空');
    }
    if ((kind === 'option' || kind === 'warrant') && maturityCell) {
      return fail(`${kind === 'option' ? '期权授予' : '认股权证'}应使用“到期日”列，请将日期填入该列并将“债券到期日”列留空`);
    }
    if (kind === 'safe' && (maturityCell || filled('interestRate'))) {
      return fail('SAFE 没有债券到期日且不计利息，请将相关列留空，或将该行作为可转债导入');
    }
    if ((kind === 'shares' || kind === 'rsu') && (expiresCell || maturityCell)) {
      return fail(`${kind === 'shares' ? '股份' : 'RSU 授予'}没有到期日或债券到期日，请将相关列留空`);
    }

    if (kind === 'shares' || kind === 'option' || kind === 'rsu' || kind === 'warrant') {
      const quantity = toNumber(cellAt(row, mapping.quantity));
      if (quantity === null) return fail('缺少股数/数量');
      if (!Number.isInteger(quantity) || quantity <= 0) {
        return fail(`股数“${cellAt(row, mapping.quantity)}”必须为正整数`);
      }
      if (quantity > NUM_MAX) {
        return fail(`股数“${cellAt(row, mapping.quantity)}”超出了可记录的最大股数上限`);
      }
      input.quantity = quantity;
    }

    if (kind === 'shares' || kind === 'warrant' || kind === 'rsu') {
      const className = cellAt(row, mapping.className).slice(0, CLASS_NAME_MAX).trim();
      const noun = kind === 'shares' ? '股份凭证' : kind === 'warrant' ? '认股权证' : 'RSU 授予';
      if (!className) return fail(`${noun}必须指定股份类别`);
      const named = classCounts.get(className.toLowerCase()) || 0;
      if (named > 1) {
        return fail(`存在 ${named} 个名为“${className}”的股份类别——请先重命名其中一个以唯一标识类别`);
      }
      input.className = className;
      if (!named && !newClassKeys.has(className.toLowerCase())) {
        newClassKeys.add(className.toLowerCase());
        newClasses.add(className);
      }
    }

    const num = (key, label, { max = Infinity, whole = false } = {}) => {
      const v = toNumber(cellAt(row, mapping[key]));
      if (v === null) return 0;
      if (whole && !Number.isInteger(v)) {
        fail(`${label}必须为整数`);
        return null;
      }
      if (Number.isNaN(v) || v < 0 || v > Math.min(max, NUM_MAX)) {
        fail(`${label}“${cellAt(row, mapping[key])}”无效`);
        return null;
      }
      return v;
    };

    const cliffWithin = (months) => {
      const cliff = num('cliffMonths', '悬崖期（月）', { whole: true });
      if (cliff === null) return null;
      if (months > 0 && Math.round(cliff) > Math.round(months)) {
        fail(`悬崖期 ${Math.round(cliff)} 个月超过了 ${Math.round(months)} 个月的归属总期限`);
        return null;
      }
      return Math.round(cliff);
    };

    if (kind === 'shares') {
      const price = num('price', '每股发行价');
      if (price === null) return;
      input.pricePerShare = price;
      const months = num('vestingMonths', '归属期（月）', { whole: true, max: MAX_VESTING_MONTHS });
      if (months === null) return;
      const start = toISODate(cellAt(row, mapping.vestingStart), order);
      if (start === null) return fail(`无法识别归属起始日“${cellAt(row, mapping.vestingStart)}”`);
      if (months > 0) {
        input.vestingMonths = Math.round(months);
        const cliff = cliffWithin(months);
        if (cliff === null) return;
        input.cliffMonths = cliff;
        input.vestingStart = start || date;
      } else if (start) {
        return fail('填写归属起始日时必须同时填写归属期（月），否则请将归属起始日留空');
      }
      const filedRaw = cellAt(row, mapping.filed83b);
      if (filedRaw) {
        const filed = toISODate(filedRaw, order);
        if (filed === null) return fail(`无法识别 83(b) 申报日期“${filedRaw}”（请使用 YYYY-MM-DD）`);
        if (!(months > 0)) {
          return fail('83(b) 税项申报仅适用于带归属期的股份，请填写归属期或将该列留空');
        }
        if (filed < date) return fail(`83(b) 申报日期 ${filed} 早于股份发行日期 ${date}`);
        const deadline = deadline83b({ date });
        if (filed > deadline) {
          return fail(`83(b) 申报日期 ${filed} 晚于 ${DAYS_83B} 天法定申报截止日 ${deadline}`);
        }
        input.filed83b = filed;
      }
    } else if (kind === 'option') {
      const strike = num('strike', '行权价');
      if (strike === null) return;
      input.strike = strike;
      input.grantDate = date;
      const months = num('vestingMonths', '归属期（月）', { whole: true, max: MAX_VESTING_MONTHS });
      if (months === null) return;
      if (!awardStart(months)) return;
      input.vestingMonths = Math.round(months);
      const cliff = cliffWithin(months);
      if (cliff === null) return;
      input.cliffMonths = Math.min(Math.round(months), cliff);
      const expires = toISODate(cellAt(row, mapping.expires), order);
      if (expires === null) return fail(`无法识别到期日“${cellAt(row, mapping.expires)}”`);
      if (!afterIssue(expires, date)) {
        return fail(`到期日“${expires}”必须晚于授予日期 ${date}`);
      }
      if (expires) input.expires = expires;
      // "ISO" / "NSO" typed in the security-type column carries through.
      if (normalizeHeader(kindRaw).includes('iso') && !normalizeHeader(kindRaw).includes('nso')) {
        input.optionType = 'iso';
      }
    } else if (kind === 'rsu') {
      // No strike and no expiry: an award vests, then settles into shares.
      input.grantDate = date;
      const months = num('vestingMonths', '归属期（月）', { whole: true, max: MAX_VESTING_MONTHS });
      if (months === null) return;
      if (!awardStart(months)) return;
      input.vestingMonths = Math.round(months);
      const cliff = cliffWithin(months);
      if (cliff === null) return;
      input.cliffMonths = Math.min(Math.round(months), cliff);
    } else if (kind === 'warrant') {
      const strike = num('strike', '行权价');
      if (strike === null) return;
      input.strike = strike;
      const expires = toISODate(cellAt(row, mapping.expires), order);
      if (expires === null) return fail(`无法识别到期日“${cellAt(row, mapping.expires)}”`);
      if (!afterIssue(expires, date)) {
        return fail(`到期日“${expires}”必须晚于发行日期 ${date}`);
      }
      if (expires) input.expires = expires;
    } else {
      const principal = toNumber(cellAt(row, mapping.principal));
      if (principal === null || principal <= 0) {
        return fail(`${kind === 'safe' ? 'SAFE' : '可转债'}必须填写大于 0 的本金`);
      }
      if (Number.isNaN(principal) || principal > NUM_MAX) {
        return fail(`本金“${cellAt(row, mapping.principal)}”无效`);
      }
      input.principal = principal;
      const cap = num('cap', '估值上限');
      if (cap === null) return;
      input.valuationCap = cap;
      const discount = num('discount', '折扣', { max: 99 });
      if (discount === null) return;
      input.discount = discount;
      if (kind === 'safe') {
        const safeType = safeTypeFrom(cellAt(row, mapping.safeType));
        if (!safeType) {
          return fail(`未知的 SAFE 上限口径“${cellAt(row, mapping.safeType)}”（请填写 pre/投前 或 post/投后）`);
        }
        input.safeType = safeType;
      }
      if (kind === 'note') {
        const interest = num('interestRate', '年利率', { max: 50 });
        if (interest === null) return;
        input.interestRate = interest;
        const maturity = toISODate(cellAt(row, mapping.maturityDate), order);
        if (maturity === null) return fail(`无法识别债券到期日“${cellAt(row, mapping.maturityDate)}”`);
        if (!afterIssue(maturity, date)) {
          return fail(`债券到期日“${maturity}”必须晚于发行日期 ${date}`);
        }
        if (maturity) input.maturityDate = maturity;
      }
    }

    const planCell = cellAt(row, mapping.plan);
    if (kind === 'option' || kind === 'rsu') {
      const noun = kind === 'rsu' ? 'RSU 授予' : '期权授予';
      if (planCell && NO_PLAN.test(planCell)) {
        input.outsidePlan = true;
      } else if (planCell) {
        const named = plansByName.get(planCell.slice(0, PLAN_NAME_MAX).trim().toLowerCase()) || [];
        if (!named.length) {
          return fail(`未知的激励计划“${planCell}”——请先在“股份类别”中设立该计划，或填写“无”以作为计划外授予导入`);
        }
        if (named.length > 1) return fail(`存在 ${named.length} 个名为“${planCell}”的激励计划——请先重命名其中一个`);
        if (!planAccepts(named[0], kind, date)) return fail(planRefusal(named[0], kind, date).replace(/[。.]$/, ''));
        input.planId = named[0].id;
      } else if (plans.length) {
        const { planId, candidates } = resolvePlan({ kind, date, grantDate: date }, plans);
        if (planId) {
          const inferred = plans.find((p) => p.id === planId);
          if (!planAccepts(inferred, kind, date)) return fail(planRefusal(inferred, kind, date).replace(/[。.]$/, ''));
          input.planId = planId;
        }
        else if (candidates.length > 1) {
          return fail(`有 ${candidates.length} 个激励计划可承接此${noun}（${candidates.map((p) => p.name).join('、')}）：请在“激励计划”列明确指定，或填写“无”作为计划外授予`);
        } else {
          return fail(`当前无激励计划可承接日期为 ${date} 的${noun}：请在“激励计划”列填写“无”以作为计划外授予导入`);
        }
      }
    } else if (planCell) {
      const noun = kind === 'shares' ? '股份' : kind === 'warrant' ? '认股权证' : kind === 'safe' ? 'SAFE' : '可转债';
      return fail(`${noun}不属于股权激励计划授予范畴，请将“激励计划”列留空`);
    }

    try {
      for (const [key, validate] of Object.entries({ proRata: validateProRata, mfn: validateMFN, dividendEvents: validateDividendEvents, economicBasis: validateBasis })) {
        const raw = cellAt(row, mapping[key]);
        if (!raw) continue;
        if (key === 'mfn' && kind !== 'safe' && kind !== 'note') return fail('MFN 条款仅适用于 SAFE 或可转债');
        if ((key === 'economicBasis' || key === 'dividendEvents') && kind !== 'shares') return fail('股息与经济基数条款仅适用于股份凭证');
        input[key] = validate(JSON.parse(raw));
        if (key === 'mfn' && input.mfn.elections.length) return fail('不能通过 CSV 导入 MFN 选用记录：请先录入 MFN 条款，再于证券详情面板执行选用');
      }
    } catch (err) { return fail(`融资条款格式无效：${err.message}`); }
    if (repeats(input)) repeated += 1;
    creates.push(input);
  });

  const latest = [...splits].sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  const presplit = latest ? creates.filter((c) => c.date && c.date < latest.date).length : 0;
  return { creates, newClasses: [...newClasses], errors, repeated, presplit: presplit ? { rows: presplit, split: latest } : null };
}

/* ---------- Templates ---------- */

export const STAKEHOLDER_TEMPLATE = [
  ['姓名/名称', '电子邮箱', '类型'],
  ['陈明雅', 'chenmingya@example.com', '创始人'],
  ['新星创投', '', '投资人'],
  ['周子昂', 'zhouziang@example.com', '员工'],
  ['苏婉清', 'suwanqing@example.com', '员工'],
];

export const SECURITY_TEMPLATE = [
  ['股东/持股人', '证券类型', '股份类别', '股数/数量', '每股发行价', '行权价',
    '本金/投资额', '估值上限', '折扣（%）', '年利率（%）', 'SAFE 上限口径', '日期',
    '归属期（月）', '悬崖期（月）', '归属起始日', '到期日', '债券到期日', '83(b) 申报日期', '激励计划',
    '优先认购权 JSON', 'MFN JSON', '股息事件 JSON', '经济基数 JSON'],
  ['陈明雅', '股份', '普通股', '4000000', '0.0001', '', '', '', '', '', '', '2023-05-20', '48', '12', '', '', '', '2023-06-02', '', '', '', '', ''],
  ['周子昂', '期权', '', '120000', '', '0.09', '', '', '', '', '', '2024-07-01', '48', '12', '', '2034-07-01', '', '', '', '', '', '', ''],
  ['苏婉清', 'RSU', '普通股', '20000', '', '', '', '', '', '', '', '2026-01-15', '48', '12', '', '', '', '', '', '', '', '', ''],
  ['新星创投', 'SAFE', '', '', '', '', '250000', '8000000', '20', '', 'post', '2025-11-05', '', '', '', '', '', '', '', '', '', '', ''],
  ['新星创投', '可转债', '', '', '', '', '150000', '10000000', '15', '8', '', '2026-02-01', '', '', '', '', '2027-08-01', '', '', '', '', '', ''],
];

/**
 * The classes a planned import would take past their authorized count, one
 * `{ name, issued, authorized, over }` each, from the certificates the plan
 * creates - summed per class, against the class as it stands. A class the
 * file names that is not on file yet has no count to run past, and a name
 * that matches two classes was refused by the planner already.
 */
export function authorizedOverruns(db, creates) {
  const byName = new Map();
  for (const c of creates) {
    if (c.kind !== 'shares' || !c.className) continue;
    const key = c.className.toLowerCase();
    byName.set(key, (byName.get(key) || 0) + Math.max(0, Math.round(Number(c.quantity) || 0)));
  }
  const out = [];
  for (const [key, quantity] of byName) {
    const named = (db.classes || []).filter((c) => c.name.toLowerCase() === key);
    if (named.length !== 1) continue;
    const hit = authorizedOverrun(db, named[0].id, quantity);
    if (hit && hit.over > 0) out.push(hit);
  }
  return out;
}
