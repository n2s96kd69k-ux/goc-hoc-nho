const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const modules = [
 ['study-rewards', 'studyRewards,studyDate'],
 ['economy', 'transactEconomy,OWNER_UID'],
 ['focus', 'transactFocus'],
 ['tasks', 'transactTask,parseTaskFields'],
];
const server = modules.map(([name, exports]) => {
 const source = fs.readFileSync(path.join(root, '../server', name + '.cjs'), 'utf8')
  .replace(/^module\.exports=\{[^}]+\};$/m, '');
 const internalImport = /^const \{studyRewards, studyDate\} = require\('\.\/study-rewards\.cjs'\);\n/m;
 fs.writeFileSync(path.join(root, name + '.mjs'), source.replace(internalImport,
  "import {studyRewards, studyDate} from './study-rewards.mjs';\n") + '\nexport {' + exports + '};\n');
 return source.replace(internalImport, '');
});
const transport = fs.readFileSync(path.join(root, 'transport.mjs'), 'utf8').replace(/export /g, '');
const vactAi = fs.readFileSync(path.join(root, 'vact-ai.mjs'), 'utf8')
 .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const pdfContent = fs.readFileSync(path.join(root, '../js/research/pdf-content.mjs'), 'utf8')
 .replace(/^export /gm, '');
const solverModel = fs.readFileSync(path.join(root, '../js/research/model.mjs'), 'utf8')
 .replace(/^import .*;\n/gm, '').replace(/^export \{.*\} from .*;\n/gm, '').replace(/^export /gm, '');
const katexSource = fs.readFileSync(path.join(root, '../js/vendor/katex/katex.mjs'), 'utf8');
const katexExports = /export\{([^{}]+)\};\s*$/u.exec(katexSource);
const katexDefault = katexExports && /(?:^|,)\s*(\w+) as default(?=,|$)/u.exec(katexExports[1]);
if (!katexDefault) throw Error('KaTeX vendor default export not found');
const bankSolverDependencies =
 'const {facets:bankSolveFacets,hash:bankSolveHash,digest:bankSolveDigest}=(()=>{\n'+solverModel+'\nreturn {facets,hash,digest};})();\n'+
 'const bankSolveKatex=(()=>{\n'+katexSource.slice(0,katexExports.index)+'\nreturn '+katexDefault[1]+';})();';
const bankSolver = fs.readFileSync(path.join(root, 'bank-solver.mjs'), 'utf8')
 .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const bankPractice = fs.readFileSync(path.join(root, 'bank-practice.mjs'), 'utf8')
 .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const researchModel = fs.readFileSync(path.join(root, '../js/research/phase2/model.mjs'), 'utf8').replace(/^export /gm, '');
const research = fs.readFileSync(path.join(root, 'research.mjs'), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const researchBankAi = fs.readFileSync(path.join(root, 'research-bank-ai.mjs'), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const validationModel = fs.readFileSync(path.join(root, '../js/research/phase4/model.mjs'), 'utf8').replace(/^export /gm, '');
const experimentProtocol = fs.readFileSync(path.join(root, '../js/research/phase3/protocol.mjs'), 'utf8').replace(/^export /gm, '');
const validationProtocol = 'const validationProtocol = (() => {\n' + experimentProtocol + '\nreturn {PACKAGE,REPORT,sha,unwrap,validateSettings,verifyReport};\n})();';
const validation = fs.readFileSync(path.join(root, 'validation.mjs'), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const tutorModel = fs.readFileSync(path.join(root, 'tutor-model.mjs'), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const tutor = fs.readFileSync(path.join(root, 'tutor.mjs'), 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const main = fs.readFileSync(path.join(root, 'index.mjs'), 'utf8').replace(/^import .*;\n/gm, '');
fs.writeFileSync(path.join(root, 'worker.js'), [...server, transport, vactAi, pdfContent, researchModel, research, researchBankAi, bankPractice, bankSolverDependencies, bankSolver, validationModel, validationProtocol,
 validation, tutorModel, tutor, main].join('\n'));
