// Keep the standalone Python app and its MCP authoring tools free of the old graph engine.
function includePythonSource(relative) {
  if (relative[0] === 'src' && relative[1] === 'oooonmyoji') {
    if (['actions', 'workflows', 'cli.py'].includes(relative[2])) return false;
    if (relative[2] === 'tools' && relative[3] === 'workflow_test.py') return false;
    if (relative[2] === 'runtime' && ['one_shot.py', 'testing.py', 'context.py'].includes(relative[3])) return false;
    if (relative[2] === 'mcp' && relative.length > 3 &&
        !['__init__.py', '__main__.py', 'script_tools.py', 'approval.py', 'files.py', 'approval_dialog.py'].includes(relative[3])) return false;
  }
  return !relative.includes('__pycache__') && !relative.at(-1)?.endsWith('.pyc');
}

module.exports = { includePythonSource };
