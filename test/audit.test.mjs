import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const load = () => JSON.parse(readFileSync(new URL('../examples/staged.json', import.meta.url)));
const audit = (manifest, json = true) => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-check-'));
  try {
    const file = join(dir, 'manifest.json');
    const contents = typeof manifest === 'string' ? manifest : JSON.stringify(manifest);
    writeFileSync(file, contents);
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../audit.mjs', import.meta.url)), ...(json ? ['--json'] : []), file], { encoding: 'utf8' });
    assert.equal(readFileSync(file, 'utf8'), contents, 'the CLI does not modify its input');
    return {...result, result: json && result.stdout ? JSON.parse(result.stdout) : null};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
};
test('staged inventory surfaces precise findings and counts variant fallbacks', () => {
  const r = audit(load());
  assert.equal(r.status, 1);
  assert.deepEqual(r.result.totals, {templates: 3, calls: 3, passed: 1, fallbacksUsed: 2});
  assert.deepEqual(r.result.findings.map(f => f.code), ['ARGUMENT_CONTEXT_MISMATCH', 'ORPHAN_ARGUMENT', 'MISSING_REQUIRED_SLOT']);
  assert.equal(r.result.findings[0].location, '/templates/orders~1dispatch/0/args/destination');
});
test('editing the declared sources and names clears the release gate', () => {
  const v = load();
  const dispatch = v.templates['orders/dispatch'][0].args;
  dispatch.destination = {context: 'url', source: 'shipment.trackingUrl'};
  delete dispatch.legacyBadge;
  v.templates['orders/returns'][0].args.destination = {context: 'url', source: 'return.statusUrl'};
  const r = audit(v);
  assert.equal(r.status, 0);
  assert.deepEqual(r.result.totals, {templates: 3, calls: 3, passed: 3, fallbacksUsed: 2});
});
test('variant fallback cannot leak into a call for another variant', () => {
  const v = load();
  v.templates = {review: [{id: 'warehouse', component: 'ShipmentCard', variant: 'warehouse', args: {}}]};
  const r = audit(v);
  assert.deepEqual(r.result.findings.map(f => f.code), ['MISSING_REQUIRED_SLOT', 'MISSING_REQUIRED_SLOT']);
});
test('fallback context and removed slots are audited even for unused variants', () => {
  const v = load();
  v.templates = {empty: []};
  v.components.ShipmentCard.variants.warehouse.fallbacks = {
    destination: {context: 'text', literal: 'Pickup details'},
    removed: {context: 'text', literal: 'Legacy'}
  };
  assert.deepEqual(audit(v).result.findings.map(f => f.code), ['FALLBACK_CONTEXT_MISMATCH', 'UNKNOWN_FALLBACK_SLOT']);
});
test('a wrong-context explicit argument is not repaired by a matching fallback', () => {
  const v = load();
  const pickup = v.templates['orders/pickup'];
  v.templates = {pickup};
  pickup[0].args.destination = {context: 'text', source: 'pickup.street'};
  const r = audit(v);
  assert.deepEqual(r.result.findings.map(f => f.code), ['ARGUMENT_CONTEXT_MISMATCH']);
  assert.equal(r.result.totals.fallbacksUsed, 0);
});
test('unknown variants and components never assume a default or inherited property', () => {
  const v = load();
  v.templates = {overview: [
    {id: 'wrong-variant', component: 'ShipmentCard', variant: 'toString', args: {}},
    {id: 'wrong-component', component: 'toString', variant: 'pickup', args: {}}
  ]};
  assert.deepEqual(audit(v).result.findings.map(f => f.code), ['UNKNOWN_VARIANT', 'UNKNOWN_COMPONENT']);
});
test('invalid declaration and duplicate call IDs fail with exit 2', () => {
  const v = load();
  const pickup = v.templates['orders/pickup'];
  pickup.push(pickup[0]);
  const r = audit(v);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unique ID/);
  const wrong = load();
  wrong.components.ShipmentCard.slots.title.required = 'true';
  assert.equal(audit(wrong).status, 2);
});
test('malformed JSON fails with exit 2, and normal output shows concrete summary', () => {
  assert.equal(audit('{broken').status, 2);
  const r = audit(load(), false);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /3 template\(s\); 1\/3 call\(s\) passed/);
});
