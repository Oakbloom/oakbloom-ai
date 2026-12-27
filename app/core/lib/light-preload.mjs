// Oakbloom light workspace: loaded before a JavaScript program (node --permission --import this file).
// Node's permission model already limits files to the workspace and forbids starting programs; this also
// blocks the built-in modules that could get around it.
import { registerHooks } from 'node:module';
const BLOCKED = /^(node:)?(sqlite|child_process|worker_threads|cluster|inspector|inspector\/promises|repl|vm|wasi|module|ffi|v8|trace_events)$/;
registerHooks({ resolve(spec, ctx, next) { if (BLOCKED.test(spec)) throw new Error(`The workspace does not allow ${spec}`); return next(spec, ctx); } });
process.binding = () => { throw new Error('process.binding is not available'); };
