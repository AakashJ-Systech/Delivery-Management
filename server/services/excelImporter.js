import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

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

function cellToText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) return cellToText(value.result);
    if ('text' in value && value.text !== undefined) return String(value.text);
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || '').join('');
    }
  }
  return String(value).trim();
}

function normalizeAnswer(raw) {
  const text = cellToText(raw);
  if (!text) return 'Yet';
  if (text === 'Yes' || text === 'No' || text === 'Skipped') return text;
  if (text === 'Yet' || text.toLowerCase() === 'yet to reach') return 'Yet';
  throw new Error(`Unsupported survey answer "${text}". Expected Yes, No, Yet to reach, or Skipped.`);
}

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
  const extra =
    missed.length > 1 ? ` (+${missed.length - 1} other ${missed.length === 2 ? 'miss' : 'misses'})` : '';
  return `${prefix}: ${top.text}${extra}`;
}

/**
 * Resolves the Excel workbook path:
 * - Uses explicitPath when supplied
 * - Otherwise scans dataDir directly for .xlsx files (picking the newest if multiple exist)
 */
export function resolveExcelPath(explicitPath, dataDir) {
  if (explicitPath) {
    const resolved = path.resolve(process.cwd(), explicitPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Excel file not found: ${resolved}`);
    }
    return {
      filePath: resolved,
      selectedBy: 'argument',
      message: `Using specified Excel file: ${resolved}`
    };
  }

  if (!fs.existsSync(dataDir)) {
    throw new Error(`Data directory not found: ${dataDir}`);
  }

  const candidates = fs
    .readdirSync(dataDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase().endsWith('.xlsx') &&
        !entry.name.startsWith('~$')
    )
    .map((entry) => {
      const fullPath = path.join(dataDir, entry.name);
      return {
        name: entry.name,
        fullPath,
        mtimeMs: fs.statSync(fullPath).mtimeMs
      };
    });

  if (candidates.length === 0) {
    throw new Error(
      `No .xlsx file found in ${dataDir}. Place an .xlsx file in data/ or pass a path argument.`
    );
  }

  if (candidates.length === 1) {
    return {
      filePath: candidates[0].fullPath,
      selectedBy: 'single',
      message: `Using Excel file in data/: ${candidates[0].name}`
    };
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    filePath: candidates[0].fullPath,
    selectedBy: 'newest',
    allFiles: candidates.map((c) => c.name),
    message: `Multiple .xlsx files found in data/ (${candidates.map((c) => c.name).join(', ')}). Using newest: ${candidates[0].name}`
  };
}

/**
 * Parses an Excel workbook into normalized project records matching projects.json.
 */
export async function parseProjectsFromExcel(filePath, questions) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const sheet = workbook.getWorksheet('Survey Responses') || workbook.worksheets[0];
  if (!sheet) {
    throw new Error('Excel workbook does not contain a "Survey Responses" worksheet.');
  }

  let headerRowNum = null;
  for (let r = 1; r <= Math.min(sheet.rowCount, 15); r += 1) {
    if (cellToText(sheet.getRow(r).getCell(1).value) === 'Project ID') {
      headerRowNum = r;
      break;
    }
  }

  if (!headerRowNum || headerRowNum < 2) {
    throw new Error('Could not locate "Project ID" header row in Survey Responses sheet.');
  }

  const headerRow = sheet.getRow(headerRowNum);
  const stepIdRow = sheet.getRow(headerRowNum - 1);

  const metaCols = {};
  const stepCols = [];
  const validStepIds = new Set(questions.map((q) => q.id));

  for (let c = 1; c <= Math.max(headerRow.cellCount, stepIdRow.cellCount); c += 1) {
    const headerLabel = cellToText(headerRow.getCell(c).value);
    const stepRaw = cellToText(stepIdRow.getCell(c).value);

    if (
      [
        'Project ID',
        'Client',
        'Delivery Manager',
        'Account',
        'Engagement',
        'Current Stage',
        'DM Assigned at Stage',
        'Survey Date'
      ].includes(headerLabel)
    ) {
      metaCols[headerLabel] = c;
    }

    const stepMatch = stepRaw.match(/^(\d+\.\d+)/);
    if (stepMatch && validStepIds.has(stepMatch[1])) {
      stepCols.push({ col: c, stepId: stepMatch[1] });
    }
  }

  if (stepCols.length !== questions.length) {
    throw new Error(
      `Expected ${questions.length} question columns in Excel, found ${stepCols.length}.`
    );
  }

  const stage1To4Ids = questions.filter((q) => q.stage <= 4).map((q) => q.id);
  const projects = [];

  for (let r = headerRowNum + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const code = cellToText(row.getCell(metaCols['Project ID']).value);
    if (!code) continue;

    const client = cellToText(row.getCell(metaCols['Client']).value);
    const dm = cellToText(row.getCell(metaCols['Delivery Manager']).value);
    const accountType = cellToText(row.getCell(metaCols['Account']).value);
    const engagementType = cellToText(row.getCell(metaCols['Engagement']).value);
    const currentStage = Number(cellToText(row.getCell(metaCols['Current Stage']).value));
    const assignedAtStage = Number(
      cellToText(row.getCell(metaCols['DM Assigned at Stage']).value)
    );
    const surveyDate = metaCols['Survey Date']
      ? cellToText(row.getCell(metaCols['Survey Date']).value)
      : '';

    const answers = {};
    for (const { col, stepId } of stepCols) {
      answers[stepId] = normalizeAnswer(row.getCell(col).value);
    }

    const longRunning = stage1To4Ids.every((id) => answers[id] === 'Skipped');
    const id = projects.length;

    projects.push({
      id,
      code,
      client,
      dm,
      accountType,
      engagementType,
      plannedWeeks: longRunning ? 48 : 20,
      currentStage,
      assignedAtStage,
      ...(surveyDate ? { surveyDate } : {}),
      longRunning,
      answers,
      biggestGap: buildBiggestGap(answers, questions)
    });
  }

  if (projects.length === 0) {
    throw new Error('No project rows found in Survey Responses sheet.');
  }

  return projects;
}
