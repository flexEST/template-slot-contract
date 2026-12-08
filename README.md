# Template Slot Contract

Catch mismatched component arguments before a server-rendered template migration ships. Point the CLI at an inventory of component signatures, variant-specific fallbacks, and actual template calls. It identifies exactly where a removed slot is still passed, a display label is being supplied where a URL is expected, or a required slot is absent on one render path but covered on another.

## Try it

This Node.js 20+ CLI has no dependencies. From the repository root:

```sh
npm test
node audit.mjs examples/staged.json
node audit.mjs --json examples/staged.json
```

The synthetic shipment migration intentionally exits 1. The warehouse dispatch call passes display text into a URL slot and retains a removed badge argument. The return call has no destination argument or fallback. The pickup call passes with two valid fallbacks. The summary reports **1 of 3** calls passing, **2** fallbacks used in passing calls, and **3** findings.

## Describe a migration

The input is a JSON object with two top-level maps:

| Key | Shape |
| --- | --- |
| `components` | Map of component names to `{slots, variants}`. Each slot has `context` and Boolean `required`. Each variant has a `fallbacks` map keyed by slot name; a fallback declares `{context, literal}`. |
| `templates` | Map of template paths to arrays of calls. A call has `{id, component, variant, args}`. A binding in `args` has `{context, source}` and is keyed by slot name. IDs must be unique within each template. |

Use the labels `text` for displayed text, `url` for URL-valued slots, and `attribute` for other attribute values. Both source labels and fallback literals must be nonblank. A required slot needs a matching explicit argument or a matching fallback declared **in that call's variant**. An optional slot may be omitted. A wrong-context explicit argument fails even if a valid fallback exists, because explicit arguments take precedence. Unknown fallback slots or mismatched fallback contexts are findings even if the variant isn't called. The summary counts valid calls separately from those component-level findings; any finding fails the gate.

To adopt it, record the calls for the component you're changing, list each render variant explicitly, then run the same manifest as a review check in CI. For paths with multiple possible calls, list each as a distinct entry rather than hiding it behind one summarized binding.

## Results and limitations

Exit codes: **0** clean, **1** contract findings, **2** unreadable file, malformed manifest, or incorrect invocation. JSON output has `totals` and `findings`; findings include stable codes and JSON Pointer locations into the manifest.

The CLI is read-only. It doesn't parse a template language, evaluate expressions, render HTML, discover undeclared branch paths, test escaping, or certify URLs. Its conclusions depend on whether the declared calls, contexts, and fallbacks accurately reflect the templates. Keep runtime rendering and escaping tests separately.

MIT licensed.
