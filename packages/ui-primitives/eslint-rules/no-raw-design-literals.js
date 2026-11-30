import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { Linter } = require('eslint');

const COLOR_LITERAL_RE =
  /#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\s*\(/i;
const LENGTH_LITERAL_RE = /(^|[^\w-])(?:-?\d*\.?\d+)(px|rem)\b/i;
const SHADOW_UTILITY_RE = /(^|\s)shadow(?:-(?:sm|md|lg|xl|2xl|inner))?(?=\s|$)/;

const MESSAGE_ID = 'noRawDesignLiteral';

function isStringLike(node) {
  return node && (node.type === 'Literal' || node.type === 'TemplateElement');
}

function readString(node) {
  if (!isStringLike(node)) return null;
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : null;
  return typeof node.value?.cooked === 'string' ? node.value.cooked : null;
}

function isClassNameAttribute(node) {
  return node.type === 'JSXAttribute' && node.name?.type === 'JSXIdentifier' && node.name.name === 'className';
}

function isStyleAttribute(node) {
  return node.type === 'JSXAttribute' && node.name?.type === 'JSXIdentifier' && node.name.name === 'style';
}

function extractStringNodes(root, out = []) {
  if (!root || typeof root !== 'object') return out;

  if (isStringLike(root)) {
    out.push(root);
    return out;
  }

  if (root.type === 'TemplateLiteral') {
    for (const quasi of root.quasis) extractStringNodes(quasi, out);
    return out;
  }

  if (root.type === 'ConditionalExpression') {
    extractStringNodes(root.consequent, out);
    extractStringNodes(root.alternate, out);
    return out;
  }

  if (root.type === 'LogicalExpression') {
    extractStringNodes(root.left, out);
    extractStringNodes(root.right, out);
    return out;
  }

  if (root.type === 'ArrayExpression') {
    for (const element of root.elements) extractStringNodes(element, out);
    return out;
  }

  if (root.type === 'ObjectExpression') {
    for (const property of root.properties) {
      if (property?.type !== 'Property') continue;
      extractStringNodes(property.key, out);
      extractStringNodes(property.value, out);
    }
    return out;
  }

  if (root.type === 'CallExpression') {
    for (const arg of root.arguments) extractStringNodes(arg, out);
  }

  return out;
}

function classifyLiteral(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (COLOR_LITERAL_RE.test(value)) return 'raw color literal';
  if (SHADOW_UTILITY_RE.test(value)) return 'raw shadow utility';
  if (LENGTH_LITERAL_RE.test(value)) return 'raw length literal';
  return null;
}

function reportNode(context, node, value) {
  const kind = classifyLiteral(value);
  if (!kind) return;
  context.report({
    node,
    messageId: MESSAGE_ID,
    data: { kind, literal: value.trim() || value },
  });
}

const rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow raw design literals in ui-primitives; require token-backed values instead.',
    },
    schema: [],
    messages: {
      [MESSAGE_ID]:
        'Replace {{kind}} "{{literal}}" with a design token reference such as var(--openprim-*).',
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (!node.value) return;

        if (isClassNameAttribute(node)) {
          if (node.value.type === 'Literal') reportNode(context, node.value, node.value.value);
          if (node.value.type === 'JSXExpressionContainer') {
            for (const stringNode of extractStringNodes(node.value.expression)) {
              reportNode(context, stringNode, readString(stringNode));
            }
          }
          return;
        }

        if (isStyleAttribute(node) && node.value.type === 'JSXExpressionContainer') {
          for (const stringNode of extractStringNodes(node.value.expression)) {
            reportNode(context, stringNode, readString(stringNode));
          }
        }
      },
    };
  },
};

export default rule;

function lint(code) {
  const linter = new Linter();
  linter.defineRule('no-raw-design-literals', rule);
  return linter.verify(code, {
    env: { es2022: true },
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      ecmaFeatures: { jsx: true },
    },
    rules: {
      'no-raw-design-literals': 'warn',
    },
  });
}

function runSelfTest() {
  const shadowRed = lint('export function Demo(){return <div className="shadow-md" />}');
  assert.equal(shadowRed.length, 1, 'shadow-md should be flagged');
  assert.match(shadowRed[0].message, /raw shadow utility/i);

  const tokenGreen = lint(
    'export function Demo(){return <div style={{ boxShadow: "var(--openprim-shadow-md)" }} />}',
  );
  assert.equal(tokenGreen.length, 0, 'var(--openprim-shadow-md) should pass');

  const colorRed = lint('export function Demo(){return <div style={{ color: "#fff" }} />}');
  assert.equal(colorRed.length, 1, 'hex color should be flagged');

  const lengthRed = lint('export function Demo(){return <div style={{ padding: "12px" }} />}');
  assert.equal(lengthRed.length, 1, 'px length should be flagged');

  console.log('self-test: ok');
}

if (process.argv.includes('--self-test')) {
  const entry = fileURLToPath(import.meta.url);
  if (process.argv[1] === entry) runSelfTest();
}
