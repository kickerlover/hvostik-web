// With Playwright installed in a venv, set HVOSTIK_PYTHON to its Python executable.
// On the local Windows workstation prefer the existing offline browser installation.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const env = { ...process.env };
const win = process.platform === 'win32';
// A managed Windows session may redirect LOCALAPPDATA while the prepared
// browser and virtual environment remain together in the user profile.
const local = win && [env.LOCALAPPDATA, join(homedir(), 'AppData', 'Local')]
  .filter(Boolean).map(base => join(base, 'Codex-Office-UX'))
  .find(base => existsSync(join(base, 'venv', 'Scripts', 'python.exe')));
const prepared = local && join(local,'venv','Scripts','python.exe');
const python = env.HVOSTIK_PYTHON || (prepared && existsSync(prepared) ? prepared : win ? 'python' : 'python3');
if (python === prepared && existsSync(join(local,'browsers'))) {
  env.PLAYWRIGHT_BROWSERS_PATH ||= join(local,'browsers');
}
const cwd = fileURLToPath(new URL('../', import.meta.url));
const args = ['-B','-X','utf8','-m','unittest','discover','-v','-s','tests','-p','test_*.py'];
const result = spawnSync(python, args, { cwd, env, stdio: 'inherit', windowsHide: true });
if (result.error) console.error('Укажите Python с Playwright в переменной HVOSTIK_PYTHON.');
process.exitCode = result.status ?? 1;
