// Keep the script's strict reply options tied to the compiler-produced golden schemas.
import { strictReplyValidatorSource } from '../scripts/orchestrations/schema.mjs';
export const REPLY_FORMAT = 'ratio-strict-v1';

const START = '// doctrine:reply-schemas:begin';
const END = '// doctrine:reply-schemas:end';

export const strictScript = (source, schemas) => {
  const start = source.indexOf(START + '\n');
  const end = source.indexOf(END);
  if (start < 0 || end < start) throw new Error('Missing strict reply schema markers');
  const block = Object.entries(schemas).map(([name, schema]) => '  ' + name + ': ' + JSON.stringify(schema) + ',').join('\n');
  const validator = schemas.ChildReport ? strictReplyValidatorSource() + '\n' : '';
  return source.slice(0, start) + START + '\n' + validator + 'const STRICT_REPLIES = {\n' + block + '\n}\n' + source.slice(end);
};

/** Keep each recorded reply type equal to the adjacent real adapter's monomorphic dispatch. */
export function assertStrictBindings(name, native, schemas) {
  const typedCalls = [...native.matchAll(/agents\.delegate_as::<(\w+)>/g)].map((match) => match[1]);
  const boundCalls = [...native.matchAll(/host\.strict_reply[^\n]+json\.schema::<(\w+)>\(\)\)/g)].map((match) => {
    const after = native.slice(match.index + match[0].length);
    const decoded = after.match(/json\.decode::<(\w+)\?>/)?.[1];
    const dispatched = after.match(/agents\.delegate_as::<(\w+)>/)?.[1];
    const type = match[1];
    if (type !== dispatched || type !== decoded) throw new Error(name + ' has inconsistent strict reply types at ' + type);
    return type;
  });
  if (name === 'swarm-roadmap') {
    const snapshot = native.match(/host\.schema_identity\(identity, json\.schema::<(\w+)>/);
    const decode = native.match(/json\.decode::<(\w+)\?>\(host\.trace_reply\(children/);
    const actual = native.match(/agents\.delegate_as::<(\w+)>\(request\.brief, package:/);
    if (!snapshot || snapshot[1] !== decode?.[1] || snapshot[1] !== actual?.[1]) {
      throw new Error(name + ' has inconsistent strict child reply types');
    }
    boundCalls.push(snapshot[1]);
  }
  const keys = Object.keys(schemas).sort().join(',');
  if (keys !== typedCalls.sort().join(',') || keys !== boundCalls.sort().join(',')) {
    throw new Error(name + ' must bind and export every typed dispatch');
  }
}
