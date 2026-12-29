import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { makeTmp, rmTmp } from '../hooks/helpers.mjs';
import { onPrompt, onStop } from '../../scripts/ledger/queue/intake.mjs';
import { requestsOf } from '../../scripts/ledger/queue/replies.mjs';
import { queueCommand } from '../../scripts/ledger/queue/commands.mjs';
import { MAX_PARTS } from '../../scripts/ledger/queue/split.mjs';
import { readState } from '../../scripts/ledger/queue/state.mjs';
import { log, taskNote } from './queue-fixtures.mjs';

const tmps = [];
after(() => tmps.forEach(rmTmp));

/** One attended session with its own data folder and transcript. */
function world() {
  const data = makeTmp('doctrine-queue-split-');
  tmps.push(data);
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ATTENDED: '1' };
  const transcript = path.join(data, 's1.jsonl');
  fs.writeFileSync(transcript, '');
  const common = { session_id: 's1', transcript_path: transcript, cwd: 'C:/work' };
  return {
    env,
    write: (...records) => fs.appendFileSync(transcript, records.map((r) => `${JSON.stringify(r)}\n`).join('')),
    prompt: (prompt) => onPrompt({ ...common, hook_event_name: 'UserPromptSubmit', prompt }, env),
    stop: () => onStop({ ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'No change.' }, env),
    items: () => readState('s1', env)?.items ?? [],
  };
}

const MESSAGE = `Please also check why the start page loads slowly.
settings window:
* the save button is cut off on small screens
* rename "Profile" to "Account"
   * for example in the title
   * and in the menu
* the theme switch does not remember
  my choice after a restart,
  only after a reload

export page:
* add a CSV option
* the progress bar is missing

Thanks. Then ship a new version, please.`;

const PARTS = [
  'Please also check why the start page loads slowly.',
  'settings window: the save button is cut off on small screens',
  'settings window: rename "Profile" to "Account" - for example in the title - and in the menu',
  'settings window: the theme switch does not remember my choice after a restart, only after a reload',
  'export page: add a CSV option',
  'export page: the progress bar is missing',
  'Thanks. Then ship a new version, please.',
];

const partsOf = (text) => requestsOf(text)[0].parts ?? null;
const open = (w) => w.items().filter((i) => i.state !== 'split');

describe('a message that lists several requests', () => {
  test('is one item per request, with its heading and its details', () => {
    const w = world();
    const { line } = w.prompt(MESSAGE);
    assert.deepEqual(open(w).map((i) => i.text), PARTS);
    assert.deepEqual(w.items().map((i) => i.state), ['split', ...PARTS.map(() => 'new')]);
    assert.equal(w.items()[0].note, 'into q2-q8');
    assert.match(w.items()[0].text, /^Please also check why/);
    assert.match(line, /recorded q2-q8 \(a list, one item per request\)\./);
    assert.ok(line.length < 700, String(line.length));
  });
  test('is split once, whether the hook or the transcript sees it first', () => {
    const hooked = world();
    hooked.prompt(MESSAGE);
    hooked.write(log.owner(MESSAGE));
    hooked.stop();
    assert.equal(hooked.items().length, 8);
    const missed = world();
    missed.prompt(taskNote());
    missed.write(log.owner(MESSAGE));
    const { reason } = missed.stop();
    assert.match(reason, /Caught up from the transcript: q2-q8, which/);
    assert.equal(missed.items().length, 8);
  });
  test('numbers and other bullets count, with or without a heading', () => {
    assert.deepEqual(partsOf('1. Fix the login form\n2) Add a logout button'), ['Fix the login form', 'Add a logout button']);
    assert.deepEqual(partsOf('## Menu\n- fix the order\n\u2022 add icons'), ['Menu: fix the order', 'Menu: add icons']);
    assert.deepEqual(partsOf('Please fix these:\n- the icon is wrong\n- the tooltip is missing'), ['the icon is wrong', 'the tooltip is missing']);
  });
  test('announced plain lines keep their section and the error details they introduce', () => {
    const w = world();
    const error = String.raw`unpacking C:\cache\example.zip: failed to unpack archive`;
    const auto = 'got this errors for auto mode where it should automatically succeed:';
    const intro = 'Please apply the following changes so they do not get lost.';
    w.prompt(`${intro}

A few improvements:

local models modal:

show the model size
the download reports: Installing local search failed
${error}

settings modal:

I do not see the light blue palette in appearance
There should not be different options for dark and light palettes
update channel exists twice in the same section

environment config modal:

cannot select a ratio profile or code mode

session:

${auto}
Allow run node check.js?
Allow run node report.js?

The imperium-designated session working folder is for some reason outside of the sessions default working folder`);
    assert.deepEqual(open(w).map((item) => item.text), [
      intro,
      'local models modal: show the model size',
      `local models modal: the download reports: Installing local search failed ${error}`,
      'settings modal: I do not see the light blue palette in appearance',
      'settings modal: There should not be different options for dark and light palettes',
      'settings modal: update channel exists twice in the same section',
      'environment config modal: cannot select a ratio profile or code mode',
      `session: ${auto} Allow run node check.js? Allow run node report.js?`,
      'session: The imperium-designated session working folder is for some reason outside of the sessions default working folder',
    ]);
  });
  test('the two introductory paragraphs stay separate from the announced requests', () => {
    const review = 'I gave Claude these tasks, see what it has completed and finish off the rest in a wave:';
    const queue = 'with the mod that queues tasks so they don\u2019t get wasted, ensure that when parsing the following ' +
      'that they are saved as separate user requests. These should also be applied to the app';
    const sections = 'A few improvements:\n\nsettings modal:\n\nshow the palette\n\nsession:\n\nshow the folder';
    assert.deepEqual(partsOf(`${review}\n\n${queue}\n\n${sections}`), [
      review, queue, 'settings modal: show the palette', 'session: show the folder',
    ]);
  });
  test('a diagnostic cannot turn a vetoed heading into a request', () => {
    const sections = 'A few improvements:\neditor:\nadd undo\n\nsession:\nshow the folder';
    for (const heading of ['No action needed:', 'Examples:']) {
      assert.equal(partsOf(`${sections}\n${heading}\nAllow run node check.js?`), null, heading);
    }
  });
  test('short error labels stay with their diagnostics under the current section', () => {
    const error = String.raw`unpacking C:\cache\example.zip: failed to unpack archive`;
    const message = `A few improvements:

models:
Download errors:
${error}

session:
Auto mode errors:

Allow run node check.js?
Allow run node verify.js?
show the folder`;
    assert.deepEqual(partsOf(message), [
      `models: Download errors: ${error}`,
      'session: Auto mode errors: Allow run node check.js? Allow run node verify.js?',
      'session: show the folder',
    ]);
  });
  test('a veto in any paragraph before the announcement keeps the message whole', () => {
    const message = 'A few improvements:\neditor:\nadd undo\nshow the caret\npreview:\nshow line numbers';
    const veto = 'No action needed. These are already done.';
    assert.equal(partsOf(`${veto}\n\n${message}`), null);
    assert.equal(partsOf(`Release notes.\n\n${veto}\n\n${message}`), null);
    assert.equal(partsOf(`${veto}\n\nRelease notes.\n\n${message}`), null);
    assert.equal(partsOf(`Save these so they don't get wasted. No need to do them.\n\n${message}`), null);
  });
  test('ambiguous plain lines and instructions to wait stay whole', () => {
    const sections = 'editor:\nadd undo\nshow the caret\n\npreview:\nshow line numbers';
    const announced = `A few improvements:\n\n${sections}`;
    for (const message of [
      sections, 'A few improvements:\neditor:\nthis paragraph\nwraps across lines',
      `Hold off on these.\n\n${announced}`, `The tester said:\n${announced}`,
      `\`\`\`\n${announced}\n\`\`\``, `<pasted_content>\n${announced}\n</pasted_content>`,
      `A few improvements:\nsteps:\nopen editor\nthen save\npreview:\nadd search`,
    ]) assert.equal(partsOf(message), null, message);
  });
  test('a scheduled prompt with a list is withdrawn whole', () => {
    const w = world();
    const cron = 'Check the board:\n- check open pull requests\n- check failed runs';
    w.prompt(cron);
    w.write(log.scheduled(cron));
    assert.equal(w.stop(), null);
    assert.deepEqual(w.items(), []);
  });
  test('the limit names what is over it', () => {
    const many = Array.from({ length: 40 }, (_, i) => `- fix problem number ${i + 1}`).join('\n');
    const parts = partsOf(many);
    assert.equal(parts.length, MAX_PARTS);
    assert.match(parts.at(-1), /^11 more requests over the limit of 30, full text in queue list: fix problem number 30 \| /);
    const long = partsOf(`- fix a\n- fix b\n\n${'word '.repeat(8000)}\n- fix c`);
    assert.match(long.at(-1), /past 32 KB/);
  });
});

describe('what stays one item', () => {
  const list = '- fix the icon\n- add a tooltip';
  const one = {
    'a single point': 'Please look at this:\n- fix the icon',
    'steps of one task': 'Release the app, do this:\n1. run the tests\n2. tag the version\n3. upload the build',
    'steps said by their words': '- open the settings\n- then turn the sync off\n- finally restart it',
    'answers to numbered questions': '1. yes\n2. no, keep it\n3. the second one',
    'numbered facts': '1. we use postgres\n2. the deadline is friday',
    options: 'Which should we use:\n- add a cache\n- add an index',
    'another option lead-in': 'We could:\n- add a cache\n- add an index',
    examples: 'Make names shorter, for example:\n- change "Preferences" to "Settings"\n- change "Sign out" to "Exit"',
    'somebody else\'s words': 'The tester said:\n- fix the icon\n- add a tooltip',
    'a code fence': `Why does this print?\n\`\`\`\n${list}\n\`\`\``,
    'a stray code fence': `Look:\n\`\`\`\n${list}`,
    'pasted text': `Why is this in the file?\n<pasted_content id="1">\n${list}\n</pasted_content id="1">`,
    'quoted text': `Why did you write this?\n> - fix the icon\n> - add a tooltip`,
    'indented output': `What does this mean?\n\n    - fix the icon\n    - add a tooltip`,
    'a command': `/doctrine:pursue ship it\n${list}`,
  };
  for (const [name, text] of Object.entries(one)) {
    test(name, () => assert.equal(partsOf(text), null));
  }
  test('lists in messages of other sessions, plugins, tools and tasks are not items', () => {
    for (const text of [
      `The hardware-lock plugin sent a message:\n${list}`,
      `<task-notification>\n${list}\n</task-notification>`,
      `Another Claude session sent a message:\n<cross-session-message from="local_1">\n${list}\n</cross-session-message>`,
      `<local-command-stdout>\n${list}\n</local-command-stdout>`,
    ]) {
      const w = world();
      w.prompt(text);
      assert.deepEqual(w.items(), [], text);
    }
  });
});

describe('nothing the owner wrote is lost', () => {
  const list = '- fix the icon\n- add a tooltip';
  const two = ['fix the icon', 'add a tooltip'];
  test('a complaint before or after the list that names no verb is an item', () => {
    const gripe = 'The export takes forever on big projects. Same for the import.';
    assert.deepEqual(partsOf(`${list}\n\n${gripe}`), [...two, gripe]);
    assert.deepEqual(partsOf(`${gripe}\n\n${list}`), [gripe, ...two]);
  });
  test('a long lead-in, a condition and a rule line', () => {
    const long = 'The export of the big projects takes forever on my laptop lately';
    assert.deepEqual(partsOf(`${long}:\n${list}`), two.map((t) => `${long}: ${t}`));
    assert.deepEqual(partsOf(`Fix these before the release:\n${list}`), two.map((t) => `Fix these before the release: ${t}`));
    assert.deepEqual(partsOf(`${list}\n\n---\n\nThanks!`), two);
  });
  test('terse points under a heading or an asking lead-in split', () => {
    assert.deepEqual(partsOf('settings modal:\n* dark mode toggle\n* bigger font\nside bar:\n* collapse button\n* search box'),
      ['settings modal: dark mode toggle', 'settings modal: bigger font', 'side bar: collapse button', 'side bar: search box']);
    assert.equal(partsOf('settings modal:\n* add search\n* bigger font\n* dark mode\n* font size')?.length, 4);
    assert.deepEqual(partsOf('Please fix these:\n- close button\n- search box\n- font size'), ['close button', 'search box', 'font size']);
    assert.equal(partsOf('Please fix these:\n1. close button\n2. search box')?.length, 2);
  });
  test('the exceptions hold without a colon', () => {
    for (const text of [
      'Release it, do this\n1. run the tests\n2. tag the version\n3. upload the build',
      'Should we add a cache or an index?\n- add a cache\n- add an index',
      'Which is better?\n\n1. keep the sidebar\n2. remove the sidebar',
      `The tester said\n${list}`,
      `Make names shorter, for example\n${list}`,
      `We could\n${list}`,
      'Fix the crash. Here is what happens:\n1. I open the app\n2. I click save\n3. the window closes',
      'To reproduce the crash:\n1. open the settings\n2. click save\n3. wait ten seconds',
    ]) assert.equal(partsOf(text), null, text);
  });
  test('points keep their heading, with a verb or without a colon', () => {
    assert.deepEqual(partsOf('Fix the settings modal:\n* the close button\n* the search box'),
      ['Fix the settings modal: the close button', 'Fix the settings modal: the search box']);
    assert.deepEqual(partsOf('Settings modal\n* fix the close button\n* add a search box\n\nSide bar\n* make it collapsible'),
      ['Settings modal: fix the close button', 'Settings modal: add a search box', 'Side bar: make it collapsible']);
  });
  const rows = (w) => open(w).map((i) => i.rest ?? i.text).join('\n');
  test('every point over the limit stays readable in the queue', () => {
    const w = world();
    w.prompt(Array.from({ length: 40 }, (_, i) => `- fix problem number ${i + 1}`).join('\n'));
    for (let n = 1; n <= 40; n++) assert.match(rows(w), new RegExp(`fix problem number ${n}\\b`));
    assert.match(queueCommand(['list'], { env: w.env }).value, /fix problem number 40/);
  });
  test('a long point stays readable and redacted', () => {
    const w = world();
    const tail = 'and the last words of the long point';
    w.prompt(`- fix the login ${'very '.repeat(900)}password: hunter2secret ${tail}\n- add a tooltip`);
    assert.match(rows(w), new RegExp(tail));
    assert.doesNotMatch(JSON.stringify(w.items()), /hunter2secret/);
  });
  test('text past 32 KB stays readable', () => {
    const w = world();
    w.prompt(`- fix a\n- fix b\n\n${'word '.repeat(8000)}\n- fix the very last thing`);
    assert.match(rows(w), /fix the very last thing/);
  });
  test('many long messages leave the queue file readable, and say what was not kept', () => {
    const w = world();
    for (let n = 0; n < 12; n++) w.prompt(`- fix a ${n}\n- fix b ${n}\n\n${`word${n} `.repeat(8000)}`);
    assert.ok(JSON.stringify(w.items()).length < 600 * 1024);
    assert.match(rows(w), /not kept, the queue file is full/);
  });
});

describe('review findings', () => {
  const icons = '- delete the old logs\n- rename the folder';
  test('a list the owner forbids or calls finished is one item', () => {
    for (const lead of [
      'Do not do these. Leave them alone for now:', 'Do not do any of these:', 'Already done, no action needed:',
      'Never touch these:', 'Please don\u2019t do the following:', 'Avoid these:', 'Under no circumstances:', 'Not to be done yet:',
    ]) assert.equal(partsOf(`${lead}\n${icons}`), null, lead);
  });
  test('a fault report that says something does not work still splits', () => {
    assert.equal(partsOf('These don\u2019t work, please fix them:\n- the save button\n- the search box')?.length, 2);
  });
  test('a long lead-in ending in a colon is the start of every point', () => {
    const lead = 'I would like the following added to the editor window';
    assert.deepEqual(partsOf(`${lead}:\n- dark mode\n- a search box`), [`${lead}: dark mode`, `${lead}: a search box`]);
    const w = world();
    const longer = `I would like the following added to the editor window ${'of the big project '.repeat(8)}today`;
    w.prompt(`${longer}:\n- dark mode\n- a search box`);
    assert.equal(open(w).length, 2);
    for (const [n, item] of open(w).entries()) {
      assert.match(item.text, /^I would like the following .*\.\.\.: (dark mode|a search box)$/);
      assert.equal(item.rest, `${longer}: ${['dark mode', 'a search box'][n]}`);
    }
  });
  test('a UI name or a passing clause does not stop the split', () => {
    const two = '* add a reset button\n* fix the close button';
    for (const heading of ['options menu:', 'examples page:', 'next steps panel:', 'Please fix these before Friday because of the demo:',
      'the shows page:', 'output window:', 'the answer field:', 'reason picker:']) {
      assert.equal(partsOf(`${heading}\n${two}`)?.length, 2, heading);
    }
    assert.equal(partsOf(`settings modal:\n* fix the layout\n* add a search box\n\nnext steps panel:\n${two}`)?.length, 4);
  });
  test('a vetoed list is one item and the others still split', () => {
    assert.deepEqual(partsOf('settings modal:\n* fix the layout\n* add a search box\n\nOptions:\n* a cache\n* an index'),
      ['settings modal: fix the layout', 'settings modal: add a search box', 'Options: - a cache - an index']);
  });
  test('a point that begins with no or OK is a fault, not an answer', () => {
    assert.equal(partsOf('Fix these:\n- no dark mode in settings\n- OK button is cut off\n- save works\n- add search')?.length, 4);
  });
  test('numbered noun points under a heading split', () => {
    assert.deepEqual(partsOf('settings modal:\n1. dark mode toggle\n2. bigger font\n3. reset button'),
      ['settings modal: dark mode toggle', 'settings modal: bigger font', 'settings modal: reset button']);
  });
  test('a paragraph that forbids and introduces what follows keeps the whole message one item', () => {
    for (const message of [
      'Do not start these yet:\nbackend:\n- add the cache\n- drop the old table\n\nfrontend:\n- remove the sidebar',
      'Do not do these:\n\nold stuff:\n- delete the old logs\n- rename the folder',
      'Do not do any of the following.\n\nThey are risky.\n- delete the old logs\n- rename the folder',
    ]) assert.equal(partsOf(message), null, message);
  });
  test('a short line of its own above a list is its heading across blank lines', () => {
    assert.deepEqual(partsOf('Settings modal\n\n* fix the close button\n* add a search box\n\nSide bar\n\n* make it collapsible'),
      ['Settings modal: fix the close button', 'Settings modal: add a search box', 'Side bar: make it collapsible']);
  });
  test('unindented text after a blank line inside a list stays with the point above', () => {
    for (const text of ['it should write CSV and JSON', 'It should write CSV and JSON.', 'it should write CSV\nand JSON']) {
      const flat = text.replace('\n', ' ');
      assert.deepEqual(partsOf(`- add an export button\n\n${text}\n\n- add a search box`), [`add an export button ${flat}`, 'add a search box'], text);
      assert.deepEqual(partsOf(`- add an export button\n\n${text}\n- add a search box`), [`add an export button ${flat}`, 'add a search box'], text);
    }
  });
  test('a sentence that orders to wait, before a list, keeps the whole message one item', () => {
    const two = 'backend:\n- add the cache\n\nfrontend:\n- remove the sidebar';
    for (const message of [
      `Don't start any of this yet.\n\n${two}`,
      'Hold off on these until Monday:\n- add the cache\n- remove the sidebar',
      `Not yet, please:\n\n${two}`,
      `Please leave these for later.\n\n${two}`,
      `Here are notes\ndon't start them yet\n\n${two}`,
    ]) assert.equal(partsOf(message), null, message);
  });
  test('a forbidding word inside a sentence does not stop the split', () => {
    const message = 'with the mod that queues tasks so they don\'t get wasted, ensure that when parsing the following that they are saved as separate user requests. ' +
      'These should also be applied to the app\n\nA few improvements:\n\nsettings modal:\n* make the text more compact\n* move the key to keyboard\n\n' +
      'environment modal:\n* same colours as appearance\n* cannot select a mode\n\nsession:\n* show less output';
    assert.deepEqual(partsOf(message)?.filter((p) => /^(settings modal|environment modal|session):/.test(p)), [
      'settings modal: make the text more compact', 'settings modal: move the key to keyboard',
      'environment modal: same colours as appearance', 'environment modal: cannot select a mode', 'session: show less output',
    ]);
  });
});
