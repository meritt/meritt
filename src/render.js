import { readFile, writeFile } from 'node:fs/promises';
import profile from '../data/profile.json' with { type: 'json' };
import stats from '../data/stats.json' with { type: 'json' };

const themes = {
  dark: {
    paper: '#161614',
    edge: '#343331',
    ink: '#f0eeea',
    accent: '#00aee8',
    muted: '#41403e'
  },
  light: {
    paper: '#fdfcf8',
    edge: '#e2e1dd',
    ink: '#343331',
    accent: '#007da8',
    muted: '#bcbab7'
  }
};

const fonts = {
  art: { size: 10, weight: 700, leading: 10 },
  title: { size: 16, weight: 700, leading: 38 },
  heading: { size: 14, weight: 700, leading: 24, space: 14 },
  row: { size: 16, weight: 400, leading: 22 },
  list: { size: 14, weight: 400, leading: 18 }
};

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

const width = 1060;
const margin = 28;
const split = 418;
const top = 38;
const gap = 38;
const end = width - margin;
const side = split - gap;

const { login, name, about, sections, aside } = profile;
const intro = { Name: name, ...about };

const plain = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 });

const round = value => Math.round(value * 100) / 100;
const escape = value => value.replace(/[&<>]/g, char => entities[char]);
const advance = font => fonts[font].size * 0.62;
const length = value => value.replace(/\p{Emoji_Presentation}/gu, '  ').length;
const measure = (font, value) => (length(value) + 1) * advance(font);

function chunk(items, size) {
  const groups = Object.groupBy(items, (_, index) => Math.floor(index / size));

  return Object.values(groups);
}

function count(key) {
  const value = stats[key];

  if (!Number.isSafeInteger(value)) {
    throw new Error(`Statistic ${key} is missing`);
  }

  return value < 100_000 ? plain.format(value) : compact.format(value);
}

function fill(value) {
  const content = [value].flat().join(', ');

  return content.replace(/\{(\w+)\}/g, (_, key) => count(key));
}

function wrap(value, limit) {
  const [first, ...rest] = value.split(' ');
  const lines = [first];

  for (const word of rest) {
    const longer = `${lines.at(-1)} ${word}`;

    if (length(longer) <= limit) {
      lines[lines.length - 1] = longer;
    } else {
      lines.push(word);
    }
  }

  return lines;
}

function text(kind, x, y, value, accent = '') {
  const prefix = accent && `<tspan class="accent">${escape(accent)}</tspan>`;

  return `<text class="${kind}" x="${round(x)}" y="${y}">${prefix}${escape(value)}</text>`;
}

function path(kind, from, to, y) {
  return `<path class="${kind}" d="M${round(from)} ${y}H${round(to)}"/>`;
}

function line(font, x, value) {
  const draw = y => [text(font, x, y, value)];

  return { font, draw };
}

function heading(font, x, to, value, accent = '') {
  const from = x + measure(font, accent + value);
  const draw = y => [text(font, x, y, value, accent), path('rule', from, to, y - 5)];

  return { font, draw };
}

function cell(left, right, y, label, value) {
  const from = left + measure('row', label);
  const to = right - measure('row', value);

  if (from >= to) {
    throw new Error(`${label} ${value} does not fit into its row`);
  }

  return [
    text('row accent', left, y, label),
    path('dots', from, to, y - 1),
    text('row end', right, y, value)
  ];
}

function row(entries) {
  const step = (end - split + gap) / entries.length;

  const draw = y =>
    entries.flatMap(([label, value], index) => {
      const left = split + step * index;
      const right = left + step - gap;

      return cell(left, right, y, `${label}:`, fill(value));
    });

  return { font: 'row', draw };
}

function stack(start, items) {
  const elements = [];
  let next = start;
  let bottom = start;

  for (const { font, draw } of items) {
    const { leading, space = 0 } = fonts[font];

    bottom = next + space;
    next = bottom + leading;
    elements.push(...draw(bottom));
  }

  return { elements, bottom };
}

function details() {
  const header = heading('title', split, end, '@github', login);
  const facts = chunk(Object.entries(intro), 1).map(row);

  const groups = sections.flatMap(({ title, rows, columns = 1 }) => [
    heading('heading', split, end, title),
    ...chunk(Object.entries(rows), columns).map(row)
  ]);

  return stack(top, [header, ...facts, ...groups]);
}

function picture(portrait) {
  const lines = portrait.map(value => line('art', margin, value));

  return stack(top + fonts.title.leading, lines);
}

function notes() {
  const limit = Math.floor((side - margin) / advance('list'));

  const groups = Object.entries(aside).flatMap(([title, value]) => [
    heading('heading', margin, side, title),
    ...wrap(fill(value), limit).map(words => line('list', margin, words))
  ]);

  return stack(0, groups);
}

function summary() {
  return [intro, ...sections.map(({ rows }) => rows), aside]
    .flatMap(Object.entries)
    .map(([label, value]) => `${label}: ${fill(value)}`)
    .join('. ');
}

function style({ paper, edge, ink, accent, muted }) {
  const family = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const dash = `0 ${advance('row')}`;

  const sizes = Object.entries(fonts).map(
    ([font, { size, weight }]) => `.${font} { font-size: ${size}px; font-weight: ${weight} }`
  );

  return [
    `text { font-family: ${family}; white-space: pre; fill: ${ink} }`,
    ...sizes,
    `.frame { fill: ${paper}; stroke: ${edge} }`,
    `.rule { stroke: ${muted}; stroke-dasharray: 2 5 }`,
    `.dots { stroke: ${muted}; stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: ${dash} }`,
    `.accent { fill: ${accent} }`,
    '.end { text-anchor: end }'
  ].join('\n');
}

function render(palette, portrait) {
  const main = details();
  const art = picture(portrait);
  const list = notes();

  const bottom = Math.max(main.bottom, art.bottom + fonts.heading.leading + list.bottom);
  const height = bottom + top;
  const size = `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} role="img" aria-labelledby="title description">`,
    `<title id="title">${escape(`${name} (@${login})`)}</title>`,
    `<desc id="description">${escape(summary())}</desc>`,
    `<style>\n${style(palette)}\n</style>`,
    `<rect class="frame" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="14"/>`,
    ...main.elements,
    ...art.elements,
    `<g transform="translate(0 ${bottom - list.bottom})">`,
    ...list.elements,
    '</g>',
    '</svg>\n'
  ].join('\n');
}

for (const [theme, palette] of Object.entries(themes)) {
  const source = new URL(`../data/portrait/${theme}.txt`, import.meta.url);
  const target = new URL(`../assets/${theme}.svg`, import.meta.url);
  const portrait = await readFile(source, 'utf8');

  await writeFile(target, render(palette, portrait.trimEnd().split('\n')));
}
