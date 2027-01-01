export const cases = [
  { guide: 'c', extension: '.c', positive: '/* setup */\n#define APPLY(x) work(x); finish(x)\n', negative: '// #define APPLY(x) work(x); finish(x)\n#define APPLY(x) do { work(x); finish(x); } while (0)\n#define VALUE 3\n', malformed: '/* open comment\n' },
  { guide: 'cpp', extension: '.cpp', positive: "void emit() {\n  stream << value << std::endl;\n}\n", negative: "// stream << std::endl;\nconst char* text = \"std::endl\";\n", malformed: 'const char* text = "open\n' },
  { guide: 'rust', extension: '.rs', positive: 'fn label(name: &String) {}\n', negative: '// fn label(name: &String) {}\nfn label(name: &str) {}\n', malformed: 'let text = "open\n' },
  { guide: 'zig', extension: '.zig', positive: 'fn run() void { unreachable; }\n', negative: '// unreachable;\nconst text = "unreachable;";\n', malformed: 'const text = "open\n' },
  { guide: 'd', extension: '.d', positive: '@trusted int read() { return 0; }\n', negative: '// @trusted\nint read() { return 0; }\n', malformed: 'string text = "open\n' },
  { guide: 'nim', extension: '.nim', positive: 'let value = cast[int](address)\n', negative: '# cast[int](address)\nlet text = "cast[int](fake)"\n', malformed: 'let text = "open\n' },
  { guide: 'ada', extension: '.adb', positive: 'pragma Suppress (Range_Check);\n', negative: '-- pragma Suppress (Range_Check);\nMessage := "pragma Suppress (Range_Check);";\n', malformed: 'Message := "open\n' },
  { guide: 'assembly', extension: '.s', positive: '.globl work\nwork:\n  push %rbp\n  mov %rsp, %rbp\n  ret\n', negative: '# push %rbp\nmessage: .asciz "push %rbp"\n.globl work\nwork:\n.cfi_startproc\n  push %rbp\n.cfi_endproc\n', malformed: '.ascii "open\n' },
];
