// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const tmpDir = require('./tmp');

const SCRIPT = path.join(__dirname, '../stacks/react-native/template/scripts/amk/flow-cause.js');
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
const flow = `appId: \${APP_ID}
# Reset: leads
---
- launchApp
- runFlow: subflows/login.yaml
- assertVisible:
    id: "leads-list"
- tapOn: "Acme Corp"
# Scenario 1: open a lead
- runFlow: subflows/dialer.yaml
- tapOn:
    id: "lead-row"
- assertVisible: "Call now"
`;

test('flow-cause.js: a failed step before the first scenario, or in a subflow run there, is setup; in a scenario, or one it can\'t place, is the change\'s; a known one is known until the flow changes (issue #21)', () => {
  const dir = tmpDir('amk-flow-cause-');
  write(dir, '.maestro/leads.yaml', flow);
  write(dir, '.maestro/subflows/login.yaml', 'appId: ${APP_ID}\n---\n- tapOn:\n    id: "login-email"\n');
  write(dir, '.maestro/subflows/dialer.yaml', 'appId: ${APP_ID}\n---\n- tapOn:\n    id: "end-call"\n');
  write(dir, '.maestro/old.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n- tapOn:\n    id: "leads-list"\n');
  const cause = (file, why) => run(dir, file, why).stdout.trim().split('\t')[0];
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Assert that id: leads-list is visible": Element not found'), 'setup');
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Tap on "Acme Corp"": Element not found'), 'setup', 'quoted text');
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Tap on id: login-email": Element not found'), 'setup', 'in a subflow run before the scenarios');
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Tap on id: end-call": Element not found'), 'scenario', 'in a subflow a scenario runs');
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Tap on id: lead-row": Element not found'), 'scenario');
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Launch app "com.example"": the app crashed'), 'scenario', 'a crash at launch is the change\'s, most likely');
  assert.strictEqual(cause('.maestro/old.yaml', 'at "Tap on id: leads-list": Element not found'), 'scenario', 'a flow without "# Scenario" comments: can\'t tell');
  // known: the base branch fails it at this step too, with the flow as it is
  const why = 'at "Tap on id: lead-row": Element not found';
  const added = run(dir, 'known', '.maestro/leads.yaml', why, 'the base branch has the same bug');
  assert.strictEqual(added.status, 0, added.stderr);
  assert.match(fs.readFileSync(path.join(dir, '.maestro/.amk-known-failures'), 'utf8'), /^leads\tTap on id: lead-row\t[0-9a-f]{12}\t\d{4}-\d\d-\d\d\t[^\t]*\tthe base branch has the same bug$/m);
  assert.match(run(dir, '.maestro/leads.yaml', why).stdout, /^known\tTap on id: lead-row\t\d{4}-\d\d-\d\d/);
  assert.strictEqual(cause('.maestro/leads.yaml', 'at "Assert that "Call now" is visible": not found'), 'scenario', 'another step isn\'t known');
  run(dir, 'known', '.maestro/leads.yaml', why);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.maestro/.amk-known-failures'), 'utf8').split('\n').filter(l => l.startsWith('leads\t')).length, 1, 'added once');
  fs.appendFileSync(path.join(dir, '.maestro/leads.yaml'), '- takeScreenshot: x\n');
  assert.strictEqual(cause('.maestro/leads.yaml', why), 'scenario', 'the flow changed: it counts again');
});
