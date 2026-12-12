import { describe, expect, it } from 'vitest';
import { checkFile, scanRepo } from './check-standards.ts';

describe('checkFile: explicit-import-extension', () => {
  it('flags relative imports missing .ts/.tsx extensions', () => {
    const findings = checkFile({
      path: 'apps/client/src/App.tsx',
      content: [
        "import { foo } from './foo';",
        "import type { Bar } from '../shared/bar';",
        "export { baz } from './baz';",
        "const mod = await import('./dyn');",
      ].join('\n'),
    });
    expect(findings.map((f) => [f.rule, f.line])).toEqual([
      ['explicit-import-extension', 1],
      ['explicit-import-extension', 2],
      ['explicit-import-extension', 3],
      ['explicit-import-extension', 4],
    ]);
  });

  it('allows explicit extensions and bare package imports', () => {
    const findings = checkFile({
      path: 'apps/client/src/App.tsx',
      content: [
        "import React from 'react';",
        "import { x } from '@dmd/shared';",
        "import { foo } from './foo.ts';",
        "import { Bar } from './Bar.tsx';",
        "import './styles.css';",
        "// import { ignored } from './no-ext';",
      ].join('\n'),
    });
    expect(findings).toEqual([]);
  });
});

describe('checkFile: no-react-hooks-in-game-logic', () => {
  it('flags useState and useEffect in client game-logic modules', () => {
    const stateFindings = checkFile({
      path: 'apps/client/src/state/actions.ts',
      content: "import { useState, useEffect } from 'react';\nconst [a] = useState(0);\n",
    });
    expect(stateFindings.length).toBe(3);
    expect(stateFindings.every((f) => f.rule === 'no-react-hooks-in-game-logic')).toBe(true);

    const gameFindings = checkFile({
      path: 'apps/client/src/game/mineView.ts',
      content: 'useEffect(() => {});\n',
    });
    expect(gameFindings.map((f) => [f.rule, f.line])).toEqual([['no-react-hooks-in-game-logic', 1]]);
  });

  it('ignores comments/strings and allows useState in components', () => {
    expect(
      checkFile({
        path: 'apps/client/src/state/world.ts',
        content: "// No useEffect here.\nconst msg = 'useState';\n",
      }),
    ).toEqual([]);

    expect(
      checkFile({
        path: 'apps/client/src/components/frozenTitle.ts',
        content: "import { useState } from 'react';\nconst [held, setHeld] = useState(null);\n",
      }),
    ).toEqual([]);
  });
});

describe('checkFile: no-csp-violations', () => {
  it('flags inline <script>, <style>, eval(), and HTML style="..." attributes', () => {
    const htmlFindings = checkFile({
      path: 'apps/client/index.html',
      content: [
        '<script>alert(1)</script>',
        '<script src="/x.js">inline()</script>',
        '<style>body { color: red; }</style>',
        '<div style="color: red">hi</div>',
        "<span style='color: blue'>hi</span>",
      ].join('\n'),
    });
    expect(htmlFindings.map((f) => [f.rule, f.line])).toEqual([
      ['no-csp-violations', 1],
      ['no-csp-violations', 2],
      ['no-csp-violations', 3],
      ['no-csp-violations', 4],
      ['no-csp-violations', 5],
    ]);

    const tsFindings = checkFile({
      path: 'apps/client/src/main.tsx',
      content: "eval('1 + 1');\n",
    });
    expect(tsFindings.map((f) => [f.rule, f.line])).toEqual([['no-csp-violations', 1]]);
  });

  it('allows external <script src>, React style={...}, and JS .style property', () => {
    expect(
      checkFile({
        path: 'apps/client/index.html',
        content: '<script src="/dmd-env.js"></script>\n<script type="module" src="/src/main.tsx"></script>\n',
      }),
    ).toEqual([]);

    expect(
      checkFile({
        path: 'apps/client/src/components/Hud.tsx',
        content: "export const Hud = () => <div style={{ color: 'red' }} />;\ntheme.style = 'crt';\nobj.eval('ok');\n",
      }),
    ).toEqual([]);
  });
});

describe('scanRepo', () => {
  it('passes cleanly across all tracked source files', () => {
    expect(scanRepo()).toEqual([]);
  });
});
