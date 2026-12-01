import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { APP_BRAND } from '../config.js';
import { parseProjectsFromExcel, resolveExcelPath } from '../services/excelImporter.js';
import {
  computeMatrix,
  computeProjectDetail,
  computeStageNonCompliance,
  computeSummary,
  computeTopMissedSteps,
  filterProjects
} from '../services/scoring.js';

const VALID_ANSWERS = new Set(['Yes', 'No', 'Yet', 'Skipped']);
const VALID_ACCOUNT_TYPES = new Set(['New', 'Existing']);
const VALID_ENGAGEMENT_TYPES = new Set(['Fixed Bid', 'T&M']);

function formatSnapshotDate(date = new Date()) {
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function createValidationError(message, details = []) {
  const err = new Error(message);
  err.status = 400;
  err.code = 'VALIDATION_ERROR';
  err.details = details;
  return err;
}

function validateQueryFilters(query) {
  const errors = [];
  const { accountType, engagementType, dm, currentStage } = query;

  if (accountType && !VALID_ACCOUNT_TYPES.has(accountType)) {
    errors.push(`Invalid accountType "${accountType}". Expected "New" or "Existing".`);
  }
  if (engagementType && !VALID_ENGAGEMENT_TYPES.has(engagementType)) {
    errors.push(`Invalid engagementType "${engagementType}". Expected "Fixed Bid" or "T&M".`);
  }
  if (currentStage !== undefined && currentStage !== '') {
    const stageNum = Number(currentStage);
    if (!Number.isInteger(stageNum) || stageNum < 1 || stageNum > 9) {
      errors.push(`Invalid currentStage "${currentStage}". Expected integer between 1 and 9.`);
    }
  }

  if (errors.length > 0) {
    throw createValidationError('Invalid query filter parameters.', errors);
  }

  return {
    accountType: accountType || '',
    engagementType: engagementType || '',
    dm: dm || '',
    currentStage: currentStage || ''
  };
}

function validateSurveyPayload(body, dataStore) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createValidationError('Request body must be a JSON object.');
  }

  const errors = [];
  const existing =
    (body.id !== undefined && dataStore.getProjectByIdOrCode(body.id)) ||
    (body.code && dataStore.getProjectByIdOrCode(body.code)) ||
    null;

  const client = body.client ?? existing?.client;
  const dm = body.dm ?? existing?.dm;
  const accountType = body.accountType ?? existing?.accountType;
  const engagementType = body.engagementType ?? existing?.engagementType;
  const currentStage = body.currentStage ?? existing?.currentStage;
  const assignedAtStage = body.assignedAtStage ?? existing?.assignedAtStage ?? 1;
  const longRunning = body.longRunning ?? existing?.longRunning ?? false;
  const plannedWeeks = body.plannedWeeks ?? existing?.plannedWeeks ?? 20;
  const biggestGap = body.biggestGap ?? existing?.biggestGap ?? '';

  if (typeof client !== 'string' || !client.trim()) {
    errors.push('Field "client" is required and must be a non-empty string.');
  }
  if (typeof dm !== 'string' || !dm.trim()) {
    errors.push('Field "dm" is required and must be a non-empty string.');
  }
  if (!VALID_ACCOUNT_TYPES.has(accountType)) {
    errors.push('Field "accountType" must be "New" or "Existing".');
  }
  if (!VALID_ENGAGEMENT_TYPES.has(engagementType)) {
    errors.push('Field "engagementType" must be "Fixed Bid" or "T&M".');
  }
  if (!Number.isInteger(currentStage) || currentStage < 1 || currentStage > 9) {
    errors.push('Field "currentStage" must be an integer between 1 and 9.');
  }
  if (!Number.isInteger(assignedAtStage) || assignedAtStage < 1 || assignedAtStage > 9) {
    errors.push('Field "assignedAtStage" must be an integer between 1 and 9.');
  }
  if (typeof longRunning !== 'boolean') {
    errors.push('Field "longRunning" must be a boolean.');
  }
  if (typeof plannedWeeks !== 'number' || !Number.isFinite(plannedWeeks) || plannedWeeks <= 0) {
    errors.push('Field "plannedWeeks" must be a positive number.');
  }
  if (typeof biggestGap !== 'string') {
    errors.push('Field "biggestGap" must be a string.');
  }

  if (!body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
    errors.push('Field "answers" is required and must be an object mapping step IDs to answers.');
  } else {
    const entries = Object.entries(body.answers);
    if (entries.length === 0) {
      errors.push('Field "answers" must contain at least one step answer.');
    }
    for (const [stepId, value] of entries) {
      const question = dataStore.getQuestionById(stepId);
      if (!question) {
        errors.push(`Unknown step ID "${stepId}" in answers.`);
        continue;
      }
      if (!VALID_ANSWERS.has(value)) {
        errors.push(`Invalid answer "${value}" for step "${stepId}". Expected Yes, No, Yet, or Skipped.`);
        continue;
      }
      if (value === 'Skipped' && (!longRunning || question.stage > 4)) {
        errors.push(
          `Answer "Skipped" for step "${stepId}" (Stage ${question.stage}) is only valid for Stages 1-4 when longRunning is true.`
        );
      }
    }
  }

  if (errors.length > 0) {
    throw createValidationError('Survey response validation failed.', errors);
  }

  // Normalize full 44-step answer map (preserving existing answers on update or defaulting omitted steps to "Yet").
  const normalizedAnswers = {};
  for (const q of dataStore.getQuestions()) {
    normalizedAnswers[q.id] =
      body.answers[q.id] ?? existing?.answers?.[q.id] ?? (longRunning && q.stage <= 4 ? 'Skipped' : 'Yet');
  }

  return {
    id: body.id,
    code: typeof body.code === 'string' && body.code.trim() ? body.code.trim() : existing?.code,
    client: client.trim(),
    dm: dm.trim(),
    accountType,
    engagementType,
    plannedWeeks,
    currentStage,
    assignedAtStage,
    longRunning,
    answers: normalizedAnswers,
    biggestGap: biggestGap.trim()
  };
}

export function createApiRouter(dataStore) {
  const router = Router();
  const dataDir = dataStore.getDataDir();

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, dataDir),
      filename: (_req, file, cb) => {
        const safeName = path.basename(file.originalname || 'import.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_');
        cb(null, safeName.toLowerCase().endsWith('.xlsx') ? safeName : `${safeName}.xlsx`);
      }
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!file.originalname?.toLowerCase().endsWith('.xlsx')) {
        cb(createValidationError('Only .xlsx Excel workbooks are supported.'));
        return;
      }
      cb(null, true);
    }
  });

  router.get('/meta', (_req, res) => {
    const stages = dataStore.getStages();
    const questions = dataStore.getQuestions();
    const deliveryManagers = dataStore.getDeliveryManagers();

    res.json({
      brandName: APP_BRAND,
      snapshotDate: formatSnapshotDate(),
      stages,
      questions,
      deliveryManagers,
      filterOptions: {
        accountTypes: ['New', 'Existing'],
        engagementTypes: ['Fixed Bid', 'T&M'],
        deliveryManagers,
        stages: stages.map((s) => ({ value: s.n, label: `Stage ${s.n}`, name: s.name }))
      }
    });
  });

  router.get('/summary', (req, res) => {
    const filters = validateQueryFilters(req.query);
    const filtered = filterProjects(dataStore.getProjects(), filters);
    const summary = computeSummary(filtered, dataStore.getStages(), dataStore.getQuestions());
    res.json(summary);
  });

  router.get('/matrix', (req, res) => {
    const filters = validateQueryFilters(req.query);
    const filtered = filterProjects(dataStore.getProjects(), filters);
    const rows = computeMatrix(filtered, dataStore.getStages(), dataStore.getQuestions());
    res.json({ rows });
  });

  router.get('/projects/:id', (req, res) => {
    const project = dataStore.getProjectByIdOrCode(req.params.id);
    if (!project) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: `Project "${req.params.id}" was not found.`
        }
      });
      return;
    }

    const detail = computeProjectDetail(project, dataStore.getStages(), dataStore.getQuestions());
    res.json(detail);
  });

  router.get('/stages/non-compliance', (req, res) => {
    const filters = validateQueryFilters(req.query);
    const filtered = filterProjects(dataStore.getProjects(), filters);
    const stages = computeStageNonCompliance(
      filtered,
      dataStore.getStages(),
      dataStore.getQuestions()
    );
    const maxPctNo = stages.reduce((max, s) => Math.max(max, s.pctNo), 0);
    const highestStageN =
      filtered.length > 0 && stages.length > 0
        ? [...stages].sort((a, b) => b.pctNo - a.pctNo)[0].n
        : null;

    res.json({ stages, highestStageN, maxPctNo });
  });

  router.get('/steps/top-missed', (req, res) => {
    const filters = validateQueryFilters(req.query);
    let limit = 5;
    if (req.query.limit !== undefined) {
      limit = Number(req.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 44) {
        throw createValidationError('Invalid limit parameter.', [
          'Query param "limit" must be an integer between 1 and 44.'
        ]);
      }
    }

    const filtered = filterProjects(dataStore.getProjects(), filters);
    const steps = computeTopMissedSteps(filtered, dataStore.getQuestions(), limit);
    res.json({ steps });
  });

  router.post('/responses', (req, res) => {
    const validated = validateSurveyPayload(req.body, dataStore);
    const { project, created } = dataStore.upsertProject(validated);
    const detail = computeProjectDetail(project, dataStore.getStages(), dataStore.getQuestions());

    res.status(created ? 201 : 200).json({
      status: created ? 'created' : 'updated',
      project: detail
    });
  });

  router.post(
    '/import',
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        upload.single('file')(req, res, (err) => {
          if (err) return next(err);
          return next();
        });
        return;
      }
      next();
    },
    async (req, res, next) => {
      try {
        let targetPath;
        let selectionMessage;

        if (req.file) {
          targetPath = req.file.path;
          selectionMessage = `Imported uploaded workbook directly into data/: ${req.file.filename}`;
        } else {
          const explicitPath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : '';
          const resolved = resolveExcelPath(explicitPath || undefined, dataDir);
          targetPath = resolved.filePath;
          selectionMessage = resolved.message;
        }

        const projects = await parseProjectsFromExcel(targetPath, dataStore.getQuestions());
        dataStore.replaceProjects(projects);

        res.json({
          status: 'imported',
          sourceFile: path.basename(targetPath),
          uploadDir: 'data/',
          message: selectionMessage,
          importedCount: projects.length
        });
      } catch (err) {
        if (!err.status) {
          err.status = 400;
          err.code = 'IMPORT_ERROR';
        }
        next(err);
      }
    }
  );

  return router;
}
