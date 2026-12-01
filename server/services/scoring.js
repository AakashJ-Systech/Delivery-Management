/**
 * Pure compliance scoring and aggregation functions.
 * Matches the wireframe's calculations without any side effects.
 */

export function compliancePct(yes, no) {
  const answered = yes + no;
  return answered > 0 ? Math.round((100 * yes) / answered) : null;
}

export function nonCompliancePct(yes, no) {
  const answered = yes + no;
  return answered > 0 ? Math.round((100 * no) / answered) : 0;
}

export function bandForPct(pct, { skipped = false } = {}) {
  if (skipped) return 'c-skip';
  if (pct === null || pct === undefined) return 'c-na';
  if (pct === 100) return 'c-good';
  if (pct >= 75) return 'c-r1';
  if (pct >= 50) return 'c-r2';
  return 'c-r3';
}

export function filterProjects(projects, filters = {}) {
  const { accountType, engagementType, dm, currentStage } = filters;
  const stageNum =
    currentStage !== undefined && currentStage !== null && currentStage !== ''
      ? Number(currentStage)
      : null;

  return projects.filter((p) => {
    if (accountType && p.accountType !== accountType) return false;
    if (engagementType && p.engagementType !== engagementType) return false;
    if (dm && p.dm !== dm) return false;
    if (stageNum !== null && !Number.isNaN(stageNum) && p.currentStage !== stageNum) return false;
    return true;
  });
}

export function tallyAnswers(projects, questions, predicate = () => true) {
  const matchingQuestions = questions.filter(predicate);
  let yes = 0;
  let no = 0;
  let yet = 0;
  let skipped = 0;

  for (const project of projects) {
    for (const q of matchingQuestions) {
      const ans = project.answers?.[q.id];
      if (ans === 'Yes') yes += 1;
      else if (ans === 'No') no += 1;
      else if (ans === 'Yet') yet += 1;
      else if (ans === 'Skipped') skipped += 1;
    }
  }

  return { yes, no, yet, skipped };
}

export function scoreProject(project, questions) {
  let yes = 0;
  let no = 0;

  for (const q of questions) {
    const ans = project.answers?.[q.id];
    if (ans === 'Yes') yes += 1;
    else if (ans === 'No') no += 1;
  }

  const score = compliancePct(yes, no);
  return {
    yes,
    noCount: no,
    answered: yes + no,
    score,
    band: bandForPct(score)
  };
}

export function computeStageCell(project, stage, stageQuestions) {
  const answers = stageQuestions.map((q) => project.answers?.[q.id]);

  if (stageQuestions.length > 0 && answers.every((a) => a === 'Skipped')) {
    return {
      stage: stage.n,
      short: stage.short,
      name: stage.name,
      yes: 0,
      no: 0,
      answered: 0,
      pct: null,
      band: 'c-skip',
      skipped: true,
      missedSteps: []
    };
  }

  let yes = 0;
  let no = 0;
  const missedSteps = [];

  for (const q of stageQuestions) {
    const ans = project.answers?.[q.id];
    if (ans === 'Yes') yes += 1;
    else if (ans === 'No') {
      no += 1;
      missedSteps.push({ id: q.id, text: q.text });
    }
  }

  const answered = yes + no;
  if (answered === 0) {
    return {
      stage: stage.n,
      short: stage.short,
      name: stage.name,
      yes: 0,
      no: 0,
      answered: 0,
      pct: null,
      band: 'c-na',
      skipped: false,
      missedSteps: []
    };
  }

  const pct = compliancePct(yes, no);
  return {
    stage: stage.n,
    short: stage.short,
    name: stage.name,
    yes,
    no,
    answered,
    pct,
    band: bandForPct(pct),
    skipped: false,
    missedSteps
  };
}

export function computeGateStatus(project, questions, gateNumber) {
  const answers = questions
    .filter((q) => q.gate === gateNumber)
    .map((q) => project.answers?.[q.id]);

  if (!answers.some((a) => a === 'Yes' || a === 'No')) {
    return '–';
  }
  return answers.includes('No') ? '✕' : '✓';
}

export function computeProjectGates(project, questions) {
  return {
    g1: computeGateStatus(project, questions, 1),
    g2: computeGateStatus(project, questions, 2),
    g3: computeGateStatus(project, questions, 3)
  };
}

export function computeStageNonCompliance(projects, stages, questions) {
  return stages.map((stage) => {
    const t = tallyAnswers(projects, questions, (q) => q.stage === stage.n);
    return {
      n: stage.n,
      short: stage.short,
      name: stage.name,
      phase: stage.phase,
      yes: t.yes,
      no: t.no,
      answered: t.yes + t.no,
      pctNo: nonCompliancePct(t.yes, t.no)
    };
  });
}

export function computeSummary(projects, stages, questions) {
  const activeProjects = projects.length;
  const scored = projects.map((p) => scoreProject(p, questions));
  const fullyCompliantProjects = scored.filter((s) => s.noCount === 0).length;
  const all = tallyAnswers(projects, questions);
  const overallCompliancePct = compliancePct(all.yes, all.no);
  const stageStats = computeStageNonCompliance(projects, stages, questions);

  let highestNonComplianceStage = null;
  if (activeProjects > 0 && stageStats.length > 0) {
    const top = [...stageStats].sort((a, b) => b.pctNo - a.pctNo)[0];
    highestNonComplianceStage = {
      n: top.n,
      short: top.short,
      name: top.name,
      pctNo: top.pctNo
    };
  }

  return {
    activeProjects,
    fullyCompliantProjects,
    overallCompliancePct,
    highestNonComplianceStage
  };
}

export function computeMatrix(projects, stages, questions) {
  const questionsByStage = new Map(
    stages.map((s) => [s.n, questions.filter((q) => q.stage === s.n)])
  );

  const rows = projects.map((project) => {
    const scored = scoreProject(project, questions);
    const stageCells = stages.map((stage) =>
      computeStageCell(project, stage, questionsByStage.get(stage.n) || [])
    );
    const gates = computeProjectGates(project, questions);

    return {
      id: project.id,
      code: project.code,
      client: project.client,
      dm: project.dm,
      accountType: project.accountType,
      engagementType: project.engagementType,
      plannedWeeks: project.plannedWeeks,
      currentStage: project.currentStage,
      assignedAtStage: project.assignedAtStage,
      longRunning: project.longRunning,
      biggestGap: project.biggestGap,
      stageCells,
      gates,
      score: scored.score,
      scoreBand: scored.band,
      noCount: scored.noCount,
      yesCount: scored.yes,
      answeredCount: scored.answered
    };
  });

  // Sort by score ascending (nulls last), then No count descending.
  rows.sort((a, b) => (a.score ?? 101) - (b.score ?? 101) || b.noCount - a.noCount);
  return rows;
}

export function computeTopMissedSteps(projects, questions, limit = 5) {
  const ranked = questions.map((q) => {
    let noCount = 0;
    for (const project of projects) {
      if (project.answers?.[q.id] === 'No') noCount += 1;
    }
    return {
      id: q.id,
      stage: q.stage,
      text: q.text,
      role: q.role,
      ar: q.ar,
      gate: q.gate,
      noCount
    };
  });

  ranked.sort((a, b) => b.noCount - a.noCount);
  return ranked.slice(0, limit);
}

export function computeProjectDetail(project, stages, questions) {
  const scored = scoreProject(project, questions);
  const gates = computeProjectGates(project, questions);

  const stageGroups = stages.map((stage) => {
    const qs = questions.filter((q) => q.stage === stage.n);
    const cell = computeStageCell(project, stage, qs);
    const steps = qs.map((q) => ({
      id: q.id,
      stage: q.stage,
      text: q.text,
      role: q.role,
      ar: q.ar,
      gate: q.gate,
      answer: project.answers?.[q.id] ?? 'Yet'
    }));

    return {
      n: stage.n,
      short: stage.short,
      name: stage.name,
      phase: stage.phase,
      yes: cell.yes,
      no: cell.no,
      answered: cell.answered,
      pct: cell.pct,
      band: cell.band,
      skipped: cell.skipped,
      steps
    };
  });

  return {
    id: project.id,
    code: project.code,
    client: project.client,
    dm: project.dm,
    accountType: project.accountType,
    engagementType: project.engagementType,
    plannedWeeks: project.plannedWeeks,
    currentStage: project.currentStage,
    assignedAtStage: project.assignedAtStage,
    longRunning: project.longRunning,
    biggestGap: project.biggestGap,
    score: scored.score,
    scoreBand: scored.band,
    noCount: scored.noCount,
    yesCount: scored.yes,
    answeredCount: scored.answered,
    gates,
    stages: stageGroups
  };
}
