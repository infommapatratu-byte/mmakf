// JSON that is safe inside an HTML <script> element.
//
// QA, 28 November 2026: Astro 5's `define:vars` sanitises `</script>` in the
// values it inlines incompletely (GHSA-j687-52p2-xcff, fixed in Astro 6.1.6).
// The admin console inlined the whole federation content store that way, and
// that store holds free text — so a value containing "</script>" could have
// ended the script and run markup in an administrator's session. This encoder
// is the fix that does not depend on the framework: every character that can
// end or confuse a script element is written as a JSON escape, which parses
// back to exactly the same value.
export function scriptJson(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028')
    .replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
}
