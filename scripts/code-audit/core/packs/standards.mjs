import { finding, unsupportedSyntax } from '../evidence.mjs';

export default function createRulePack() {
  const capabilities = {
      class: { status: 'unsupported', reason: 'No language AST or type checker is used.' },
      interface: { status: 'unsupported', reason: 'No language AST or type checker is used.' },
      inheritance: { status: 'unsupported', reason: 'No language AST or type checker is used.' },
      standards: { status: 'supported', reason: 'Token-aware debug-console call detection for JavaScript-family source.' },
      dependencies: { status: 'partial', reason: 'Static relative imports are resolved; dynamic and package imports are not.' },
  };
  return {
    id: 'standards', version: '1.0.0', title: 'Standards',
    capabilities,
    guideCapabilities: { 'typescript-javascript': capabilities },
    rules: [{
      id: 'no-console-debug', title: 'Review debug console calls', severity: 'advisory', languages: ['javascript-family'], guide: 'typescript-javascript', reference: 'Conventions — remove temporary debug output',
      analyze({ files, helpers }) {
        const findings = []; const abstentions = []; const perFileApplicability = [];
        for (const file of files) {
          if (!['javascript-family'].includes(file.language)) {
            perFileApplicability.push({ path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside this rule's declared languages.` });
            continue;
          }
          const syntaxErrors = unsupportedSyntax(file);
          if (syntaxErrors.length) {
            const reason = syntaxErrors[0].reason;
            abstentions.push({ path: file.path, line: syntaxErrors[0].line, reason });
            perFileApplicability.push({ path: file.path, applicable: false, reason: `Abstained: ${reason}` });
            continue;
          }
          perFileApplicability.push({ path: file.path, applicable: true, reason: 'File has lexically valid supported source for token-aware matching.' });
          const tokens = helpers.sourceFacts(file).tokens;
          for (let i = 0; i + 3 < tokens.length; i += 1) {
            if (tokens[i].type !== 'identifier' || tokens[i].value !== 'console' || tokens[i + 1].type !== 'punctuation' || tokens[i + 1].value !== '.' || (tokens[i - 1]?.type === 'punctuation' && tokens[i - 1].value === '.') || tokens[i + 2].type !== 'identifier' || !['log', 'debug', 'info'].includes(tokens[i + 2].value) || tokens[i + 3].type !== 'punctuation' || tokens[i + 3].value !== '(') continue;
            findings.push(finding({ ruleId: 'no-console-debug', path: file.path, line: tokens[i].line,
              reason: `Debug-level console.${tokens[i + 2].value} call remains in source.`,
              evidence: 'Recognized token sequence console.<log|debug|info>(; strings and comments are excluded.',
              correction: 'Remove the diagnostic call or route intentional diagnostics through the project logger.' }));
          }
        }
        const applicable = perFileApplicability.some((item) => item.applicable);
        return { applicable, reason: applicable ? 'JavaScript-family source was scanned with token-aware matching.' : 'Abstained: no lexically valid supported source was available.', findings, abstentions, perFileApplicability };
      },
    }],
  };
}
