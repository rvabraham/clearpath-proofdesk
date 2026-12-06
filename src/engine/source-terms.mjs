const rate = '(\\d{1,3}(?:\\.\\d{1,3})?)\\s*%';
const rateOnly = new RegExp('^' + rate + '(?:\\s+(fixed|variable))?$', 'i');
const rangeOnly = new RegExp('^(\\d{1,3}(?:\\.\\d{1,3})?)\\s*%?\\s*(?:[–—-]|to)\\s*' + rate + '(?:\\s+(fixed|variable))?$', 'i');
const csvCell = '(?:"((?:[^"]|"")*)"|([^,"]*))';
const csvRow = new RegExp('^\\s*' + csvCell + '\\s*,\\s*' + csvCell + '\\s*$');
const sourceLabels = {
  'interest rate': 'interestRate', 'note rate': 'interestRate', 'nominal interest rate': 'interestRate',
  apr: 'apr', 'annual percentage rate': 'apr', 'ongoing apr': 'apr', 'regular apr': 'apr',
  'purchase apr': 'apr', 'ongoing purchase apr': 'apr', 'regular purchase apr': 'apr', 'variable apr': 'apr',
  'apr range': 'apr', 'purchase apr range': 'apr', 'annual percentage rate range': 'apr',
  'minimum apr': 'minApr', 'min apr': 'minApr', 'maximum apr': 'maxApr', 'max apr': 'maxApr',
  'intro apr': 'introApr', 'introductory apr': 'introApr', 'intro purchase apr': 'introApr',
  'introductory purchase apr': 'introApr', 'promotional apr': 'introApr',
  'intro period': 'introMonths', 'introductory period': 'introMonths', 'promotional period': 'introMonths',
  'intro duration': 'introMonths', 'intro apr period': 'introMonths',
  'loan term': 'loanTerm', term: 'loanTerm', 'repayment term': 'loanTerm',
  'rate type': 'rateType', 'interest rate type': 'rateType', 'annual fee': 'annualFee',
};

function columns(text) {
  const labeled = text.match(/^([^:=\t]+?)\s*[:=\t]\s*(.+)$/);
  if (labeled) return [labeled[1], labeled[2]];
  const row = text.match(csvRow);
  if (!row) return [];
  return [row[1] ?? row[2], row[3] ?? row[4]].map((cell) => cell.replace(/""/g, '"').trim());
}

function parseValue(key, text, product, label) {
  if (key === 'annualFee' && product === 'credit-card') {
    if (/^(?:no annual fee|none|no|zero)$/i.test(text)) return [[key, 0]];
    const fee = text.match(/^\$\s*(\d{1,6}(?:\.\d{1,2})?)$|^USD\s+(\d{1,6}(?:\.\d{1,2})?)$/i);
    if (fee && Number(fee[1] ?? fee[2]) <= 100000) return [[key, Number(fee[1] ?? fee[2])]];
  }
  if (key === 'rateType' && /^(?:fixed|variable)(?:[ -]rate)?$/i.test(text)) {
    return [[key, text.toLowerCase().split(/[ -]/)[0]]];
  }
  if (key === 'loanTerm' && product !== 'credit-card') {
    const term = text.match(/^(\d{1,3})(?:[\s-]+)(years?|months?)$/i);
    if (term && Number(term[1]) > 0 && Number(term[1]) <= 600) {
      return [[term[2].toLowerCase().startsWith('year') ? 'termYears' : 'termMonths', Number(term[1])]];
    }
  }
  if (key === 'introMonths' && product === 'credit-card') {
    const months = text.match(/^(\d{1,3})\s+months?$/i);
    if (months && Number(months[1]) > 0 && Number(months[1]) <= 600) return [[key, Number(months[1])]];
  }
  if (key === 'apr') {
    const range = text.match(rangeOnly);
    if (range && Number(range[1]) <= Number(range[2]) && Number(range[2]) <= 100) {
      const type = range[3]?.toLowerCase() ?? (label === 'variable apr' ? 'variable' : null);
      return [['minApr', Number(range[1])], ['maxApr', Number(range[2])], ...(type ? [['rateType', type]] : [])];
    }
    if (label.endsWith('range')) return [];
  }
  if (['apr', 'minApr', 'maxApr'].includes(key) || (key === 'interestRate' && product !== 'credit-card') ||
    (key === 'introApr' && product === 'credit-card')) {
    const match = text.match(rateOnly);
    if (match && Number(match[1]) <= 100) {
      const type = match[2]?.toLowerCase() ?? (label === 'variable apr' ? 'variable' : null);
      return [[key, Number(match[1])], ...(type && key !== 'introApr' ? [['rateType', type]] : [])];
    }
  }
  return [];
}

export function parseSourceTerms(sourceText, product) {
  const byKey = new Map();
  const unknowns = [];
  const uncertain = new Set();
  const source = typeof sourceText === 'string' ? sourceText : '';
  for (const [index, quote] of source.replace(/^\uFEFF/, '').split(/\r\n?|\n/).entries()) {
    if (!quote.trim()) continue;
    const line = index + 1;
    const [rawLabel, value] = columns(quote.trim());
    const label = rawLabel?.toLowerCase().replace(/\s+/g, ' ').trim();
    if (['term', 'field', 'label'].includes(label) && /^value$/i.test(value)) continue;
    const key = Object.hasOwn(sourceLabels, label) ? sourceLabels[label] : null;
    const candidates = key ? parseValue(key, value.trim(), product, label) : [];
    if (!candidates.length) {
      unknowns.push({ quote, line, reason: key ? 'Unsupported value or unit for this label and product.' : 'Unrecognized labeled source term.' });
      if (key) {
        for (const affected of key === 'apr' ? ['apr', 'minApr', 'maxApr'] : key === 'loanTerm' ? ['termYears', 'termMonths'] : [key]) {
          uncertain.add(affected);
        }
      }
    }
    for (const [fact, candidate] of candidates) {
      if (!byKey.has(fact)) byKey.set(fact, []);
      byKey.get(fact).push({ key: fact, value: candidate, quote, line });
    }
  }
  const reversedRange = byKey.get('minApr')?.[0].value > byKey.get('maxApr')?.[0].value;
  const terms = [];
  for (const [key, rows] of byKey) {
    if (uncertain.has(key) || new Set(rows.map((row) => row.value)).size > 1 || (reversedRange && ['minApr', 'maxApr'].includes(key))) {
      for (const { quote, line } of rows) unknowns.push({ quote, line, reason: 'Conflicting values for ' + key + '.' });
    } else {
      terms.push(rows[0]);
    }
  }
  unknowns.sort((a, b) => a.line - b.line);
  return { facts: Object.fromEntries(terms.map(({ key, value }) => [key, value])), terms, unknowns };
}
