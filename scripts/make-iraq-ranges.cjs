// Writes src/lib/i18n/iraq-ranges.ts from the public lists of the five regional internet registries.
// Run again a few times a year:  node scripts/make-iraq-ranges.cjs
const fs = require("fs");
const path = require("path");

const n4 = (a) => a.split(".").reduce((x, y) => x * 256 + Number(y), 0);
const rows = (list) => list.reduce((o, x, i) => o + (i % 8 ? " " : i ? "\n  " : "  ") + x + ",", "");

(async () => {
  const v4 = [];
  const v6 = [];
  for (const r of ["ripencc", "arin", "apnic", "afrinic", "lacnic"]) {
    const res = await fetch(`https://ftp.ripe.net/pub/stats/${r}/delegated-${r}-extended-latest`);
    if (!res.ok) throw new Error(`${r}: ${res.status}`);
    for (const line of (await res.text()).split("\n")) {
      const p = line.split("|");
      if (p[1] !== "IQ") continue;
      if (p[2] === "ipv4") v4.push([n4(p[3]), n4(p[3]) + Number(p[4])]);
      else if (p[2] === "ipv6") v6.push(`${p[3]}/${p[4]}`);
    }
  }
  if (v4.length < 200 || v6.length < 50) throw new Error("The lists look incomplete; nothing written.");
  if (v6.some((x) => Number(x.split("/")[1]) > 48)) throw new Error("An IPv6 block is smaller than /48: src/lib/i18n/ip-place.ts must learn to read it.");
  v4.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of v4) {
    const last = merged[merged.length - 1];
    if (last && last[1] === r[0]) last[1] = r[1];
    else merged.push([...r]);
  }
  const out = `// Which internet addresses are registered in Iraq, from the public lists of the regional registries (country IQ; made ${new Date().toISOString().slice(0, 10)} from
// ftp.ripe.net/pub/stats). Read on our own server, so no visitor address is ever sent to a lookup service.
// Generated: do not edit, run scripts/make-iraq-ranges.cjs.

/** IPv4: [first address, how many], as numbers, in order. */
export const IRAQ_V4: readonly (readonly [number, number])[] = [
${rows(merged.map(([a, b]) => `[${a}, ${b - a}]`))}
];

/** IPv6 blocks, all /48 or larger. */
export const IRAQ_V6: readonly string[] = [
${rows(v6.sort().map((x) => JSON.stringify(x)))}
];
`;
  fs.writeFileSync(path.join(__dirname, "../src/lib/i18n/iraq-ranges.ts"), out);
  console.log(`${merged.length} IPv4 ranges, ${v6.length} IPv6 blocks`);
})();
