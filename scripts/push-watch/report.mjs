// The push log as text for the owner's decision whether strict rules should be switched on.

const SHOWN = 100;
const REASONS = Object.freeze({
  'deletes-a-ref': 'deletes a branch or tag',
  tag: 'pushes a tag',
  'not-a-branch': 'neither a branch nor a tag',
  'protected-branch': 'goes to a protected or default branch',
  'not-a-fast-forward': 'rewrites pushed commits',
  'old-commit-missing': 'replaces a commit this copy does not have',
  'history-not-compared': 'the history could not be compared',
  'default-branch-unknown': 'may be the default branch, which is not known here',
});

const printable = (value) => String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 'es'}`;

function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

const refLine = ({ ref, kind, reason }) => `    ${printable(ref)}: ${printable(kind)}, ${REASONS[reason] ?? printable(reason)}`;

function refusedLines(push) {
  const refs = push.refs.filter(({ strict }) => strict === 'refuse');
  const hidden = push.refusedCount - refs.length;
  const grant = push.grant === 'matched' ? ' (a grant would have let it pass)' : '';
  return [
    `  ${printable(push.time)}  ${printable(push.repository)} -> ${printable(push.remote)}${grant}`,
    ...refs.map(refLine),
    ...(hidden > 0 ? [`    and ${hidden} more`] : []),
  ];
}

/**
 * @param {{records: object[], unreadable: number}} log
 * @param {boolean} all list every refused push instead of the newest
 */
export function renderReport({ records, unreadable }, all) {
  const broken = unreadable ? [`${unreadable} log lines could not be read.`] : [];
  if (!records.length) return ['No push has been logged yet.', ...broken].join('\n');
  const refused = records.filter(({ strict }) => strict === 'refuse');
  const refs = records.flatMap((record) => record.refs);
  const listed = all ? refused : refused.slice(-SHOWN);
  return [
    `${plural(records.length, 'push')} logged from ${printable(records[0].time)} to ${printable(records.at(-1).time)}.`,
    `Strict rules would have refused ${refused.length}, of which a grant would have covered ${refused.filter(({ grant }) => grant === 'matched').length}.`,
    'This version only watches: none of them was refused.',
    ...broken,
    '',
    'Refs by kind:',
    ...countBy(refs, ({ kind }) => kind).map(([kind, count]) => `  ${count}  ${printable(kind)}`),
    ...(refused.length ? [
      '',
      'Refused refs by reason:',
      ...countBy(refs.filter(({ strict }) => strict === 'refuse'), ({ reason }) => reason)
        .map(([reason, count]) => `  ${count}  ${REASONS[reason] ?? printable(reason)}`),
      '',
      'Pushes that strict rules would have refused:',
      ...(listed.length < refused.length ? [`  the newest ${listed.length} of ${refused.length}; --all lists every one`] : []),
      ...listed.flatMap(refusedLines),
    ] : []),
  ].join('\n');
}
