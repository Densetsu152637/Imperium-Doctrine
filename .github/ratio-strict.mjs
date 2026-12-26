// Keep the script's strict reply options tied to the compiler-produced golden schemas.
export const REPLY_FORMAT = 'ratio-strict-v1';

const START = '// doctrine:reply-schemas:begin';
const END = '// doctrine:reply-schemas:end';

export const strictScript = (source, schemas) => {
  const start = source.indexOf(START + '\n');
  const end = source.indexOf(END);
  if (start < 0 || end < start) throw new Error('Missing strict reply schema markers');
  const block = Object.entries(schemas).map(([name, schema]) => '  ' + name + ': ' + JSON.stringify(schema) + ',').join('\n');
  return source.slice(0, start) + START + '\nconst STRICT_REPLIES = {\n' + block + '\n}\n' + source.slice(end);
};
