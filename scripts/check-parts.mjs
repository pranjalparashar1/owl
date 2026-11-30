// Every tappable element in Owl's JSX names its part (data-part), and every name is in
// docs/Glossary.md (Learnings rule 24). Runs before every build, so an unnamed part fails the deploy.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const root = new URL('..', import.meta.url).pathname;
const glossary = readFileSync(join(root, 'docs/Glossary.md'), 'utf8');
const names = new Set();
for (const line of glossary.split('## Renames')[0].split('\n')) {
  const m = /^\|\s*([^|]+?)\s*\|/.exec(line);
  if (m && !/^-+$/.test(m[1])) names.add(m[1].replace(/\*\*/g, ''));
}

const NATIVE = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary']);
const HANDLER = /^on(Click|Pointer(Down|Up)|Touch(Start|End)|Mouse(Down|Up)|ContextMenu)$/;
const ROLES = new Set(['button', 'slider', 'tab', 'menuitem', 'option', 'radio', 'switch', 'checkbox', 'link']);

const files = [];
const walk = (d) =>
  readdirSync(d).forEach((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.tsx')) files.push(p);
  });
walk(join(root, 'src'));

const problems = [];
const used = new Set();
for (const file of files) {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // returns whether this element names a part, so its children count as named
  const check = (node, named) => {
    const tag = node.tagName.getText(src);
    const attrs = new Map();
    for (const a of node.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(src), a.initializer);
    // a component that names its parts takes them as a `part` prop (Stepper)
    const named_ = attrs.get('part');
    if (named_ && ts.isStringLiteral(named_)) {
      used.add(named_.text);
      if (!names.has(named_.text)) problems.push(`${where(node)} part "${named_.text}" is not a plain name in docs/Glossary.md`);
    }
    const part = attrs.get('data-part');
    if (part) {
      const lits = [];
      const collect = (n) => {
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) lits.push(n.text);
        ts.forEachChild(n, collect);
      };
      collect(part);
      for (const l of lits) {
        used.add(l);
        if (!names.has(l)) problems.push(`${where(node)} data-part "${l}" is not a plain name in docs/Glossary.md`);
      }
      return true;
    }
    if (/^[a-z]/.test(tag)) {
      const role = attrs.get('role');
      const roleText = role && ts.isStringLiteral(role) ? role.text : '';
      const native = NATIVE.has(tag) && !(tag === 'input' && named);
      const handler = [...attrs.keys()].some((k) => HANDLER.test(k));
      if (native || ROLES.has(roleText) || (handler && !named))
        problems.push(`${where(node)} <${tag}> is tappable but has no data-part`);
    }
    return named;
  };
  const visit = (node, named) => {
    if (ts.isJsxElement(node)) {
      const here = check(node.openingElement, named);
      node.openingElement.attributes.properties.forEach((a) => visit(a, named));
      node.children.forEach((c) => visit(c, here));
      return;
    }
    if (ts.isJsxSelfClosingElement(node)) {
      check(node, named);
      node.attributes.properties.forEach((a) => visit(a, named));
      return;
    }
    ts.forEachChild(node, (c) => visit(c, named));
  };
  const where = (n) => {
    const { line } = src.getLineAndCharacterOfPosition(n.getStart(src));
    return `${relative(root, file)}:${line + 1}`;
  };
  visit(src, false);
}

if (problems.length) {
  console.error(`Unnamed or unknown parts (${problems.length}). Name each part in docs/Glossary.md and set data-part:\n`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`check-parts: ${used.size} part names, all in the Glossary`);
