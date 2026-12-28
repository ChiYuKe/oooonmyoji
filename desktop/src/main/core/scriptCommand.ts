interface ScriptLaunch {
  configPath: string;
  name: string;
  hash: string;
  instances: readonly string[];
  eventsFile: string;
  cancelFile: string;
}

function scriptArgs(name: string, hash: string, instances: readonly string[]) {
  return [
    'run-script', name, ...instances.flatMap(id => ['--instance', id]),
    '--source-hash', hash, '--inputs', '-',
  ];
}

export function launchArgs({ configPath, name, hash, instances, eventsFile, cancelFile }: ScriptLaunch) {
  return [
    '-m', 'src.oooonmyoji', '--config', configPath,
    ...scriptArgs(name, hash, instances),
    '--events-file', eventsFile,
    '--cancel-file', cancelFile,
  ];
}

export function replayArgs(name: string, hash: string, folder: string) {
  return [...scriptArgs(name, hash, []), '--replay', folder];
}
