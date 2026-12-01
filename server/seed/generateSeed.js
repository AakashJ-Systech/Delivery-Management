import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const CLIENTS = [
  'Northwind Insurance',
  'Contoso Pharma',
  'Fabrikam Manufacturing',
  'Tailspin Health',
  'Woodgrove Bank',
  'Litware Retail',
  'Adventure Works',
  'Proseware Life',
  'Fourth Coffee',
  'Wingtip Logistics',
  'Alpine Ski House',
  'Relecloud',
  'Coho Winery',
  'Lamna Healthcare',
  'Trey Research',
  "Margie's Travel"
];

const DMS = ['Arun K', 'Priya S', 'Karthik R', 'Divya M', 'Rahul N', 'Sneha V'];

// Per-stage baseline miss propensity and per-step hotspots ported from wireframe.
const MISS_BY_STAGE = {
  1: 0.03,
  2: 0.05,
  3: 0.14,
  4: 0.16,
  5: 0.08,
  6: 0.12,
  7: 0.07,
  8: 0.04,
  9: 0.14
};

const STEP_HOTSPOTS = {
  '3.4': 0.25,
  '4.5': 0.18,
  '4.8': 0.2,
  '4.7': 0.12,
  '6.3': 0.2,
  '6.5': 0.15,
  '6.6': 0.2,
  '5.5': 0.15,
  '9.2': 0.15,
  '7.5': 0.08
};

const CURRENT_STAGES = [5, 6, 6, 6, 6, 7, 7, 8, 9, 6, 5, 6, 7, 9, 8, 6];
const PLANNED_WEEKS = [16, 20, 24, 18, 52, 22, 26, 28, 32, 20, 14, 48, 24, 30, 26, 18];

/**
 * Picks a realistic one-line biggest-gap summary from a project's missed steps.
 * Prioritizes gate steps first, then hotspot steps, then earliest stage miss.
 */
function buildBiggestGap(answers, questions) {
  const missed = questions.filter((q) => answers[q.id] === 'No');
  if (missed.length === 0) return '';

  const prioritized = [...missed].sort((a, b) => {
    const aGate = a.gate > 0 ? 1 : 0;
    const bGate = b.gate > 0 ? 1 : 0;
    if (aGate !== bGate) return bGate - aGate;

    const aHot = STEP_HOTSPOTS[a.id] || 0;
    const bHot = STEP_HOTSPOTS[b.id] || 0;
    if (aHot !== bHot) return bHot - aHot;

    return a.stage - b.stage;
  });

  const top = prioritized[0];
  const prefix = top.gate > 0 ? `Gate ${top.gate} miss (${top.id})` : `Step ${top.id}`;
  const extra = missed.length > 1 ? ` (+${missed.length - 1} other ${missed.length === 2 ? 'miss' : 'misses'})` : '';
  return `${prefix}: ${top.text}${extra}`;
}

/**
 * Generates deterministic sample projects matching the wireframe's Park-Miller LCG PRNG.
 */
export function generateProjects(questions) {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  return CLIENTS.map((client, i) => {
    const currentStage = CURRENT_STAGES[i];
    const accountType = rnd() < 0.45 ? 'New' : 'Existing';
    const engagementType = rnd() < 0.55 ? 'Fixed Bid' : 'T&M';
    const longRunning = i === 4 || i === 11;
    const assignedAtStage = longRunning ? 6 : rnd() < 0.4 ? 3 : rnd() < 0.6 ? 4 : 5;
    const late = assignedAtStage >= 5;
    const answers = {};

    questions.forEach((q) => {
      if (longRunning && q.stage <= 4) {
        answers[q.id] = 'Skipped';
        return;
      }
      if (q.stage > currentStage || (q.stage === currentStage && rnd() < 0.4 && q.stage >= 7)) {
        answers[q.id] = 'Yet';
        return;
      }
      let p = MISS_BY_STAGE[q.stage] + (STEP_HOTSPOTS[q.id] || 0);
      if (late && (q.stage === 4 || q.stage === 5)) p += 0.15;
      if (engagementType === 'Fixed Bid' && (q.id === '6.5' || q.id === '6.6')) p += 0.15;
      if (accountType === 'New' && q.stage === 3) p += 0.15;
      if (i === 2 || i === 9) p += 0.12;
      if ([0, 7, 13, 14].includes(i)) p *= 0.05;
      answers[q.id] = rnd() < p ? 'No' : 'Yes';
    });

    return {
      id: i,
      code: `PRJ-${String(101 + i)}`,
      client,
      dm: DMS[i % DMS.length],
      accountType,
      engagementType,
      plannedWeeks: PLANNED_WEEKS[i],
      currentStage,
      assignedAtStage,
      longRunning,
      answers,
      biggestGap: buildBiggestGap(answers, questions)
    };
  });
}

function main() {
  const questionsPath = path.join(DATA_DIR, 'questions.json');
  const projectsPath = path.join(DATA_DIR, 'projects.json');
  const questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));
  const projects = generateProjects(questions);
  fs.writeFileSync(projectsPath, JSON.stringify(projects, null, 2) + '\n', 'utf8');
  console.log(`Seeded ${projects.length} projects to ${projectsPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
