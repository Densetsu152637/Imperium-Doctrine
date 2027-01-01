import * as standards from './packs/standards.mjs';
import * as structure from '../structure/index.mjs';
import * as build from '../rules/build/index.mjs';
import * as dynamic from '../rules/dynamic/index.mjs';
import * as functional from '../rules/functional/index.mjs';
import * as managed from '../rules/managed/index.mjs';
import * as native from '../rules/native/index.mjs';
import * as systems from '../rules/systems/index.mjs';
import * as web from '../rules/web/index.mjs';
import { GUIDE_INVENTORY, buildGuideCoverage } from './guide-coverage.mjs';
import { sourceFacts, staticImportEdges, unsupportedSyntax } from './evidence.mjs';

const FACTORY_MODULES = [standards, structure, build, dynamic, functional, managed, native, systems, web];
const CAPABILITIES = ['class', 'interface', 'inheritance', 'standards', 'dependencies'];
const STATUSES = new Set(['supported', 'partial', 'unsupported', 'not-applicable']);

function validatePack(pack) {
  if (!pack || typeof pack.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(pack.id) || typeof pack.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pack.version) || typeof pack.title !== 'string' || !pack.title.trim() || !Array.isArray(pack.rules)) throw new TypeError('Invalid rule pack descriptor.');
  for (const capability of CAPABILITIES) {
    const descriptor = pack.capabilities?.[capability];
    if (!descriptor || !STATUSES.has(descriptor.status) || typeof descriptor.reason !== 'string' || !descriptor.reason.trim()) throw new TypeError(`Pack ${pack.id} has invalid ${capability} capability metadata.`);
  }
  for (const rule of pack.rules) {
    if (!rule || typeof rule.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(rule.id) || typeof rule.title !== 'string' || !rule.title.trim() || typeof rule.severity !== 'string' || !rule.severity.trim() || typeof rule.analyze !== 'function' || !Array.isArray(rule.languages) || !rule.languages.length || rule.languages.some((language) => typeof language !== 'string' || !/^[a-z][a-z0-9-]*$/.test(language))) throw new TypeError(`Pack ${pack.id} has invalid rule descriptor.`);
    if (typeof rule.guide !== 'string' || !GUIDE_INVENTORY.includes(rule.guide)) throw new TypeError(`Pack ${pack.id}/${rule.id} must name a known guide.`);
    if (new Set(rule.languages).size !== rule.languages.length) throw new TypeError(`Pack ${pack.id}/${rule.id} repeats a language id.`);
  }
  if (new Set(pack.rules.map((rule) => rule.id)).size !== pack.rules.length) throw new TypeError(`Pack ${pack.id} repeats a rule id.`);
  return pack;
}

export const helpers = Object.freeze({ sourceFacts, staticImportEdges, unsupportedSyntax });
/** Validate and instantiate one trusted shipped factory against the stable pack contract. */
export function defineRulePack(factory, producerGuideCapabilities) {
  if (typeof factory !== 'function') throw new TypeError('Rule pack factory must be a function.');
  const pack = factory({ helpers });
  const guideCapabilities = producerGuideCapabilities ?? pack.guideCapabilities;
  return validatePack({ ...pack, guideCapabilities });
}

export const rulePacks = Object.freeze(FACTORY_MODULES.map((module) => defineRulePack(module.default, module.guideCapabilities)));
if (new Set(rulePacks.map((pack) => pack.id)).size !== rulePacks.length) throw new TypeError('Rule registry repeats a pack id.');
const GUIDE_COVERAGE = Object.freeze(buildGuideCoverage(rulePacks));

export function guideCoverage() { return GUIDE_COVERAGE; }

export function capabilityMatrix() {
  return rulePacks.map(({ id, version, title, capabilities, rules }) => ({ id, version, title, capabilities, rules: rules.map(({ id: ruleId, title: ruleTitle, severity, languages, guide, reference }) => ({ id: ruleId, title: ruleTitle, severity, languages, guide, reference: reference ?? null })) }));
}

function safePath(value) {
  return typeof value === 'string' && value.length > 0 && !value.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(value) && !value.split(/[\\/]/).includes('..');
}

function sourceLineCount(source) {
  const lines = source.split(/\r?\n/).length;
  return source.endsWith('\n') || source.endsWith('\r') ? lines - 1 : lines;
}

export function validateRuleOutcome(packId, ruleId, outcome, files, languages = []) {
  if (!outcome || typeof outcome.applicable !== 'boolean' || typeof outcome.reason !== 'string' || !outcome.reason.trim() || !Array.isArray(outcome.findings) || !Array.isArray(outcome.perFileApplicability) || !Array.isArray(outcome.abstentions ?? [])) throw new TypeError(`Rule ${packId}/${ruleId} returned an invalid result.`);
  const fileMap = new Map(files.map((file) => [file.path, file]));
  const seen = new Set();
  for (const item of outcome.perFileApplicability) {
    const file = item && fileMap.get(item.path);
    if (!file || seen.has(item.path) || typeof item.applicable !== 'boolean' || typeof item.reason !== 'string' || !item.reason.trim()) throw new TypeError(`Rule ${packId}/${ruleId} returned invalid per-file applicability.`);
    if (item.applicable && !languages.includes(file.language)) throw new TypeError(`Rule ${packId}/${ruleId} applied to an undeclared language.`);
    seen.add(item.path);
  }
  if (seen.size !== fileMap.size) throw new TypeError(`Rule ${packId}/${ruleId} omitted per-file applicability.`);
  if (outcome.applicable !== outcome.perFileApplicability.some((item) => item.applicable)) throw new TypeError(`Rule ${packId}/${ruleId} global applicability disagrees with per-file applicability.`);
  for (const item of outcome.findings) {
    const file = item && fileMap.get(item.path);
    const lineCount = file ? sourceLineCount(file.source) : 0;
    if (!file || !safePath(item.path) || !languages.includes(file.language) || !outcome.perFileApplicability.some((row) => row.path === item.path && row.applicable) || !Number.isSafeInteger(item.line) || item.line < 1 || item.line > lineCount || typeof item.reason !== 'string' || !item.reason.trim() || typeof item.evidence !== 'string' || !item.evidence.trim() || (item.correction !== undefined && typeof item.correction !== 'string')) throw new TypeError(`Rule ${packId}/${ruleId} returned a finding outside applicable source bounds or without evidence.`);
  }
  for (const item of outcome.abstentions ?? []) {
    const file = item && fileMap.get(item.path);
    const lineCount = file ? sourceLineCount(file.source) : 0;
    if (!file || !safePath(item.path) || typeof item.reason !== 'string' || !item.reason.trim() || (item.line !== undefined && (!Number.isSafeInteger(item.line) || item.line < 1 || item.line > lineCount))) throw new TypeError(`Rule ${packId}/${ruleId} returned an invalid abstention.`);
  }
}

export async function runRules({ files, graph, options = {} }) {
  const results = []; const findings = [];
  for (const pack of rulePacks) for (const rule of pack.rules) {
    const outcome = await rule.analyze({ files, graph, helpers, options });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    const scoped = outcome.findings.map((item) => ({ ...item, ruleId: `${pack.id}/${rule.id}` }));
    findings.push(...scoped);
    results.push({ packId: pack.id, ruleId: rule.id, guide: rule.guide, applicable: outcome.applicable, reason: outcome.reason, perFileApplicability: outcome.perFileApplicability, findings: scoped, abstentions: outcome.abstentions ?? [] });
  }
  findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  return { results, findings };
}
