import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../../data');

/**
 * In-memory data store backed by JSON files in /data.
 * Loads stages, questions, and projects at startup and persists project upserts.
 */
export function createDataStore(dataDir = DEFAULT_DATA_DIR) {
  const stagesPath = path.join(dataDir, 'stages.json');
  const questionsPath = path.join(dataDir, 'questions.json');
  const projectsPath = path.join(dataDir, 'projects.json');

  const stages = JSON.parse(fs.readFileSync(stagesPath, 'utf8'));
  const questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));
  let projects = JSON.parse(fs.readFileSync(projectsPath, 'utf8'));

  const questionById = new Map(questions.map((q) => [q.id, q]));

  function getStages() {
    return stages;
  }

  function getQuestions() {
    return questions;
  }

  function getQuestionById(id) {
    return questionById.get(id) || null;
  }

  function getProjects() {
    return projects;
  }

  function getProjectByIdOrCode(idOrCode) {
    const asNum = Number(idOrCode);
    return (
      projects.find(
        (p) =>
          (!Number.isNaN(asNum) && String(p.id) === String(idOrCode) && p.id === asNum) ||
          p.code.toLowerCase() === String(idOrCode).toLowerCase()
      ) || null
    );
  }

  function getDeliveryManagers() {
    const seen = new Set();
    const dms = [];
    for (const p of projects) {
      if (p.dm && !seen.has(p.dm)) {
        seen.add(p.dm);
        dms.push(p.dm);
      }
    }
    return dms;
  }

  function persistProjects() {
    const tmpPath = `${projectsPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(projects, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, projectsPath);
  }

  function upsertProject(projectData) {
    const existingIndex = projects.findIndex(
      (p) =>
        (projectData.id !== undefined && p.id === projectData.id) ||
        (projectData.code && p.code.toLowerCase() === projectData.code.toLowerCase())
    );

    if (existingIndex >= 0) {
      const existing = projects[existingIndex];
      const updated = {
        ...existing,
        ...projectData,
        id: existing.id,
        code: projectData.code || existing.code
      };
      projects = [
        ...projects.slice(0, existingIndex),
        updated,
        ...projects.slice(existingIndex + 1)
      ];
      persistProjects();
      return { project: updated, created: false };
    }

    const nextId = projects.reduce((max, p) => Math.max(max, Number(p.id) || 0), -1) + 1;
    const id = projectData.id !== undefined ? projectData.id : nextId;
    const code = projectData.code || `PRJ-${String(101 + id)}`;
    const createdProject = {
      ...projectData,
      id,
      code
    };
    projects = [...projects, createdProject];
    persistProjects();
    return { project: createdProject, created: true };
  }

  function getDataDir() {
    return dataDir;
  }

  function replaceProjects(newProjects) {
    projects = [...newProjects];
    persistProjects();
    return projects;
  }

  return {
    getDataDir,
    getStages,
    getQuestions,
    getQuestionById,
    getProjects,
    getProjectByIdOrCode,
    getDeliveryManagers,
    upsertProject,
    replaceProjects
  };
}
