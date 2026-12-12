import { defineRule } from 'vite-plus/lint/plugins';

export const noCommonjs = defineRule({
  meta: {
    type: 'problem',
    messages: { commonjs: 'Use ESM imports so the workspace dependency gate can check the import.' },
  },
  create(context) {
    return {
      TSImportEqualsDeclaration(node) {
        context.report({ node, messageId: 'commonjs' });
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          context.report({ node, messageId: 'commonjs' });
        }
      },
      Identifier(node) {
        // An import specifier has two identifiers even when the local name isn't aliased.
        if (node.parent.type === 'ImportSpecifier' && node.parent.local === node) {
          return;
        }
        if (node.name === 'createRequire') {
          context.report({ node, messageId: 'commonjs' });
        }
      },
    };
  },
});
