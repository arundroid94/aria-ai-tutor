// Demo lessons (Phase 1): fixed teaching scripts that exercise the board without AI. Each step
// is what Aria would say plus the board ops that go with it. In Phase 2 the AI orchestrator
// produces exactly this shape, and the steps are paced by Aria's real voice instead of a timer.
//   mode: 'hybrid'      question first, then steps + annotations as she explains
//         'progressive' content revealed piece by piece
//         'instant'     everything shown at once, then explained with highlights and notes

export const DEMO_LESSONS = [
  {
    id: 'maths-linear',
    title: 'Maths · Solve 2x + 5 = 15',
    subject: 'Mathematics',
    mode: 'hybrid',
    steps: [
      {
        say: "Here's the question. We need to find the value of x.",
        ops: [
          { op: 'clear' },
          { op: 'section', id: 'sec1', title: 'Linear equations', subject: 'Mathematics' },
          { op: 'question', id: 'q', tex: String.raw`\text{Solve: } 2x \cssId{plus5}{+\,5} = 15`, label: 'Question 5' },
        ],
      },
      {
        say: 'To get x on its own, first we have to remove this plus five.',
        ops: [{ op: 'highlight', target: 'q', part: 'plus5', color: 'yellow' }],
      },
      {
        say: 'Whatever we do to one side, we do to the other. So we subtract five from both sides.',
        ops: [{ op: 'math', id: 'm1', tex: String.raw`2x + 5 \cssId{m5a}{-\,5} = 15 \cssId{m5b}{-\,5}`, note: 'subtract 5 from both sides', block: 'new' }],
      },
      {
        say: 'Plus five and minus five cancel out, and fifteen minus five is ten.',
        ops: [{ op: 'math', id: 'm2', tex: '2x = 10' }, { op: 'arrow', from: 'm1', to: 'm2', label: 'simplify' }],
      },
      {
        say: 'Now two x means two times x. To undo multiplying by two, we divide both sides by two.',
        ops: [{ op: 'math', id: 'm3', tex: String.raw`\frac{2x}{2} = \frac{10}{2}`, note: 'divide both sides by 2' }],
      },
      {
        say: 'So x equals five.',
        ops: [{ op: 'math', id: 'm4', tex: 'x = 5' }, { op: 'box', target: 'm4', color: 'green' }],
      },
      {
        say: "Let's check. Put five back in: two times five is ten, plus five is fifteen. It works!",
        ops: [{ op: 'math', id: 'c1', tex: String.raw`2(5) + 5 = 10 + 5 = 15 \;\checkmark`, block: 'new', note: 'check by substituting' }],
      },
      {
        say: 'Your turn. Try this one in your notebook and tell me when you are done.',
        ops: [
          { op: 'section', id: 'sec2', title: 'Practice', subject: 'Mathematics' },
          { op: 'question', id: 'p1', tex: String.raw`\text{Solve: } 3x - 4 = 11`, label: 'Try this one' },
          { op: 'text', id: 'p1-hint', text: 'Hint: first undo the "− 4", then the "× 3".', style: 'hint' },
        ],
      },
    ],
  },
  {
    id: 'biology-photosynthesis',
    title: 'Biology · Photosynthesis',
    subject: 'Biology',
    mode: 'progressive',
    steps: [
      {
        say: 'Today we will learn how plants make their own food. This is called photosynthesis.',
        ops: [
          { op: 'clear' },
          { op: 'section', id: 'bio', title: 'Photosynthesis', subject: 'Biology' },
          { op: 'text', id: 'def', text: 'Plants use sunlight to turn water and carbon dioxide into glucose (food) and oxygen.' },
        ],
      },
      {
        say: 'Three things go in: sunlight, water from the roots, and carbon dioxide from the air. Two things come out: glucose and oxygen.',
        ops: [{
          op: 'diagram',
          id: 'flow',
          mermaid: `flowchart LR
  S[Sunlight] --> P((Photosynthesis in the leaf))
  W[Water from roots] --> P
  C[Carbon dioxide from air] --> P
  P --> G[Glucose: food]
  P --> O[Oxygen: released]`,
        }],
      },
      {
        say: 'It all happens inside the leaf, in tiny green parts called chloroplasts.',
        ops: [{ op: 'highlight', target: 'flow', node: 'P', color: 'green' }, { op: 'note', target: 'flow', node: 'P', text: 'Chloroplasts contain chlorophyll, the green pigment that captures light.', color: 'green' }],
      },
      {
        say: 'Here is the same process written as an equation.',
        ops: [{ op: 'math', id: 'eq', tex: String.raw`\ce{6CO2 + 6H2O ->[\text{light}] C6H12O6 + 6O2}`, block: 'new' }],
      },
      {
        say: 'Let us sort the inputs and outputs in a table.',
        ops: [{ op: 'table', id: 'tbl', rows: [['Goes in', 'Comes out'], ['Carbon dioxide', 'Glucose'], ['Water', 'Oxygen'], ['Light energy', '']] }],
      },
      {
        say: 'Remember: oxygen is a product. Plants release it, and that is the oxygen we breathe.',
        ops: [{ op: 'highlight', target: 'tbl', node: 'r2c1', color: 'yellow' }, { op: 'note', target: 'tbl', node: 'r2c1', text: 'Oxygen is released through tiny pores called stomata.', color: 'purple' }],
      },
      {
        say: 'Quick check: what are the two products of photosynthesis?',
        ops: [{ op: 'text', id: 'qq', text: 'Quick check: name the two products of photosynthesis.', style: 'hint' }],
      },
    ],
  },
  {
    id: 'maths-instant',
    title: 'Maths · Full solution, then explain',
    subject: 'Mathematics',
    mode: 'instant',
    steps: [
      {
        say: 'Here is the complete solution. Let me walk you through it.',
        ops: [
          { op: 'clear' },
          { op: 'section', id: 'sol', title: 'Fractions: add 1/2 + 1/3', subject: 'Mathematics' },
          { op: 'math', id: 'f1', tex: String.raw`\frac{1}{2} + \frac{1}{3}`, block: 'new' },
          { op: 'math', id: 'f2', tex: String.raw`= \frac{\cssId{n3}{3}}{6} + \frac{\cssId{n2}{2}}{6}` },
          { op: 'math', id: 'f3', tex: String.raw`= \frac{5}{6}` },
        ],
      },
      {
        say: 'We cannot add halves and thirds directly, because the bottom numbers are different.',
        ops: [{ op: 'circle', target: 'f1', color: 'red' }, { op: 'note', target: 'f1', text: 'different denominators', color: 'red' }],
      },
      {
        say: 'Six is the smallest number both two and three divide into, so we rewrite both fractions in sixths.',
        ops: [{ op: 'highlight', target: 'f2', part: 'n3', color: 'blue' }, { op: 'highlight', target: 'f2', part: 'n2', color: 'blue' }, { op: 'note', target: 'f2', text: '1/2 = 3/6 and 1/3 = 2/6', color: 'blue' }],
      },
      {
        say: 'Now the bottoms match, so we just add the tops: three plus two is five. Five sixths.',
        ops: [{ op: 'box', target: 'f3', color: 'green' }, { op: 'note', target: 'f3', text: 'add the numerators', color: 'green' }],
      },
    ],
  },
];
