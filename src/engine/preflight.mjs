const REG_Z = 'https://www.consumerfinance.gov/rules-policy/regulations/1026/24/#c';
const FIELDS = ['headline', 'body', 'disclosure'];
const PERCENT = String.raw`(\d{1,3}(?:\.\d{1,3})?)\s*%`;
const INTRO = String.raw`(?:intro(?:ductory)?|promotional)`;
const APR = String.raw`(?:APR\b|annual percentage rate\b)`;
const RANGE_VALUES = String.raw`\b(\d{1,3}(?:\.\d{1,3})?)\s*%?\s*(?:[–—-]|\bto\b)\s*${PERCENT}`;
const RANGES = [
  new RegExp(String.raw`${RANGE_VALUES}\s*(?:(?:fixed|variable)\s+)?${APR}`, 'gi'),
  new RegExp(String.raw`\b${APR}\s*(?:range\s*)?[:=]\s*${RANGE_VALUES}`, 'gi'),
];
const APR_AFTER = new RegExp(String.raw`\b(?:(${INTRO})\s+)?${PERCENT}\s*(?:(${INTRO})\s+)?(?:(?:fixed|variable)\s+)?${APR}`, 'gi');
const APR_BEFORE = new RegExp(String.raw`\b(${INTRO}\s+)?${APR}\s*[:=]?\s*${PERCENT}`, 'gi');
const INTEREST = new RegExp(String.raw`\b${PERCENT}\s*(?:(?:fixed|variable)\s+)?(?:interest rate|rate)\b|\b(?:interest rate|note rate)\s*[:=]\s*${PERCENT}`, 'gi');
const LABELS = {
  interestRate: 'Interest rate', apr: 'APR', introApr: 'Intro APR', introMonths: 'Intro period',
  annualFee: 'Annual fee', termYears: 'Term', termMonths: 'Term', rateType: 'Rate type',
  minApr: 'Minimum APR', maxApr: 'Maximum APR',
};

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = new Date(value);
  return !Number.isNaN(time.valueOf()) && time.toISOString().slice(0, 10) === value;
}

function scan(text, product, live) {
  const claims = [];
  const percentages = [...text.matchAll(/\b\d+(?:\.\d+)?\s*(?:%|percent\b)/gi)];
  const recognized = new Set();
  const ambiguous = (m) => live && (
    /(?:[-+]\s*)$/.test(text.slice(0, m.index)) ||
    /\b(?:not|never|previously|formerly|excluding|instead of)\b/i.test(text.slice(Math.max(0, m.index - 26), m.index))
  );
  for (const range of RANGES) {
    for (const match of text.matchAll(range)) {
      if (!ambiguous(match)) claims.push(['minApr', Number(match[1]), match[0]], ['maxApr', Number(match[2]), match[0]]);
      for (const p of percentages) {
        if (p.index >= match.index && p.index + p[0].length <= match.index + match[0].length) {
          recognized.add(p.index);
          if (ambiguous(match)) claims.push([null, null, p[0]]);
        }
      }
    }
  }
  for (const [pattern, extract] of [
    [APR_AFTER, (m) => [m[1] || m[3] ? 'introApr' : 'apr', m[2]]],
    [APR_BEFORE, (m) => [m[1] ? 'introApr' : 'apr', m[2]]],
    [INTEREST, (m) => ['interestRate', m[1] ?? m[2]]],
  ]) {
    for (const m of text.matchAll(pattern)) {
      const offset = m.index + m[0].search(/\d/);
      if (recognized.has(offset)) continue;
      recognized.add(offset);
      const prefix = text.slice(Math.max(0, m.index - 32), m.index);
      const suffix = text.slice(m.index + m[0].length);
      const [key, value] = extract(m);
      const qualifiedExactRate = /(?:\b(?:as low as|starting at|up to|from|between|min(?:imum)?|max(?:imum)?)\s*)$/i.test(prefix) ||
        /^\s*(?:[–—-]|\bto)\s*\d/.test(suffix) ||
        (product === 'credit-card' && key === 'apr' && /^\s+for\s+(?:the first\s+)?\d/i.test(suffix));
      if (ambiguous(m) || (live && (keyIsUnlabeledRate(m[0]) || qualifiedExactRate))) {
        claims.push([null, null, m[0]]);
        continue;
      }
      claims.push([key, Number(value), m[0]]);
    }
  }
  function collect(pattern, key, format = Number) {
    for (const m of text.matchAll(pattern)) claims.push(ambiguous(m) ? [null, null, m[0]] : [key, format(m[1] ?? m[2]), m[0]]);
  }
  if (product === 'credit-card') {
    if (!live || claims.some(([key]) => key === 'introApr') || /\bintro(?:ductory)?\s+(?:apr|rate|period)\b/i.test(text)) {
      collect(live ? /\b(?:for(?: the first)?|first)\s+(\d{1,3})\s+months?\b/gi
        : /\b(?:for(?: the first)?|first)\s+(\d{1,3})\s+(?:billing cycles|months?)\b/gi, 'introMonths');
    }
    collect(/\b(?:intro period is |intro period:\s*)(\d{1,3})\s+months?\b/gi, 'introMonths');
    collect(/\$\s*(\d+(?:\.\d{1,2})?)\s+annual fee\b/gi, 'annualFee');
    for (const m of text.matchAll(/\b(?:no|zero)\s+annual fee\b/gi)) claims.push(['annualFee', 0, m[0]]);
  } else {
    collect(live ? /\b(\d{1,3})[ -]years?(?=\s+(?:loan|mortgage|term|fixed|variable)\b)|\bloan term:\s*(\d{1,3})\s+years?\b/gi
      : /\b(\d{1,2})[ -]years?\b/gi, 'termYears');
    collect(live ? /\b(\d{1,3})[ -]months?(?=\s+(?:loan|term)\b)|\bloan term:\s*(\d{1,3})\s+months?\b/gi
      : /\b(\d{1,3})[ -]months?\b/gi, 'termMonths');
  }
  collect(/\b(fixed|variable)(?:[- ](?:interest rate|rate|APR|mortgage|loan)\b|(?=\s+(?:for|throughout)\b))/gi,
    'rateType', (value) => value.toLowerCase());
  return { claims, unrecognized: percentages.filter((p) => !recognized.has(p.index)) };
}

function keyIsUnlabeledRate(quote) {
  return /\brate$/i.test(quote) && !/\b(?:interest|note)\s+rate$/i.test(quote) && !/\binterest rate\s*[:=]/i.test(quote);
}

export function isCurrentSource(doc, product, asOf) {
  return doc.product === product && isDate(doc.issuedOn) && isDate(doc.effectiveOn) &&
    doc.issuedOn <= asOf && doc.effectiveOn <= asOf &&
    (doc.kind === 'provided' && doc.expiresOn === null || isDate(doc.expiresOn) && doc.expiresOn >= asOf);
}

export function preflight(version, evidenceDocs, {
  product = version.product, asOf = new Date().toISOString().slice(0, 10),
  sourceMode = evidenceDocs.some((doc) => doc.kind === 'provided' && version.evidenceIds?.includes(doc.id)) ? 'live' : 'legacy',
  confirmedSourceIds = [],
} = {}) {
  const attached = evidenceDocs.filter((doc) => version.evidenceIds?.includes(doc.id));
  const live = sourceMode === 'live';
  const eligible = (doc) => live ? doc.kind === 'provided' : sourceMode === 'legacy' || doc.kind === 'fictional';
  const active = attached.filter((doc) => eligible(doc) && isCurrentSource(doc, product, asOf));
  const findings = [];
  const unique = new Set();
  function finding(status, title, detail, extra = {}) {
    findings.push({
      id: 'check-' + (findings.length + 1), status, title, detail, key: null,
      quote: null, field: null, sourceId: null, sourceIds: [], expected: null, actual: null,
      reference: null, ...extra,
    });
  }
  for (const field of FIELDS) {
    const { claims, unrecognized } = scan(version[field] ?? '', product, live);
    for (const [key, actual, quote] of claims) {
      if (key === null) {
        unrecognized.push({ 0: quote });
        continue;
      }
      const dedupeKey = key + ':' + actual;
      if (unique.has(dedupeKey)) continue;
      unique.add(dedupeKey);
      const sources = active.filter((doc) => doc.facts?.[key] !== undefined);
      const actualDisplay = display(key, actual);
      const extra = { key, quote, field, actual, reference: 'Proofdesk source-check policy' };
      if (sources.length === 0) {
        const detail = active.length > 0
          ? 'No active attached source lists this fact for the selected product.'
          : attached.length > 0
            ? 'No attached source is current for this product on ' + asOf + '. ' + attached.map((doc) =>
              doc.reference + (!eligible(doc) ? ' is not a supported source for this workspace check'
                : doc.product !== product ? ' is for a different product'
                : !isDate(doc.issuedOn) || !isDate(doc.effectiveOn) || !(doc.expiresOn === null && doc.kind === 'provided' || isDate(doc.expiresOn)) ? ' has incomplete or invalid dates'
                : doc.expiresOn !== null && doc.expiresOn < asOf ? ' expired on ' + doc.expiresOn
                : doc.issuedOn > asOf ? ' is dated ' + doc.issuedOn
                : ' becomes effective on ' + doc.effectiveOn)).join('; ') + '.'
            : 'Attach a dated source for the selected product that lists this fact.';
        finding('insufficient-evidence', 'Cannot substantiate ' + LABELS[key].toLowerCase(), detail,
          { ...extra, sourceId: attached.length === 1 ? attached[0].id : null, sourceIds: attached.map((doc) => doc.id) });
        continue;
      }
      if (new Set(sources.map((doc) => doc.facts[key])).size > 1) {
        finding('insufficient-evidence', 'Conflicting sources for ' + LABELS[key].toLowerCase(),
          sources.map((doc) => doc.reference + ': ' + display(key, doc.facts[key])).join('; ') + '. Resolve the conflicting documents before approval.',
          { ...extra, sourceIds: sources.map((doc) => doc.id) });
        continue;
      }
      const source = sources[0];
      const expected = source.facts[key];
      const sourceLabel = source.reference + ' (issued ' + source.issuedOn + ')';
      const matches = expected === actual;
      const pending = live && matches && sources.some((doc) => !confirmedSourceIds.includes(doc.id));
      const sourceTerms = sources.flatMap((doc) => (doc.terms ?? []).filter((term) => term.key === key)
        .map((term) => ({ ...term, sourceId: doc.id })));
      finding(pending ? 'manual-review' : matches ? 'matched' : 'mismatch',
        LABELS[key] + (pending ? ' aligns with parsed source; confirm applicability' : matches ? ' matches source' : ' does not match source'),
        pending ? actualDisplay + ' appears in ' + sourceLabel + '. Confirm the quote and that the source applies to this offer.'
          : matches ? actualDisplay + ' is supported by ' + sourceLabel + '.'
          : 'The creative says ' + actualDisplay + '; ' + sourceLabel + ' lists ' + display(key, expected) + '.',
        { ...extra, sourceId: source.id, sourceIds: sources.map((doc) => doc.id), sourceTerms, expected, requiresSourceConfirmation: pending });
    }
    for (const match of unrecognized) {
      finding('manual-review', 'Unclassified percentage',
        'The check could not classify this percentage. Confirm what it describes and verify its source.',
        { field, quote: match[0] });
    }
  }
  if (unique.size === 0 && active.length === 0) {
    finding('insufficient-evidence', 'No current evidence attached',
      'Attach a dated, current source for the selected product before approval.',
      { reference: 'Proofdesk demo source-check policy' });
  }
  if (live && unique.size === 0) {
    finding('manual-review', 'No supported terms recognized',
      'Nothing in this creative was automatically substantiated. Review the complete copy and relevant source manually.');
  }
  const has = (key) => [...unique].some((value) => value.startsWith(key + ':'));
  if (product === 'mortgage' && has('interestRate') && !has('apr')) {
    const interest = findings.find((item) => item.key === 'interestRate');
    finding('missing-disclosure', 'Mortgage APR is missing',
      'The copy states a simple interest rate but does not show a labeled APR. Add the APR and review how it is presented.',
      { key: 'apr', field: interest.field, quote: interest.quote, reference: REG_Z });
  }
  if (product === 'credit-card' && has('introApr')) {
    if (!has('introMonths')) {
      finding('missing-disclosure', 'Intro period is missing', 'State how long the advertised introductory APR lasts.',
        { reference: 'Proofdesk demo disclosure checklist' });
    }
    if (!has('apr') && !has('minApr')) {
      finding('missing-disclosure', 'Ongoing APR is missing', 'State the APR that applies after the introductory period.',
        { reference: 'Proofdesk demo disclosure checklist' });
    }
  }
  finding('manual-review', 'Review presentation and full context',
    'Review all copy, including unsupported wording, restrictions, eligibility, prominence and proximity. A matching term does not verify the rest of the creative or determine legal compliance.',
    { reference: product === 'mortgage' ? REG_Z : null });
  return findings;
}

function display(key, value) {
  if (key.endsWith('Apr') || key === 'apr' || key === 'interestRate') return value + '%';
  if (key === 'annualFee') return '$' + value;
  if (key === 'termYears') return value + ' years';
  if (key === 'introMonths' || key === 'termMonths') return value + ' months';
  return String(value);
}
