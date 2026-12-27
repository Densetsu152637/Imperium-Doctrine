// A stand-in for the plan tool's review commands (the forms plan-review.md names). It reads its answer from
// FAKE_REVIEW_LIST and touches no plan.
import fs from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_REVIEW_LOG) fs.appendFileSync(process.env.FAKE_REVIEW_LOG, `${JSON.stringify(args)}\n`);
if (args[0] === 'review' && args[1] === 'list') process.stdout.write(process.env.FAKE_REVIEW_LIST ?? '');
else if (args[0] === 'review' && args[1] === 'close') process.stdout.write(JSON.stringify(args));
else console.error(`plan: usage: plan.mjs add|set${process.env.FAKE_NO_REVIEW ? '' : '|review'}|show`);
