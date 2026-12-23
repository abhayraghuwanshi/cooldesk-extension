import { commandCwd } from './runInTerminal.js';

export function projectName(path) {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return path.slice(separator + 1) || path;
}

function parseConfig(content, allowComments) {
  const json = content.replace(/^\uFEFF/, '');
  if (!allowComments) return JSON.parse(json);
  // Treat quoted strings as tokens so URLs and comment-like text survive.
  const tokens = json.replace(/"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('/') ? ' ' : token);
  return JSON.parse(tokens.replace(/"(?:[^"\\]|\\[\s\S])*"|,\s*(?=[}\]])/g,
    token => token.startsWith(',') ? '' : token));
}

const runnable = value => typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(value); // eslint-disable-line no-control-regex
const hasEditorVariable = value => /\$\{[^}]+\}/.test(value);

export function weeklyRunStart(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  return start;
}

export function rankPopularProjectCommands(entries, now = new Date()) {
  const start = weeklyRunStart(now);
  const previous = new Date(start);
  previous.setDate(start.getDate() - 7);
  const byCommand = new Map();
  for (const run of entries) {
    if (!Number.isFinite(run.at) || run.at < previous.getTime() || run.at > now.getTime()
        || !runnable(run.command) || !runnable(run.cwd) || !runnable(run.folder)) continue;
    const id = JSON.stringify([run.folder, run.cwd, run.command]);
    const command = byCommand.get(id) ?? {
      id,
      projectFolder: run.folder,
      cwd: run.cwd,
      command: run.command,
      runCount: 0,
      previousRunCount: 0,
      lastRunAt: -Infinity,
    };
    if (run.at >= start.getTime()) command.runCount++;
    else command.previousRunCount++;
    if (run.at > command.lastRunAt) {
      command.lastRunAt = run.at;
      command.label = run.label || run.command;
    }
    byCommand.set(id, command);
  }
  return [...byCommand.values()]
    .filter(command => command.runCount > 0)
    .sort((a, b) => b.runCount - a.runCount || b.lastRunAt - a.lastRunAt);
}

function quoteArgument(value, platform) {
  return platform === 'windows'
    ? "'" + value.replaceAll("'", "''") + "'"
    : "'" + value.replaceAll("'", "'\\''") + "'";
}

function taskCwd(folder, value = '.') {
  if (!runnable(value)) return null;
  const cwd = value.replace(/^\$\{workspaceFolder\}(?=$|[/\\])/, () => folder);
  if (hasEditorVariable(cwd)) return null;
  if (/^(?:[/\\]{2}|[A-Za-z]:[/\\]|\/)/.test(cwd)) return cwd;
  if (/^(?:[A-Za-z]:|\\|~)/.test(cwd)) return null;
  return commandCwd(folder, cwd);
}

function editorTask(task, config, folder, platform) {
  const override = task[platform];
  const merged = { ...task, ...override };
  const options = { ...config.options, ...task.options, ...override?.options };
  const { command, args = [], label, type = config.type, dependsOn } = merged;
  if (!['shell', 'process'].includes(type) || dependsOn || options.env || options.shell) return null;
  if (!runnable(command) || hasEditorVariable(command) || !Array.isArray(args)) return null;
  if (args.some(arg => arg !== '' && (!runnable(arg) || hasEditorVariable(arg)))) return null;
  const cwd = taskCwd(folder, options.cwd);
  if (!cwd) return null;
  const executable = type === 'shell' ? command : quoteArgument(command, platform);
  const prefix = type === 'process' && platform === 'windows' ? '& ' : '';
  return {
    label: label || command,
    command: prefix + [executable, ...args.map(arg => quoteArgument(arg, platform))].join(' '),
    cwd,
  };
}

function listedTasks(path, config, folder, platform) {
  if (path === '.cooldesk/commands.json') {
    return (config.commands || []).map(task => {
      if (!runnable(task?.run)) return null;
      const cwd = taskCwd(folder, task.cwd);
      return cwd ? { label: task.label || task.id || task.run, command: task.run, cwd } : null;
    });
  }
  if (path === '.zed/tasks.json') {
    return config.map(task => {
      if (!runnable(task?.command) || hasEditorVariable(task.command) || /\$ZED_/.test(task.command)) return null;
      if (task.env || task.shell || task.args?.length) return null;
      const cwd = taskCwd(folder, task.cwd);
      return cwd && !/\$ZED_/.test(cwd) ? { label: task.label || task.command, command: task.command, cwd } : null;
    });
  }
  return (config.tasks || []).map(task => task && editorTask(task, config, folder, platform));
}

export function collectProjectCommands({ folder, sources, extra_commands = [], package_manager: fallback }, platform) {
  const commands = [];
  const warnings = [];
  for (const { path, content, error } of sources) {
    if (error) {
      warnings.push(`${path}: ${error}`);
      continue;
    }
    try {
      const config = parseConfig(content, path.startsWith('.'));
      const manager = typeof config?.packageManager === 'string' ? config.packageManager.split('@')[0] : null;
      const runner = ['npm', 'pnpm', 'yarn', 'bun'].includes(manager) ? manager : fallback;
      const tasks = path === 'package.json'
        ? Object.entries(config.scripts || {}).map(([name, script]) => {
          if (!/^[\w.:][\w.:-]*$/.test(name) || typeof script !== 'string') return null;
          return { label: name, command: `${runner} run ${name}`, preview: script, cwd: folder };
        })
        : listedTasks(path, config, folder, platform);
      tasks.forEach((task, index) => {
        if (task) commands.push({ ...task, source: path, id: `${path}:${index}` });
      });
      const skipped = tasks.filter(task => !task).length;
      if (skipped) warnings.push(`${path}: ${skipped} unsupported ${skipped === 1 ? 'entry' : 'entries'} skipped.`);
    } catch {
      warnings.push(`${path}: Could not read the command configuration.`);
    }
  }
  for (const item of extra_commands) {
    commands.push({ ...item, cwd: folder, id: item.source + ":" + item.label });
  }
  return { commands, warnings };
}
