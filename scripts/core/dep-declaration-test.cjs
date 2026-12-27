'use strict';

/**
 * 依赖声明门禁：主进程 / 工具层 / 脚本里出现的**字面量** require('<裸模块>')，其模块必须已在
 * package.json 的 dependencies / devDependencies / optionalDependencies 里声明。
 *
 * 为什么需要它（2026-09-16 实测）：`scripts/eval/vector-store-semantic-probe.cjs` 曾经字面量
 * require('@zilliz/milvus2-sdk-node') —— 而该 SDK 是**刻意不写进 package.json 的可选依赖**
 * （见 electron/vectorStore/milvus.cjs 头部注释）。本机手动装过 SDK 时 `npm run check:js` 全绿，
 * CI（`npm ci` 后没有它）三平台全部 TS2307 → 整条门禁连续 8 次全红，`npm test` 与打包从未跑到。
 *
 * 本用例把「本机装了才绿」的偶然性变成「不需要安装任何可选依赖就能判定」的确定性检查：
 * 可选依赖请走惰性加载（模块名放常量/参数，如 milvus.cjs 的 `loadSdk()`），字面量 require 的
 * 只能是已声明的依赖。
 *
 * 用项目现有的 TypeScript 解析器识别调用。注释和字符串里的样例代码不是本文件的依赖。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('@typescript/typescript6');
const { builtinModules } = require('module');

const ROOT = path.join(__dirname, "../..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const declared = new Set([
  ...Object.keys(pkg.dependencies || {}),
  ...Object.keys(pkg.devDependencies || {}),
  ...Object.keys(pkg.optionalDependencies || {}),
]);
const builtins = new Set(builtinModules.concat(builtinModules.map((m) => 'node:' + m)));

/** 只收集直接字面量调用，保留调用所在行。模板的插值表达式仍需递归检查。 */
function literalRequires(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const found = [];
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const direct = ts.isIdentifier(callee) && callee.text === 'require';
      const member = ts.isPropertyAccessExpression(callee) && callee.name.text === 'require';
      const spec = node.arguments[0];
      if ((direct || member) && spec && (ts.isStringLiteral(spec) || ts.isNoSubstitutionTemplateLiteral(spec))) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push({ spec: spec.text, line: line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

assert.deepEqual(literalRequires('example.cjs', [
  `const fixture = "const app = require('express')"; // require('comment')`,
  "/* require('also-comment') */ const url = 'http://example.test'; require('real');",
  "require(\n  /* comment */ '@scope/name/subpath'\n);",
  "const text = `require('fixture') ${require('inside-interpolation')}`;",
  "module.require(`member`); require(dynamicName);",
].join('\n')), [
  { spec: 'real', line: 2 },
  { spec: '@scope/name/subpath', line: 3 },
  { spec: 'inside-interpolation', line: 6 },
  { spec: 'member', line: 7 },
]);

/** 收集待检查文件：electron/ 与 scripts/ 下的 .cjs（与 check:js 覆盖范围一致）。 */
function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.cache') continue;
      collect(full, out);
    } else if (entry.name.endsWith('.cjs')) {
      out.push(full);
    }
  }
  return out;
}

const files = collect(path.join(ROOT, 'electron')).concat(collect(path.join(ROOT, 'scripts')));

const violations = [];
let bareRequires = 0;
let totalRequires = 0;
for (const file of files) {
  for (const {spec, line} of literalRequires(file, fs.readFileSync(file, 'utf8'))) {
    totalRequires += 1;
    if (spec.startsWith('.') || path.isAbsolute(spec)) continue;
    if (spec.startsWith('node:') || builtins.has(spec)) continue;
    bareRequires += 1;
    const top = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (!declared.has(top)) violations.push(path.relative(ROOT, file).replace(/\\/g, '/') + ':' + line + ' → ' + spec);
  }
}

// 扫描范围自检：文件数/命中数过小说明扫描逻辑失效（不是「没问题」）。
assert.ok(
  files.length > 60 && totalRequires > 200 && bareRequires > 5,
  '扫描范围过小（文件 ' +
    files.length +
    ' 个 / 字面量 require ' +
    totalRequires +
    ' 处 / 其中裸模块 ' +
    bareRequires +
    ' 处），扫描逻辑可能失效'
);
assert.deepStrictEqual(
  violations,
  [],
  '以下字面量 require 的模块未在 package.json 声明（可选依赖请走惰性 loadSdk 形式的非常量 require）：\n  ' +
    violations.join('\n  ')
);

console.log(
  'DEP DECLARATION: PASS 扫描 ' +
    files.length +
    ' 个 .cjs、' +
    totalRequires +
    ' 处字面量 require（裸模块 ' +
    bareRequires +
    ' 处）全部已声明'
);
