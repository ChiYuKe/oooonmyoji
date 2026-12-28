import workerUrl from 'browser-basedpyright/dist/pyright.worker.js?url';
import {
  BrowserMessageReader, BrowserMessageWriter, CancellationTokenSource, createMessageConnection,
  type MessageConnection,
} from 'vscode-jsonrpc/browser';

// The worker sees only this in-memory workspace, never the host's filesystem.
const root = '/workspace';
const scripts = `${root}/scripts/`;
const rootUri = `file://${root}`;

export function scriptUri(file: string) {
  return `file://${scripts}${file.split('/').map(encodeURIComponent).join('/')}`;
}

export function scriptName(uri: string): string | undefined {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'file:' || url.host || !url.pathname.startsWith(scripts)) return;
    const name = decodeURIComponent(url.pathname.slice(scripts.length));
    if (name.endsWith('.py') && !name.includes('\\') && !name.split('/').some(p => !p || p === '.' || p === '..')) return name;
  } catch { /* Ignore external or malformed provider locations. */ }
}

export class PythonLsp {
  private workers: Worker[] = [];
  private ready?: Promise<MessageConnection>;
  private rpc?: MessageConnection;
  private opened = new Map<string, string>();
  private version = 0;
  private disposed = false;
  private sdk = '';

  setSdk(stub: string) {
    if (this.sdk === stub) return;
    this.sdk = stub;
    if (this.ready) this.stop();
  }

  private spawn(name: string) {
    const worker = new Worker(workerUrl, { name });
    this.workers.push(worker);
    worker.onerror = () => { if (this.workers.includes(worker)) this.stop(); };
    return worker;
  }

  private async start(files: ReadonlyMap<string, string>) {
    const worker = this.spawn('python-language-server');
    // basedpyright hands its background analyzer a port outside the JSON-RPC protocol.
    worker.addEventListener('message', event => {
      if (event.data?.type !== 'browser/newWorker') return;
      event.stopImmediatePropagation();
      if (!this.workers.includes(worker)) return;
      const { initialData, port } = event.data;
      this.spawn('python-analysis').postMessage({ type: 'browser/boot', mode: 'background', initialData, port }, [port]);
    });
    worker.postMessage({ type: 'browser/boot', mode: 'foreground' });
    const rpc = this.rpc = createMessageConnection(new BrowserMessageReader(worker), new BrowserMessageWriter(worker));
    rpc.listen();
    const initial: Record<string, string> = { [`${scripts}__init__.py`]: '' };
    if (this.sdk) {
      initial[`${root}/src/__init__.py`] = '';
      initial[`${root}/src/oooonmyoji/__init__.py`] = '';
      initial[`${root}/src/oooonmyoji/sdk/__init__.pyi`] = this.sdk;
    }
    for (const [file, source] of files) initial[scripts + file] = source;
    const initialize = rpc.sendRequest('initialize', {
      processId: null, rootUri, workspaceFolders: [{ name: 'workspace', uri: rootUri }],
      initializationOptions: { files: initial },
      capabilities: {
        textDocument: {
          completion: { completionItem: { documentationFormat: ['plaintext'] } },
          hover: { contentFormat: ['plaintext'] },
          signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true } } },
        },
      },
    });
    // A missing or incompatible worker must not block all subsequent completions.
    const timeout = setTimeout(() => { if (this.rpc === rpc) this.stop(); }, 15000);
    try { await initialize; } finally { clearTimeout(timeout); }
    await rpc.sendNotification('initialized', {});
    this.sync(rpc, files, true);
    return rpc;
  }

  private sync(rpc: MessageConnection, files: ReadonlyMap<string, string>, initial = false) {
    for (const file of this.opened.keys()) {
      if (files.has(file)) continue;
      const uri = scriptUri(file);
      void rpc.sendNotification('textDocument/didClose', { textDocument: { uri } });
      void rpc.sendNotification('pyright/deleteFile', { uri });
      this.opened.delete(file);
    }
    for (const [file, text] of files) {
      if (text === this.opened.get(file)) continue;
      const uri = scriptUri(file);
      const version = ++this.version;
      if (this.opened.has(file)) {
        void rpc.sendNotification('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
      } else {
        if (!initial) void rpc.sendNotification('pyright/createFile', { uri });
        void rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'python', text, version } });
      }
      this.opened.set(file, text);
    }
  }

  async request(method: string, files: ReadonlyMap<string, string>, file: string, pos: number, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    if (this.disposed || !files.has(file)) return null;
    const ready = this.ready ??= this.start(new Map(files));
    const rpc = await ready.catch(error => {
      if (this.ready === ready) this.stop();
      throw error;
    });
    signal?.throwIfAborted();
    if (this.rpc !== rpc || !files.has(file)) return null;
    this.sync(rpc, files);
    const before = files.get(file)!.slice(0, pos);
    const params = {
      textDocument: { uri: scriptUri(file) },
      position: { line: before.split('\n').length - 1, character: before.length - before.lastIndexOf('\n') - 1 },
      ...(method === 'textDocument/references' && { context: { includeDeclaration: false } }),
    };
    const cancellation = new CancellationTokenSource();
    const abort = () => cancellation.cancel();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const result = await rpc.sendRequest(method, params, cancellation.token);
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
      cancellation.dispose();
    }
  }

  private stop() {
    this.ready = undefined;
    this.rpc?.dispose();
    this.rpc = undefined;
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    this.opened.clear();
  }

  dispose() {
    this.disposed = true;
    this.stop();
  }
}
