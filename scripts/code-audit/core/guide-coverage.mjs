export const GUIDE_INVENTORY = Object.freeze([
  'ada', 'assembly', 'beam', 'blood', 'build-systems', 'c', 'clojure', 'cobol', 'config-formats', 'cpp',
  'crystal', 'csharp', 'css', 'd', 'dart', 'elm', 'fortran', 'fsharp', 'go', 'godot-scene', 'gpu-compute',
  'groovy', 'haskell', 'hdl', 'html', 'java', 'julia', 'kotlin', 'lisp-family', 'lua', 'matlab-octave', 'nim',
  'nix', 'objective-c', 'ocaml', 'perl', 'php', 'powershell', 'prolog', 'python', 'r', 'react', 'ruby', 'rust',
  'scala', 'shaders', 'shell', 'solidity', 'sql', 'swift', 'terraform', 'typescript-javascript', 'vbnet',
  'webassembly', 'zig',
]);

export function buildGuideCoverage(packs) {
  const rulesByGuide = new Map(GUIDE_INVENTORY.map((guide) => [guide, []]));
  const capabilitiesByGuide = new Map(GUIDE_INVENTORY.map((guide) => [guide, new Map()]));
  for (const pack of packs) for (const rule of pack.rules) {
    if (!GUIDE_INVENTORY.includes(rule.guide)) throw new TypeError(`Rule ${pack.id}/${rule.id} names unknown guide ${rule.guide ?? '(missing)'}.`);
    rulesByGuide.get(rule.guide).push({ packId: pack.id, ruleId: rule.id, reference: rule.reference ?? null });
    if (!capabilitiesByGuide.get(rule.guide).has(pack.id)) capabilitiesByGuide.get(rule.guide).set(pack.id, pack.guideCapabilities?.[rule.guide] ?? pack.capabilities);
  }
  return GUIDE_INVENTORY.map((guide) => {
    const rules = rulesByGuide.get(guide);
    const packCapabilities = [...capabilitiesByGuide.get(guide)].map(([packId, capabilities]) => ({ packId, capabilities }));
    return {
      guide,
      status: rules.length ? 'partial' : 'unsupported',
      rules,
      packCapabilities,
      reason: rules.length
        ? 'At least one guide-specific advisory rule is registered; this is partial coverage of the guide, not a complete audit.'
        : 'No shipped rule has sufficient bounded evidence for this guide; the guide is counted as unsupported rather than omitted.',
    };
  });
}
