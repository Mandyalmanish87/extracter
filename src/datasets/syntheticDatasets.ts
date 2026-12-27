/**
 * EXTRACTER — 12 Synthetic Test Datasets
 *
 * Covers every required content category for QA, regression testing,
 * and interactive demo imports directly inside the app.
 */

export interface SyntheticDatasetEntry {
  id: string;
  title: string;
  category: string;
  description: string;
  buildExportJson: () => Record<string, unknown>;
}

const SAMPLE_CIRCUIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 140" width="420" height="140">
  <rect x="0" y="0" width="420" height="140" fill="#131517" rx="8"/>
  <line x1="40" y1="35" x2="140" y2="35" stroke="#c6f135" stroke-width="2.5"/>
  <polyline points="140,35 150,20 165,50 180,20 195,50 210,20 225,50 235,35" fill="none" stroke="#eceee9" stroke-width="2.5"/>
  <line x1="235" y1="35" x2="360" y2="35" stroke="#c6f135" stroke-width="2.5"/>
  <line x1="360" y1="35" x2="360" y2="105" stroke="#c6f135" stroke-width="2.5"/>
  <line x1="360" y1="105" x2="40" y2="105" stroke="#c6f135" stroke-width="2.5"/>
  <line x1="40" y1="105" x2="40" y2="35" stroke="#c6f135" stroke-width="2.5"/>
  <circle cx="40" cy="70" r="16" fill="#131517" stroke="#c6f135" stroke-width="2"/>
  <text x="40" y="75" text-anchor="middle" fill="#eceee9" font-size="13" font-family="monospace">V</text>
  <text x="188" y="14" text-anchor="middle" fill="#c6f135" font-size="12" font-family="monospace">R = 100 Ω</text>
  <text x="200" y="128" text-anchor="middle" fill="#9aa09a" font-size="11" font-family="monospace">Series Loop: I = V / R</text>
</svg>`;

const SAMPLE_MOLECULE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 160" width="260" height="160">
  <rect x="0" y="0" width="260" height="160" fill="#131517" rx="8"/>
  <polygon points="130,30 175,56 175,104 130,130 85,104 85,56" fill="none" stroke="#c6f135" stroke-width="2.5"/>
  <polygon points="130,43 163,62 163,98 130,117 97,98 97,62" fill="none" stroke="#eceee9" stroke-width="1.5" stroke-dasharray="6,4"/>
  <text x="130" y="149" text-anchor="middle" fill="#9aa09a" font-size="11" font-family="monospace">Benzene Ring (C6H6)</text>
</svg>`;

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

function linearConv(id: string, title: string, msgs: { role: string; content: unknown; metadata?: Record<string, unknown> }[]) {
  const mapping: Record<string, unknown> = {};
  let prev: string | null = null;
  msgs.forEach((m, idx) => {
    const nodeId = `${id}_n${idx + 1}`;
    const nextId = idx < msgs.length - 1 ? `${id}_n${idx + 2}` : null;
    mapping[nodeId] = {
      id: nodeId,
      parent: prev,
      children: nextId ? [nextId] : [],
      message: {
        id: nodeId,
        author: { role: m.role },
        create_time: 1735000000 + idx * 90,
        content: typeof m.content === 'string' ? { content_type: 'text', parts: [m.content] } : m.content,
        metadata: m.metadata ?? {},
      },
    };
    prev = nodeId;
  });
  return {
    id,
    conversation_id: id,
    title,
    create_time: 1735000000,
    update_time: 1735000900,
    current_node: msgs.length > 0 ? `${id}_n${msgs.length}` : null,
    mapping,
  };
}

export const SYNTHETIC_DATASETS: SyntheticDatasetEntry[] = [
  {
    id: 'ds-01-math',
    title: 'Engineering Mathematics — Integrals & Matrices',
    category: 'Mathematics',
    description: 'Inline math, display integrals, aligned derivations, limits, and matrices.',
    buildExportJson: () =>
      linearConv('conv_math', 'Engineering Mathematics — Integrals & Matrices', [
        { role: 'user', content: 'Show me a definite integral, a matrix determinant, and an aligned derivation.' },
        {
          role: 'assistant',
          content: [
            '## Definite Integrals & Gaussian Form',
            'The fundamental theorem relates accumulation to antiderivatives: $F(b) - F(a) = \\int_a^b f(x)\\,dx$.',
            '$$\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$',
            '## Matrix Representation',
            'Consider the transformation matrix $A$:',
            '$$\\begin{bmatrix} 2 & -1 & 0 \\\\ -1 & 2 & -1 \\\\ 0 & -1 & 2 \\end{bmatrix}$$',
            '## Aligned Derivation',
            '$$\\begin{aligned} \\lim_{x \\to 0} \\frac{\\sin x}{x} &= 1 \\\\ \\sum_{n=1}^{\\infty} \\frac{1}{n^2} &= \\frac{\\pi^2}{6} \\end{aligned}$$',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-02-ee',
    title: 'Electrical Engineering — Circuits & KVL',
    category: 'Engineering',
    description: 'SVG series circuit diagram, Ohm law equations, and component table.',
    buildExportJson: () =>
      linearConv('conv_ee', 'Electrical Engineering — Circuits & KVL', [
        { role: 'user', content: 'Explain Kirchhoff Voltage Law with a simple series circuit diagram.' },
        {
          role: 'assistant',
          content: [
            '## Series Resistive Circuit',
            SAMPLE_CIRCUIT_SVG,
            'By Kirchhoff’s Voltage Law (KVL):',
            '$$V_s - I R_1 - I R_2 = 0 \\implies I = \\frac{V_s}{R_1 + R_2}$$',
            '| Component | Symbol | Unit | Role |\n| :--- | :---: | :---: | :--- |\n| Resistor | $R$ | $\\Omega$ | Limits current |\n| Capacitor | $C$ | F | Stores electric field energy |\n| Inductor | $L$ | H | Stores magnetic field energy |',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-03-chem',
    title: 'Chemistry — Reactions & Benzene Ring',
    category: 'Chemistry',
    description: 'Chemical stoichiometry with mhchem, molecular SVG, and thermodynamic callout.',
    buildExportJson: () =>
      linearConv('conv_chem', 'Chemistry — Reactions & Benzene Ring', [
        { role: 'user', content: 'Give the Haber-Bosch reaction and show benzene structure.' },
        {
          role: 'assistant',
          content: [
            '## Haber-Bosch Equilibrium',
            '$$\\ce{N2(g) + 3H2(g) <=> 2NH3(g)}$$',
            '$$\\ce{2H2 + O2 -> 2H2O}$$',
            '## Aromatic Structure (Benzene)',
            SAMPLE_MOLECULE_SVG,
            '> [!NOTE] High pressure shifts the Haber equilibrium toward ammonia production.',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-04-english',
    title: 'English Morphology — Prefixes & Suffixes',
    category: 'English',
    description: 'Structured table of prefixes, suffixes, nested lists, and usage examples.',
    buildExportJson: () =>
      linearConv('conv_eng', 'English Morphology — Prefixes & Suffixes', [
        { role: 'user', content: 'Summarize common academic prefixes and suffixes with examples.' },
        {
          role: 'assistant',
          content: [
            '## Academic Affixes',
            '| Affix | Type | Meaning | Example |\n| :--- | :--- | :--- | :--- |\n| `pre-` | Prefix | before | *preview, predict* |\n| `un-` | Prefix | not / opposite | *unbounded, unstable* |\n| `-tion` | Suffix | state / process | *derivation, extraction* |\n| `-able` | Suffix | capable of | *editable, searchable* |',
            '- **Prefix strategy**',
            '  - Identify root word first',
            '  - Check Latin or Greek origin',
            '- **Suffix strategy**',
            '  - Determine resulting part of speech',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-05-code',
    title: 'Programming — Long TypeScript & Terminal Output',
    category: 'Programming',
    description: 'Syntax-highlighted TypeScript code block, JSON config, and terminal output.',
    buildExportJson: () =>
      linearConv('conv_code', 'Programming — Long TypeScript & Terminal Output', [
        { role: 'user', content: 'Write a robust retry helper in TypeScript with exponential backoff.' },
        {
          role: 'assistant',
          content: [
            '## Retry Helper Implementation',
            '```typescript retry.ts\nexport interface RetryOptions {\n  maxAttempts: number;\n  baseDelayMs: number;\n}\n\nexport async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {\n  let lastErr: unknown;\n  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {\n    try {\n      return await fn();\n    } catch (err) {\n      lastErr = err;\n      if (attempt < opts.maxAttempts) {\n        const delay = opts.baseDelayMs * Math.pow(2, attempt - 1);\n        await new Promise((r) => setTimeout(r, delay));\n      }\n    }\n  }\n  throw lastErr;\n}\n```',
            '```json\n{\n  "maxAttempts": 4,\n  "baseDelayMs": 150\n}\n```',
            '```terminal\n$ npm test\nPASS  src/retry.test.ts (4 tests)\n```',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-06-media-links',
    title: 'Images, Captions & External References',
    category: 'Media',
    description: 'Embedded PNG data image, captions, hyperlinks, and footnote citations.',
    buildExportJson: () =>
      linearConv('conv_media', 'Images, Captions & External References', [
        { role: 'user', content: 'Attach a sample image with a citation link.' },
        {
          role: 'assistant',
          content: [
            `![Sample calibration swatch](${TINY_PNG_DATA_URL} "Figure 1: Embedded calibration swatch")`,
            'Reference documentation is hosted at [MDN Web Docs](https://developer.mozilla.org/)[^1].',
            '[^1]: Mozilla Developer Network, Web Standards Reference.',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-07-tables',
    title: 'Complex Comparison Tables',
    category: 'Tables',
    description: 'Multi-column aligned tables with formatted inline code and math cells.',
    buildExportJson: () =>
      linearConv('conv_tables', 'Complex Comparison Tables', [
        { role: 'user', content: 'Compare sorting algorithms in a clean table.' },
        {
          role: 'assistant',
          content: [
            '| Algorithm | Best | Average | Worst | Space | Stable |\n| :--- | :---: | :---: | :---: | :---: | :---: |\n| Merge Sort | $O(n \\log n)$ | $O(n \\log n)$ | $O(n \\log n)$ | $O(n)$ | Yes |\n| Quick Sort | $O(n \\log n)$ | $O(n \\log n)$ | $O(n^2)$ | $O(\\log n)$ | No |\n| Heap Sort | $O(n \\log n)$ | $O(n \\log n)$ | $O(n \\log n)$ | $O(1)$ | No |',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-08-mermaid',
    title: 'Mermaid Diagrams — Extraction Pipeline',
    category: 'Diagrams',
    description: 'Mermaid flowchart and sequence diagram blocks.',
    buildExportJson: () =>
      linearConv('conv_mmd', 'Mermaid Diagrams — Extraction Pipeline', [
        { role: 'user', content: 'Diagram the EXTRACTER pipeline using Mermaid.' },
        {
          role: 'assistant',
          content: [
            '```mermaid EXTRACTER Pipeline\nflowchart LR\n  A[Import Adapter] --> B[UCR Model]\n  B --> C[Reconstruction]\n  C --> D[PDF / DOCX / HTML / MD]\n```',
          ].join('\n\n'),
        },
      ]),
  },
  {
    id: 'ds-09-missing-media',
    title: 'Missing Attachments & Broken Pointers',
    category: 'Edge Cases',
    description: 'Tests transparent reporting of missing image asset pointers without fabrication.',
    buildExportJson: () =>
      linearConv('conv_missing', 'Missing Attachments & Broken Pointers', [
        {
          role: 'user',
          content: {
            content_type: 'multimodal_text',
            parts: [
              {
                content_type: 'image_asset_pointer',
                asset_pointer: 'file-service://file-missing-diagram-001',
                name: 'lab-oscilloscope.png',
              },
              'Please analyze this oscilloscope waveform.',
            ],
          },
        },
        {
          role: 'assistant',
          content: 'The waveform shows a damped sinusoidal response indicating an underdamped RLC circuit.',
        },
      ]),
  },
  {
    id: 'ds-10-branches',
    title: 'Branching Conversation Tree',
    category: 'Branches',
    description: 'Multiple alternative branches reconstructed from parent-child node mapping.',
    buildExportJson: () => ({
      id: 'conv_branches',
      conversation_id: 'conv_branches',
      title: 'Branching Conversation Tree',
      create_time: 1735000000,
      current_node: 'b_ans_2',
      mapping: {
        b_root: {
          id: 'b_root',
          parent: null,
          children: ['b_ans_1', 'b_ans_2'],
          message: {
            id: 'b_root',
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['Compare recursion vs iteration.'] },
          },
        },
        b_ans_1: {
          id: 'b_ans_1',
          parent: 'b_root',
          children: [],
          message: {
            id: 'b_ans_1',
            author: { role: 'assistant' },
            content: { content_type: 'text', parts: ['**Alternative Branch:** Recursion mirrors mathematical induction directly.'] },
          },
        },
        b_ans_2: {
          id: 'b_ans_2',
          parent: 'b_root',
          children: [],
          message: {
            id: 'b_ans_2',
            author: { role: 'assistant' },
            content: { content_type: 'text', parts: ['**Primary Branch:** Iteration avoids call-stack overhead and guarantees $O(1)$ stack space.'] },
          },
        },
      },
    }),
  },
  {
    id: 'ds-11-unsupported',
    title: 'Unsupported & Custom Content Blocks',
    category: 'Edge Cases',
    description: 'Unknown content_type payload preserved completely as fallback block.',
    buildExportJson: () =>
      linearConv('conv_unknown', 'Unsupported & Custom Content Blocks', [
        { role: 'user', content: 'Run the custom telemetry widget.' },
        {
          role: 'assistant',
          content: {
            content_type: 'custom_interactive_widget_v9',
            widgetId: 'w-42',
            label: 'Interactive 3D Field Plot',
            dataPoints: [1.2, 3.4, 5.6],
          },
        },
      ]),
  },
  {
    id: 'ds-12-large',
    title: 'Large Archive Stress Test (150 Messages)',
    category: 'Performance',
    description: '150 alternating user/assistant messages with math and code for pagination testing.',
    buildExportJson: () => {
      const msgs: { role: string; content: string }[] = [];
      for (let i = 1; i <= 75; i++) {
        msgs.push({ role: 'user', content: `Topic #${i}: Explain concept ${i} briefly.` });
        msgs.push({
          role: 'assistant',
          content: `### Concept ${i}\n\nExplanation for module **${i}** with equation $E_${i} = \\frac{1}{2} k x_${i}^2$.`,
        });
      }
      return linearConv('conv_large', 'Large Archive Stress Test (150 Messages)', msgs);
    },
  },
];

/**
 * Combines all 12 synthetic datasets into a single OpenAI-compatible conversations.json payload.
 */
export function buildAllSyntheticExportJson(): Record<string, unknown>[] {
  return SYNTHETIC_DATASETS.map((d) => d.buildExportJson());
}
