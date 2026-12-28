/** Client half of verify_pipeline.py. Only deterministic fixtures arrive on
 * stdin. The same engine, merge function and comparison run in the browser. */
const fs = require('node:fs');
const Review = require('./dist/engine.js');
const Verify = require('./dist/verification.js');
const { expected, history } = JSON.parse(fs.readFileSync(0, 'utf8'));
let workspace = [],
  rawCount = 0;
// Each overlapping batch intentionally repeats records from the prior one.
for (const snapshot of history) {
  const rows = Review.records(snapshot);
  rawCount += rows.length;
  workspace = Verify.merge(workspace, rows, Review);
}
const required = Review.messages(expected),
  observed = Review.messages(workspace);
// Ranking and exercise isolation must preserve the full set of source keys.
const rules = Review.framework([{ keyword: 'exercise request', priority: 'P1' }]);
for (const mode of ['rules', 'auto']) {
  const evaluated = [false, true].flatMap(
    (flag) =>
      Review.rank(
        observed.filter((m) => m.exercise === flag),
        mode,
        rules
      ).rows
  );
  if (!Verify.compare(observed, evaluated).equal) throw Error('Ranking changed the message set.');
}
process.stdout.write(JSON.stringify({ rawCount, ...Verify.compare(required, observed) }));
