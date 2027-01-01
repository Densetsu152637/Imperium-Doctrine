export const GUIDE_INVENTORY = Object.freeze([
  'ada', 'assembly', 'beam', 'blood', 'build-systems', 'c', 'clojure', 'cobol', 'config-formats', 'cpp',
  'crystal', 'csharp', 'css', 'd', 'dart', 'elm', 'fortran', 'fsharp', 'go', 'godot-scene', 'gpu-compute',
  'groovy', 'haskell', 'hdl', 'html', 'java', 'julia', 'kotlin', 'lisp-family', 'lua', 'matlab-octave', 'nim',
  'nix', 'objective-c', 'ocaml', 'perl', 'php', 'powershell', 'prolog', 'python', 'r', 'react', 'ruby', 'rust',
  'scala', 'shaders', 'shell', 'solidity', 'sql', 'swift', 'terraform', 'typescript-javascript', 'vbnet',
  'webassembly', 'zig',
]);

const CAPABILITY_KEYS = Object.freeze(['class', 'interface', 'inheritance', 'standards', 'dependencies']);
const CAPABILITY_STATUSES = new Set(['supported', 'partial', 'unsupported', 'not-applicable']);

function checkedCapabilities(packId, guide, capabilities) {
  const keys = Object.keys(capabilities ?? {}).sort();
  if (keys.join(',') !== [...CAPABILITY_KEYS].sort().join(',')) throw new TypeError(`Pack ${packId}/${guide} must provide all five per-guide capability records.`);
  for (const key of CAPABILITY_KEYS) {
    const item = capabilities[key];
    if (!item || !CAPABILITY_STATUSES.has(item.status) || typeof item.reason !== 'string' || !item.reason.trim()) throw new TypeError(`Pack ${packId}/${guide} has invalid per-guide ${key} capability metadata.`);
  }
  return capabilities;
}

/** Build a complete guide-to-rule map from the exact metadata shipped by each producer factory. */
export function buildGuideCoverage(packs) {
  const rulesByGuide = new Map(GUIDE_INVENTORY.map((guide) => [guide, []]));
  const capabilitiesByGuide = new Map(GUIDE_INVENTORY.map((guide) => [guide, new Map()]));
  for (const pack of packs) for (const rule of pack.rules) {
    if (!GUIDE_INVENTORY.includes(rule.guide)) throw new TypeError(`Rule ${pack.id}/${rule.id} names unknown guide ${rule.guide ?? '(missing)'}.`);
    const capabilities = checkedCapabilities(pack.id, rule.guide, pack.guideCapabilities?.[rule.guide]);
    rulesByGuide.get(rule.guide).push({ packId: pack.id, ruleId: rule.id, reference: rule.reference ?? null });
    if (!capabilitiesByGuide.get(rule.guide).has(pack.id)) capabilitiesByGuide.get(rule.guide).set(pack.id, capabilities);
  }
  return GUIDE_INVENTORY.map((guide) => {
    const rules = rulesByGuide.get(guide);
    if (!rules.length) throw new TypeError(`Guide ${guide} has no registered executable rule.`);
    const packCapabilities = [...capabilitiesByGuide.get(guide)].map(([packId, capabilities]) => ({ packId, capabilities }));
    return {
      guide,
      status: 'partial',
      rules,
      packCapabilities,
      reason: 'One or more guide-specific advisory rules are registered; this is partial coverage of the guide, not a complete audit.',
    };
  });
}
