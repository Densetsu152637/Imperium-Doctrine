// A stand-in for the plan tool's review commands (the forms plan-review.md names). It reads its answer from
// FAKE_REVIEW_LIST and touches no plan.
const args = process.argv.slice(2);
if (args[0] === 'review' && args[1] === 'list') process.stdout.write(process.env.FAKE_REVIEW_LIST ?? '');
else console.error(`plan: usage: plan.mjs add|set${process.env.FAKE_NO_REVIEW ? '' : '|review'}|show`);
