#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const contexts = new Set(['text', 'url', 'attribute']);
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.hasOwn(o, k);
const path = (...pieces) => '/' + pieces.map(p => String(p).replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
const nonblank = v => typeof v === 'string' && !!v.trim();

function requireAt(check, where, expected) {
  if (!check) throw new Error(where + ': expected ' + expected);
}
function record(v, p) {
  requireAt(obj(v), p, 'an object');
  for (const k of Object.keys(v)) requireAt(nonblank(k), p, 'nonblank object keys');
}
function keys(v, p, allowed) {
  record(v, p);
  for (const key of Object.keys(v)) requireAt(allowed.includes(key), p, 'only keys ' + allowed.join(', '));
}
function binding(v, p, property) {
  keys(v, p, ['context', property]);
  requireAt(contexts.has(v.context), p + '/context', 'text, url, or attribute');
  requireAt(nonblank(v[property]), p + '/' + property, 'a nonblank string');
}
function validate(v) {
  keys(v, '/', ['components', 'templates']);
  record(v.components, '/components');
  requireAt(Object.keys(v.components).length > 0, '/components', 'at least one component');
  record(v.templates, '/templates');
  requireAt(Object.keys(v.templates).length > 0, '/templates', 'at least one template');
  for (const [name, c] of Object.entries(v.components)) {
    const p = path('components', name);
    keys(c, p, ['slots', 'variants']);
    record(c.slots, p + '/slots');
    record(c.variants, p + '/variants');
    requireAt(Object.keys(c.variants).length > 0, p + '/variants', 'at least one variant');
    for (const [slot, spec] of Object.entries(c.slots)) {
      const s = path('components', name, 'slots', slot);
      keys(spec, s, ['context', 'required']);
      requireAt(contexts.has(spec.context), s + '/context', 'text, url, or attribute');
      requireAt(typeof spec.required === 'boolean', s + '/required', 'a boolean');
    }
    for (const [variant, defs] of Object.entries(c.variants)) {
      const q = path('components', name, 'variants', variant);
      keys(defs, q, ['fallbacks']);
      record(defs.fallbacks, q + '/fallbacks');
      for (const [slot, fallback] of Object.entries(defs.fallbacks)) {
        binding(fallback, path('components', name, 'variants', variant, 'fallbacks', slot), 'literal');
      }
    }
  }
  for (const [name, calls] of Object.entries(v.templates)) {
    requireAt(Array.isArray(calls), path('templates', name), 'an array of calls');
    const ids = new Set();
    for (const [i, call] of calls.entries()) {
      const p = path('templates', name, i);
      keys(call, p, ['id', 'component', 'variant', 'args']);
      for (const k of ['id', 'component', 'variant']) requireAt(nonblank(call[k]), p + '/' + k, 'a nonblank string');
      requireAt(!ids.has(call.id), p + '/id', 'a unique ID within this template');
      ids.add(call.id);
      record(call.args, p + '/args');
      for (const [slot, given] of Object.entries(call.args)) binding(given, path('templates', name, i, 'args', slot), 'source');
    }
  }
}

function analyze(manifest) {
  const findings = [];
  const totals = { templates: Object.keys(manifest.templates).length, calls: 0, passed: 0, fallbacksUsed: 0 };
  const issue = (code, location, message) => findings.push({ code, location, message });
  for (const [name, component] of Object.entries(manifest.components)) {
    for (const [variant, { fallbacks }] of Object.entries(component.variants)) {
      for (const [slot, fallback] of Object.entries(fallbacks)) {
        const p = path('components', name, 'variants', variant, 'fallbacks', slot);
        if (!own(component.slots, slot)) issue('UNKNOWN_FALLBACK_SLOT', p, 'Fallback names an undeclared slot.');
        else if (component.slots[slot].context !== fallback.context) {
          issue('FALLBACK_CONTEXT_MISMATCH', p, 'Fallback does not match the declared slot context.');
        }
      }
    }
  }
  for (const [name, calls] of Object.entries(manifest.templates)) {
    for (const [i, call] of calls.entries()) {
      const p = path('templates', name, i);
      totals.calls++;
      if (!own(manifest.components, call.component)) {
        issue('UNKNOWN_COMPONENT', p, 'Call ' + call.id + ' references unknown component ' + call.component + '.');
        continue;
      }
      const { variants, slots } = manifest.components[call.component];
      if (!own(variants, call.variant)) {
        issue('UNKNOWN_VARIANT', p, 'Call ' + call.id + ' references unknown variant ' + call.variant + '.');
        continue;
      }
      const { fallbacks } = variants[call.variant];
      const before = findings.length;
      for (const [slot, arg] of Object.entries(call.args)) {
        const a = path('templates', name, i, 'args', slot);
        if (!own(slots, slot)) issue('ORPHAN_ARGUMENT', a, 'No declared slot accepts this argument.');
        else if (arg.context !== slots[slot].context) {
          issue('ARGUMENT_CONTEXT_MISMATCH', a, 'Expected ' + slots[slot].context + '; received ' + arg.context + '.');
        }
      }
      let used = 0;
      for (const [slot, spec] of Object.entries(slots)) {
        if (own(call.args, slot)) continue;
        if (own(fallbacks, slot) && fallbacks[slot].context === spec.context) used++;
        else if (spec.required) issue('MISSING_REQUIRED_SLOT', p, 'No argument or valid fallback for required slot ' + slot + '.');
      }
      if (before === findings.length) {
        totals.passed++;
        totals.fallbacksUsed += used;
      }
    }
  }
  return { totals, findings };
}

try {
  const args = process.argv.slice(2);
  const json = args[0] === '--json' && !!args.shift();
  if (args.length !== 1 || args[0].startsWith('--')) throw new Error('usage: node audit.mjs [--json] manifest.json');
  const manifest = JSON.parse(readFileSync(args[0], 'utf8'));
  validate(manifest);
  const report = analyze(manifest);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(f.code + ' ' + JSON.stringify(f.location) + ': ' + JSON.stringify(f.message));
    const { templates, calls, passed, fallbacksUsed } = report.totals;
    console.log(templates + ' template(s); ' + passed + '/' + calls + ' call(s) passed; ' + fallbacksUsed + ' fallback(s) in passing calls; ' + report.findings.length + ' finding(s).');
  }
  process.exitCode = report.findings.length ? 1 : 0;
} catch (error) {
  console.error('Cannot audit: ' + JSON.stringify(error.message));
  process.exitCode = 2;
}
