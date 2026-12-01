import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bandForPct,
  compliancePct,
  computeGateStatus,
  computeMatrix,
  computeProjectDetail,
  computeStageCell,
  computeStageNonCompliance,
  computeSummary,
  computeTopMissedSteps,
  filterProjects,
  nonCompliancePct,
  scoreProject
} from '../server/services/scoring.js';
import { generateProjects } from '../server/seed/generateSeed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

const stages = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stages.json'), 'utf8'));
const questions = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'questions.json'), 'utf8'));

function makeAnswers(overrides = {}, defaultAnswer = 'Yet') {
  const answers = {};
  for (const q of questions) {
    answers[q.id] = defaultAnswer;
  }
  return { ...answers, ...overrides };
}

describe('compliancePct and null handling', () => {
  it('returns null when denominator (Yes + No) is 0', () => {
    expect(compliancePct(0, 0)).toBeNull();
  });

  it('rounds Yes / (Yes + No) to nearest integer percentage', () => {
    expect(compliancePct(2, 1)).toBe(67);
    expect(compliancePct(1, 2)).toBe(33);
    expect(compliancePct(5, 0)).toBe(100);
    expect(compliancePct(0, 4)).toBe(0);
  });

  it('returns 0% non-compliance when answered is 0', () => {
    expect(nonCompliancePct(0, 0)).toBe(0);
    expect(nonCompliancePct(3, 1)).toBe(25);
  });
});

describe('Yet and Skipped exclusion', () => {
  it('excludes Yet and Skipped from project score denominator', () => {
    const project = {
      id: 99,
      code: 'PRJ-999',
      answers: makeAnswers({ '1.1': 'Yes', '1.2': 'Yes', '2.1': 'No', '3.1': 'Skipped' }, 'Yet')
    };
    const result = scoreProject(project, questions);
    expect(result.yes).toBe(2);
    expect(result.noCount).toBe(1);
    expect(result.answered).toBe(3);
    expect(result.score).toBe(67);
  });

  it('returns null score when all answers are Yet or Skipped', () => {
    const project = {
      id: 98,
      code: 'PRJ-998',
      answers: makeAnswers({ '1.1': 'Skipped', '1.2': 'Skipped' }, 'Yet')
    };
    const result = scoreProject(project, questions);
    expect(result.score).toBeNull();
    expect(result.band).toBe('c-na');
    expect(result.noCount).toBe(0);
  });

  it('marks a stage cell as Skipped when all steps in the stage are Skipped', () => {
    const s1 = stages[0];
    const s1Questions = questions.filter((q) => q.stage === 1);
    const project = { answers: { '1.1': 'Skipped', '1.2': 'Skipped' } };
    const cell = computeStageCell(project, s1, s1Questions);
    expect(cell.skipped).toBe(true);
    expect(cell.pct).toBeNull();
    expect(cell.band).toBe('c-skip');
  });

  it('marks a stage cell as Yet-to-reach (c-na) when no step is Yes or No', () => {
    const s1 = stages[0];
    const s1Questions = questions.filter((q) => q.stage === 1);
    const project = { answers: { '1.1': 'Yet', '1.2': 'Yet' } };
    const cell = computeStageCell(project, s1, s1Questions);
    expect(cell.skipped).toBe(false);
    expect(cell.pct).toBeNull();
    expect(cell.band).toBe('c-na');
  });
});

describe('band thresholds', () => {
  it('assigns exact colour bands for thresholds', () => {
    expect(bandForPct(100)).toBe('c-good');
    expect(bandForPct(99)).toBe('c-r1');
    expect(bandForPct(75)).toBe('c-r1');
    expect(bandForPct(74)).toBe('c-r2');
    expect(bandForPct(50)).toBe('c-r2');
    expect(bandForPct(49)).toBe('c-r3');
    expect(bandForPct(0)).toBe('c-r3');
    expect(bandForPct(null)).toBe('c-na');
    expect(bandForPct(null, { skipped: true })).toBe('c-skip');
  });
});

describe('gate logic', () => {
  it('returns "–" when no gate steps are answered', () => {
    const p = { answers: makeAnswers({}, 'Yet') };
    expect(computeGateStatus(p, questions, 1)).toBe('–');
    expect(computeGateStatus(p, questions, 3)).toBe('–');
  });

  it('returns "✓" when at least one gate step is Yes and none are No', () => {
    const p = { answers: makeAnswers({ '7.3': 'Yes', '7.5': 'Yet' }, 'Yet') };
    expect(computeGateStatus(p, questions, 3)).toBe('✓');
  });

  it('returns "✕" when any gate step is No even if another is Yes', () => {
    const p = { answers: makeAnswers({ '7.3': 'Yes', '7.5': 'No' }, 'Yet') };
    expect(computeGateStatus(p, questions, 3)).toBe('✕');
  });
});

describe('matrix sorting', () => {
  it('sorts by score ascending (nulls last), then No count descending', () => {
    const pNull = {
      id: 1,
      code: 'PRJ-1',
      client: 'Null Co',
      dm: 'Arun K',
      accountType: 'New',
      engagementType: 'T&M',
      currentStage: 1,
      answers: makeAnswers({}, 'Yet')
    };
    const pLow = {
      id: 2,
      code: 'PRJ-2',
      client: 'Low Co',
      dm: 'Arun K',
      accountType: 'New',
      engagementType: 'T&M',
      currentStage: 2,
      answers: makeAnswers({ '1.1': 'Yes', '1.2': 'No' }, 'Yet')
    };
    const pTieFewNo = {
      id: 3,
      code: 'PRJ-3',
      client: 'Tie Few',
      dm: 'Arun K',
      accountType: 'New',
      engagementType: 'T&M',
      currentStage: 2,
      answers: makeAnswers({ '1.1': 'Yes', '1.2': 'Yes', '2.1': 'Yes', '2.2': 'No' }, 'Yet')
    };
    const pTieMoreNo = {
      id: 4,
      code: 'PRJ-4',
      client: 'Tie More',
      dm: 'Arun K',
      accountType: 'New',
      engagementType: 'T&M',
      currentStage: 3,
      answers: makeAnswers(
        {
          '1.1': 'Yes',
          '1.2': 'Yes',
          '2.1': 'Yes',
          '2.2': 'Yes',
          '2.3': 'Yes',
          '3.1': 'Yes',
          '3.2': 'No',
          '3.3': 'No'
        },
        'Yet'
      )
    };

    const rows = computeMatrix([pNull, pTieFewNo, pLow, pTieMoreNo], stages, questions);
    expect(rows.map((r) => r.code)).toEqual(['PRJ-2', 'PRJ-4', 'PRJ-3', 'PRJ-1']);
  });
});

describe('top-missed ranking and stage non-compliance', () => {
  it('ranks steps by number of projects answering No descending and respects limit', () => {
    const p1 = { id: 1, answers: makeAnswers({ '3.4': 'No', '6.6': 'No' }, 'Yes') };
    const p2 = { id: 2, answers: makeAnswers({ '3.4': 'No', '4.5': 'No' }, 'Yes') };
    const p3 = { id: 3, answers: makeAnswers({ '3.4': 'No' }, 'Yes') };

    const top2 = computeTopMissedSteps([p1, p2, p3], questions, 2);
    expect(top2).toHaveLength(2);
    expect(top2[0].id).toBe('3.4');
    expect(top2[0].noCount).toBe(3);
    expect(top2[1].noCount).toBe(1);
  });

  it('computes summary, stage non-compliance, filtering, and detail on seeded projects', () => {
    const seeded = generateProjects(questions);
    expect(seeded).toHaveLength(16);

    const summary = computeSummary(seeded, stages, questions);
    expect(summary.activeProjects).toBe(16);
    expect(summary.overallCompliancePct).toBeGreaterThan(0);
    expect(summary.highestNonComplianceStage).not.toBeNull();

    const newFixed = filterProjects(seeded, { accountType: 'New', engagementType: 'Fixed Bid' });
    expect(newFixed.every((p) => p.accountType === 'New' && p.engagementType === 'Fixed Bid')).toBe(true);

    const stageStats = computeStageNonCompliance(seeded, stages, questions);
    expect(stageStats).toHaveLength(9);

    const detail = computeProjectDetail(seeded[4], stages, questions);
    expect(detail.longRunning).toBe(true);
    expect(detail.stages.slice(0, 4).every((s) => s.skipped)).toBe(true);
  });
});
