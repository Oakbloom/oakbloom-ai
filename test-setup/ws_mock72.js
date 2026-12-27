// 2.72: a Windows PC with the standard workspace only (no WSL), or (OAK_FULL_READY=1) with a sealed Full workspace
// the user has not picked. Python and Node runs are the real sandbox.
Object.defineProperty(process, 'platform', { value: 'win32' });
const app = process.env.OAK_APP || __dirname + '/../app';
const w = require(app + '/core/lib/workspace.js');
w.status = async () => process.env.OAK_FULL_READY === '1'
  ? { wsl: true, distro: true, ok: true, sealed: true, user: 'oakbloom', python: '3.12.3', uv: true, git: '2.43.0', node: '24.12.0', internet: true, files: 0 }
  : { wsl: false, distro: false, ok: false };
w.windowsState = async () => ({ rebootPending: false, virtualization: true });
w.virtualization = async () => true;
w.wslInstalled = async () => false;
const lw = require(app + '/core/lib/lightws.js');
lw.openFolder = async () => true;
process.env.OAK_DOCS = process.env.OAK_DOCS || '/tmp/t72/Documents';
