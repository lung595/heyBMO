// Numbers, times, units and codes in French words, for the sentences BMO says in French: what say-block.ts does in
// English for the other voices.

export const ONES =
  'zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf'.split(
    ' ',
  );
export const TENS = ' dix vingt trente quarante cinquante soixante'.split(' ');
export function frenchWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) {
    // 70 to 79 go on from sixty, 80 to 99 from four times twenty
    const tens = n < 70 ? Math.floor(n / 10) : n < 80 ? 6 : 8;
    const rest = n - tens * 10;
    if (tens === 8) return rest ? `quatre-vingt-${ONES[rest]}` : 'quatre-vingts';
    return TENS[tens] + (rest ? `${rest === 1 || rest === 11 ? ' et ' : '-'}${ONES[rest]}` : '');
  }
  for (const [v, name] of [
    [1e9, 'milliard'],
    [1e6, 'million'],
    [1e3, 'mille'],
    [100, 'cent'],
  ] as const) {
    if (n < v) continue;
    const [q, rest] = [Math.floor(n / v), n % v];
    const s = q > 1 && (v >= 1e6 || (v === 100 && !rest)) ? 's' : '';
    // "mille" and "cent" alone for one; no s before "mille" ("quatre-vingt mille")
    const many = v >= 1e6 ? frenchWords(q) : q === 1 ? '' : frenchWords(q).replace(/(vingt|cent)s$/, '$1');
    return `${many} ${name}${s} ${rest ? frenchWords(rest) : ''}`.trim();
  }
  return '';
}

const digits = (d: string) => [...d].map((c) => ONES[Number(c)]).join(' ');
const whole = (d: string) => (d.length > 9 || /^0\d/.test(d) ? digits(d) : frenchWords(Number(d)));
const ordinal = (d: string) =>
  `${whole(d)
    .replace(/(vingt|cent)s$/, '$1')
    .replace(/cinq$/, 'cinqu')
    .replace(/neuf$/, 'neuv')
    .replace(/e$/, '')}ième`;

// The units' symbols after a number, and their names: (s) from two on
const UNITS = (
  [
    ['km/h', 'kilomètre(s) par heure'],
    ['kWh', 'kilowattheure(s)'],
    ['[Kk](?:io|[oB])', 'kilooctet(s)'],
    ['M(?:io|[oB])', 'mégaoctet(s)'],
    ['G(?:io|[oB])', 'gigaoctet(s)'],
    ['T(?:io|[oB])', 'téraoctet(s)'],
    ['MHz', 'mégahertz'],
    ['GHz', 'gigahertz'],
    ['Hz', 'hertz'],
    ['h', 'heure(s)'],
    ['mins?|mn', 'minute(s)'],
    ['s', 'seconde(s)'],
    ['ms', 'milliseconde(s)'],
    ['°C?', 'degré(s)'],
    ['km', 'kilomètre(s)'],
    ['cm', 'centimètre(s)'],
    ['mm', 'millimètre(s)'],
    ['m', 'mètre(s)'],
    ['kg', 'kilo(s)'],
    ['g', 'gramme(s)'],
    ['W', 'watt(s)'],
    ['€', 'euro(s)'],
    ['\\$', 'dollar(s)'],
    ['%', 'pour cent'],
  ] as const
).map(([symbol, name]) => [new RegExp(`(\\d+(?:[.,]\\d+)?) ?(?:${symbol})(?![\\p{L}\\p{N}])`, 'gu'), name] as const);
const MONTH = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';
// what BMO counts that takes "une": "vingt et une minutes"
const FEMININE =
  'heure|minute|(?:milli)?seconde|fois|journée|semaine|année|chanson|page|mise|notification|fenêtre|image|erreur|appli|application|alarme|photo|vidéo|ligne|piste|playlist';

export function frenchNumbers(text: string): string {
  let t = text
    .replace(/\s+/g, ' ') // the narrow and no-break spaces of French typography too
    .replace(/\b\d+(?:\.\d+){2,}\b/g, (m) => m.split('.').map(whole).join(' point ')) // 192.168.1.254
    .replace(/\b\d{1,3}(?: \d{3})+\b/g, (m) => m.replaceAll(' ', '')) // 12 345
    .replace(/(^|[ (])[-−](?=\d)/g, '$1moins ')
    .replace(/(?<![\d-])(\d{1,3})-(?=\d{1,3}(?![\d-]))/g, '$1 à ') // 10-15 °C
    .replace(
      /\b(\d{1,2})(?: ?h ?|:)([0-5]\d)(?: ?(?:min|mn))?(?![\p{L}\p{N}])/gu, // 14 h 05, 9:30, not "étape 2 : 30"
      (_, h, m) => `${+h} heure${+h > 1 ? 's' : ''}${+m ? ` ${+m}` : ''}`,
    )
    .replace(new RegExp(`\\b1(?:er(?!\\p{L})|(?= (?:${MONTH})(?!\\p{L})))`, 'gu'), 'premier')
    .replace(/\b1(?:re|ère)(?!\p{L})/gu, 'première')
    .replace(/\b(\d+)(?:[èe]|i?[èe]me)(?!\p{L})/gu, (_, n) => ordinal(n));
  for (const [re, name] of UNITS)
    t = t.replace(
      re,
      (_, n: string) => `${n} ${name.replace('(s)', Number.parseFloat(n.replace(',', '.')) < 2 ? '' : 's')}`,
    );
  return t
    .replace(
      /\b(\d+)[.,](\d+)\b/g, // 4,2
      (_, a, b) => `${whole(a)} virgule ${b.length > 2 ? digits(b) : whole(b)}`,
    )
    .replace(new RegExp(`\\b\\d+(?= (?:${FEMININE})s?(?!\\p{L}))`, 'gu'), (n) => whole(n).replace(/\bun$/, 'une'))
    .replace(/\b([A-Za-z]+)-?(\d+)\b/g, (_, w, d) => `${w} ${d.length > 2 ? digits(d) : whole(d)}`) // Livebox-1234
    .replace(/\b(\d+)([A-Za-z]+)\b/g, (_, d, w) => `${whole(d)} ${w}`) // 5G
    .replace(/\d+/g, whole);
}
