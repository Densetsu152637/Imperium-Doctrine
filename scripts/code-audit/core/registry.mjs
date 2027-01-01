import standards from './packs/standards.mjs';
import { sourceFacts, staticImportEdges, unsupportedSyntax } from './evidence.mjs';

const FACTORY_LIST = [standards];
const CAPABILITIES = ['class', 'interface', 'inheritance', 'standards', 'dependencies'];
const STATUSES = new Set(['supported', 'partial', 'unsupported', 'not-applicable']);

function validatePack(pack) {
  if (!pack || !/^[a-z][a-z0-9-]*$/.test(pack.id) || !/^\d+\.\d+\.\d+$/.test(pack.version) || !Array.isArray(pack.rules)) throw new TypeError('Invalid rule pack descriptor.');
  for (const capability of CAPABILITIES) {
    const descriptor = pack.capabilities?.[capability];
    if (!descriptor || !STATUSES.has(descriptor.status) || typeof descriptor.reason !== 'string' || !descriptor.reason.trim()) throw new TypeError(`Pack ${pack.id} has invalid ${capability} capability metadata.`);
  }
  for (const rule of pack.rules) {
    if (!/^[a-z][a-z0-9-]*$/.test(rule.id) || typeof rule.analyze !== 'function' || !Array.isArray(rule.languages)) throw new TypeError(`Pack ${pack.id} has invalid rule descriptor.`);
  }
  if (new Set(pack.rules.map((rule) => rule.id)).size !== pack.rules.length) throw new TypeError(`Pack ${pack.id} repeats a rule id.`);
  return pack;
}

export const helpers = Object.freeze({ sourceFacts, staticImportEdges, unsupportedSyntax });
/** Validate and instantiate one trusted shipped factory against the stable pack contract. */
export function defineRulePack(factory) {
  if (typeof factory !== 'function') throw new TypeError('Rule pack factory must be a function.');
  return validatePack(factory({ helpers }));
}

export const rulePacks = Object.freeze(FACTORY_LIST.map(defineRulePack));

export function capabilityMatrix() {
  return rulePacks.map(({ id, version, title, capabilities, rules }) => ({ id, version, title, capabilities, rules: rules.map(({ id: ruleId, title: ruleTitle, severity, languages }) => ({ id: ruleId, title: ruleTitle, severity, languages })) }));
}

export async function runRules({ files, graph, options = {} }) {
  const results = []; const findings = [];
  for (const pack of rulePacks) for (const rule of pack.rules) {
    const outcome = await rule.analyze({ files, graph, helpers, options });
    if (!outcome || typeof outcome.applicable !== 'boolean' || !Array.isArray(outcome.findings) || typeof outcome.reason !== 'string') throw new TypeError(`Rule ${pack.id}/${rule.id} returned an invalid result.`);
    for (const item of outcome.findings) {
      if (!item || typeof item.path !== 'string' || item.path.startsWith('/') || item.path.split(/[\\/]/).includes('..') || !Number.isSafeInteger(item.line) || item.line < 1 || typeof item.reason !== 'string' || typeof item.evidence !== 'string') throw new TypeError(`Rule ${pack.id}/${rule.id} returned a finding without bounded path, line, reason, or evidence.`);
    }
    for (const item of outcome.abstentions ?? []) {
      if (!item || typeof item.path !== 'string' || item.path.startsWith('/') || item.path.split(/[\\/]/).includes('..') || typeof item.reason !== 'string' || (item.line !== undefined && (!Number.isSafeInteger(item.line) || item.line < 1))) throw new TypeError(`Rule ${pack.id}/${rule.id} returned an invalid abstention.`);
    }
    const scoped = outcome.findings.map((item) => ({ ...item, ruleId: `${pack.id}/${rule.id}` }));
    findings.push(...scoped);
    results.push({ packId: pack.id, ruleId: rule.id, applicable: outcome.applicable, reason: outcome.reason, findings: scoped, abstentions: outcome.abstentions ?? [] });
  }
  findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  return { results, findings };
}
