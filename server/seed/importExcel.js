import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProjectsFromExcel, resolveExcelPath } from '../services/excelImporter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

async function main() {
  const explicitArg = process.argv[2];
  const resolved = resolveExcelPath(explicitArg, DATA_DIR);
  console.log(resolved.message);

  const questionsPath = path.join(DATA_DIR, 'questions.json');
  const projectsPath = path.join(DATA_DIR, 'projects.json');
  const questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));

  const projects = await parseProjectsFromExcel(resolved.filePath, questions);
  fs.writeFileSync(projectsPath, JSON.stringify(projects, null, 2) + '\n', 'utf8');

  console.log(`Imported ${projects.length} projects from ${path.basename(resolved.filePath)} to ${projectsPath}`);
}

main().catch((err) => {
  console.error(`Import failed: ${err.message}`);
  process.exit(1);
});
