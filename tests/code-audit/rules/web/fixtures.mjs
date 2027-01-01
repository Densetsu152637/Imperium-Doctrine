export const cases = [
  { guide: 'react', language: 'javascript-family', path: 'src/Widget.tsx', positive: 'useEffect(async () => { await load(); }, []);', negative: 'useEffect(() => { return () => stop(); }, []);', malformed: 'useEffect(() => {' },
  { guide: 'css', language: 'css', path: 'src/widget.css', positive: '.x { color: red !important; }', negative: '/* !important */ .x { color: "!important"; }', malformed: '.x { color: red; /*' },
  { guide: 'html', language: 'html', path: 'pages/index.html', positive: '<a href="/" target="_blank">link</a>', negative: '<a href="/" target="_blank" rel="noopener noreferrer">link</a>', malformed: '<a target="_blank"' },
  { guide: 'sql', language: 'sql', path: 'db/query.sql', positive: 'SELECT * FROM accounts;', negative: '-- SELECT *\nSELECT id FROM accounts;', malformed: "SELECT 'unclosed" },
  { guide: 'solidity', language: 'solidity', path: 'contracts/Vault.sol', positive: 'require(tx.origin == owner);', negative: '// require(tx.origin == owner);\nrequire(msg.sender == owner);', malformed: 'require(tx.origin == owner;' },
  { guide: 'godot-scene', language: 'godot-scene', path: 'game/listener.gd', positive: 'func _ready():\n    signal.connect(_on_signal)', negative: 'signal.connect(_on_signal)\nsignal.disconnect(_on_signal)', malformed: 'signal.connect("unterminated)' },
  { guide: 'webassembly', language: 'webassembly', path: 'wasm/module.wat', positive: Array.from({ length: 13 }, (_, i) => `(export "f${i}" (func $f${i}))`).join('\n'), negative: '(module (export "run" (func $run)))', malformed: '(module (export "broken"' },
];
