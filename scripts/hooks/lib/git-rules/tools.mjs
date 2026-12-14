// Publish and infrastructure commands other than git (hooks/README.md rules `publish` and `infra-apply`). TOOLS maps
// a command name to its handler, built once at module load.
import { infraAsk, publishAsk } from './findings.mjs';

/** First positional word (lower-cased) and the words after it; options in valueFlags take the next word. */
function verbOf(args, valueFlags = new Set()) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return { verb: String(args[i + 1] ?? '').toLowerCase() || null, rest: args.slice(i + 2) };
    if (a.startsWith('-') || a.startsWith('+')) {
      if (valueFlags.has(a)) i++;
      continue;
    }
    return { verb: a.toLowerCase(), rest: args.slice(i + 1) };
  }
  return { verb: null, rest: [] };
}

// A dry run publishes or applies nothing. --dry-run=none, =false and =0 are real runs.
const isDryRun = (args) => args.some((a) => /^--dry-run(=(?!(none|false|0)$).+)?$/i.test(a));

const NPM_VALUE = new Set(['-w', '--workspace', '--prefix', '-C', '--dir', '--filter', '--registry', '--userconfig', '--cwd']);
const CARGO_VALUE = new Set(['-Z', '-C', '--config', '--manifest-path', '-p', '--package']);
const PULUMI_VALUE = new Set(['-C', '--cwd', '-s', '--stack']);
const KUBECTL_VALUE = new Set(['-n', '--namespace', '--context', '--kubeconfig', '--cluster', '--user', '-s', '--server', '--token', '--as']);
const GH_VALUE = new Set(['-R', '--repo']);
const HELM_VALUE = new Set(['-n', '--namespace', '--kube-context', '--kubeconfig']);

/** npm, pnpm and yarn: `publish` (also `yarn npm publish`) unless a dry run. */
function jsPackage(head, args) {
  let { verb, rest } = verbOf(args, NPM_VALUE);
  if (head === 'yarn' && verb === 'npm') ({ verb, rest } = verbOf(rest, NPM_VALUE));
  return verb === 'publish' && !isDryRun(rest) ? [publishAsk(`${head} publish`)] : [];
}

/** cargo publish unless a dry run. */
function cargo(head, args) {
  const { verb, rest } = verbOf(args, CARGO_VALUE);
  return verb === 'publish' && !isDryRun(rest) && !rest.includes('-n') ? [publishAsk('cargo publish')] : [];
}

/** twine upload. */
function twine(head, args) {
  return verbOf(args).verb === 'upload' ? [publishAsk('twine upload')] : [];
}

/** gh release create, and gh release edit that clears --draft. */
function gh(head, args) {
  const { verb, rest } = verbOf(args, GH_VALUE);
  const sub = verb === 'release' ? verbOf(rest, GH_VALUE) : { verb: null, rest: [] };
  if (sub.verb === 'create') return [publishAsk('gh release create')];
  const undraft = sub.rest.some((a, i) => /^--draft=(false|0)$/i.test(a) || (a === '--draft' && /^(false|0)$/i.test(sub.rest[i + 1] ?? '')));
  return sub.verb === 'edit' && undraft ? [publishAsk('gh release edit --draft=false')] : [];
}

/** terraform and tofu apply or destroy. */
function terraform(head, args) {
  const { verb } = verbOf(args);
  return verb === 'apply' || verb === 'destroy' ? [infraAsk(`${head} ${verb}`)] : [];
}

/** pulumi up, update or destroy. */
function pulumi(head, args) {
  const { verb } = verbOf(args, PULUMI_VALUE);
  return verb === 'up' || verb === 'update' || verb === 'destroy' ? [infraAsk(`pulumi ${verb}`)] : [];
}

/** kubectl verbs that change a cluster, unless a dry run. */
function kubectl(head, args) {
  const { verb, rest } = verbOf(args, KUBECTL_VALUE);
  return ['apply', 'delete', 'replace', 'create', 'patch'].includes(verb) && !isDryRun(rest) ? [infraAsk(`kubectl ${verb}`)] : [];
}

/** helm verbs that change a cluster, unless a dry run. */
function helm(head, args) {
  const { verb, rest } = verbOf(args, HELM_VALUE);
  return ['install', 'upgrade', 'uninstall', 'delete', 'rollback'].includes(verb) && !isDryRun(rest) ? [infraAsk(`helm ${verb}`)] : [];
}

/** Command name to handler: (head, args) => findings. */
const TOOLS = new Map([
  ['npm', jsPackage], ['pnpm', jsPackage], ['yarn', jsPackage],
  ['cargo', cargo],
  ['twine', twine],
  ['gh', gh],
  ['terraform', terraform], ['tofu', terraform],
  ['pulumi', pulumi],
  ['kubectl', kubectl],
  ['helm', helm],
]);

/**
 * Findings for a publish or infrastructure command other than git.
 * @param {string} head command name (lower-case base name)
 * @param {string[]} args its arguments
 * @returns {{ level: string, rule: string, message: string }[]}
 */
export function analyzeTool(head, args) {
  return TOOLS.get(head)?.(head, args) ?? [];
}
